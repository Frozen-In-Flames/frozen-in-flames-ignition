// Frozen In Flames Studio One — application
// By Aries Drake Hilton (Frozen In Flames), Lucid Triangulation Records.
(function () {
  'use strict';
  const C = window.FIFCore;
  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  let project = C.starterProject();
  let selectedTrackId = project.tracks[0].id;
  let audioCtx = null, masterGain, masterComp, analyser, masterDest;
  let trackNodes = new Map(); // id -> {input, gain, pan, fxNodes...}
  let clipBuffers = new Map(); // blobKey -> AudioBuffer
  let playing = false, currentStep = 0, nextStepTime = 0, schedulerTimer = null, startCtxTime = 0, startStep = 0;
  let scheduledSources = [];
  let mediaRecorder = null, recordChunks = [], recording = false;
  let profile = JSON.parse(localStorage.getItem('fif-profile') || '{"name":"Aries Hilton","color":"#47c2ff"}');

  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3400);
  }
  function selectedTrack() { return project.tracks.find((t) => t.id === selectedTrackId) || project.tracks[0]; }
  function totalSteps() { return project.bars * 16; }

  // ---------- Audio graph ----------
  function ensureAudio() {
    if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return audioCtx; }
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain(); masterGain.gain.value = parseFloat($('masterGain').value);
    masterComp = audioCtx.createDynamicsCompressor();
    masterComp.threshold.value = -12; masterComp.ratio.value = 4;
    analyser = audioCtx.createAnalyser(); analyser.fftSize = 2048;
    masterDest = audioCtx.createMediaStreamDestination();
    masterGain.connect(masterComp); masterComp.connect(analyser);
    analyser.connect(audioCtx.destination); analyser.connect(masterDest);
    rebuildTrackNodes();
    drawMeters();
    return audioCtx;
  }

  function impulseResponse(seconds, decay) {
    const rate = audioCtx.sampleRate, len = rate * seconds;
    const buf = audioCtx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }
  let reverbIR = null;

  function buildFxChain(track) {
    // input -> gateGain -> eqLow -> eqMid -> eqHigh -> deess -> comp ->
    // saturation -> dry/wet(doubler, delay, reverb, freeze) -> gain -> pan -> master
    const fx = track.fx;
    const input = audioCtx.createGain();
    const gate = audioCtx.createGain();
    const eqLow = audioCtx.createBiquadFilter(); eqLow.type = 'lowshelf'; eqLow.frequency.value = 200; eqLow.gain.value = fx.eqLow;
    const eqMid = audioCtx.createBiquadFilter(); eqMid.type = 'peaking'; eqMid.frequency.value = 1200; eqMid.Q.value = 0.9; eqMid.gain.value = fx.eqMid;
    const eqHigh = audioCtx.createBiquadFilter(); eqHigh.type = 'highshelf'; eqHigh.frequency.value = 6000; eqHigh.gain.value = fx.eqHigh - fx.deess * 6;
    const comp = audioCtx.createDynamicsCompressor();
    comp.threshold.value = -12 - fx.comp * 22; comp.ratio.value = 1 + fx.comp * 9;
    comp.attack.value = 0.004; comp.release.value = 0.18;
    const sat = audioCtx.createWaveShaper();
    const curve = new Float32Array(256);
    const k = 1 + fx.saturation * 40;
    for (let i = 0; i < 256; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(k * x) / Math.tanh(k); }
    sat.curve = curve;
    const dry = audioCtx.createGain(); dry.gain.value = 1;
    const doubler = audioCtx.createDelay(0.1); doubler.delayTime.value = 0.018;
    const doublerGain = audioCtx.createGain(); doublerGain.gain.value = fx.doubler * 0.6;
    const delay = audioCtx.createDelay(2); delay.delayTime.value = fx.delayTime || 0.375;
    const delayFb = audioCtx.createGain(); delayFb.gain.value = 0.35;
    const delayGain = audioCtx.createGain(); delayGain.gain.value = fx.delay * 0.7;
    if (!reverbIR) reverbIR = impulseResponse(2.4, 2.6);
    const reverb = audioCtx.createConvolver(); reverb.buffer = reverbIR;
    const reverbGain = audioCtx.createGain(); reverbGain.gain.value = fx.reverb * 0.9;
    // Freeze sustain: long feedback delay through a lowpass, smeared tail.
    const freezeDelay = audioCtx.createDelay(2); freezeDelay.delayTime.value = 0.42;
    const freezeLp = audioCtx.createBiquadFilter(); freezeLp.type = 'lowpass'; freezeLp.frequency.value = 2400;
    const freezeFb = audioCtx.createGain(); freezeFb.gain.value = 0.82;
    const freezeGain = audioCtx.createGain(); freezeGain.gain.value = fx.freeze * 0.8;
    const gain = audioCtx.createGain(); gain.gain.value = track.mute ? 0 : track.volume;
    const pan = audioCtx.createStereoPanner(); pan.pan.value = track.pan;

    input.connect(gate); gate.connect(eqLow); eqLow.connect(eqMid); eqMid.connect(eqHigh);
    eqHigh.connect(comp); comp.connect(sat); sat.connect(dry);
    sat.connect(doubler); doubler.connect(doublerGain);
    sat.connect(delay); delay.connect(delayFb); delayFb.connect(delay); delay.connect(delayGain);
    sat.connect(reverb); reverb.connect(reverbGain);
    sat.connect(freezeDelay); freezeDelay.connect(freezeLp); freezeLp.connect(freezeFb);
    freezeFb.connect(freezeDelay); freezeLp.connect(freezeGain);
    for (const n of [dry, doublerGain, delayGain, reverbGain, freezeGain]) n.connect(gain);
    gain.connect(pan); pan.connect(masterGain);
    return { input, gate, gain, pan };
  }

  function rebuildTrackNodes() {
    if (!audioCtx) return;
    for (const [, n] of trackNodes) { try { n.pan.disconnect(); } catch (e) {} }
    trackNodes = new Map();
    const anySolo = project.tracks.some((t) => t.solo);
    for (const t of project.tracks) {
      const nodes = buildFxChain(t);
      if (anySolo && !t.solo) nodes.gain.gain.value = 0;
      trackNodes.set(t.id, nodes);
    }
  }
  function trackInput(track) {
    ensureAudio();
    if (!trackNodes.has(track.id)) rebuildTrackNodes();
    return trackNodes.get(track.id).input;
  }

  // ---------- Instruments ----------
  function playDrum(ctx, dest, voice, time, vel) {
    const out = ctx.createGain(); out.gain.value = vel; out.connect(dest);
    if (voice === 'kick' || voice === 'tom') {
      const o = ctx.createOscillator(), g = ctx.createGain();
      const f0 = voice === 'kick' ? 150 : 180, f1 = voice === 'kick' ? 42 : 90;
      o.frequency.setValueAtTime(f0, time);
      o.frequency.exponentialRampToValueAtTime(f1, time + 0.12);
      g.gain.setValueAtTime(1, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + (voice === 'kick' ? 0.42 : 0.3));
      o.connect(g); g.connect(out); o.start(time); o.stop(time + 0.5);
    } else if (voice === 'bass808') {
      // handled by note synth
    } else {
      const dur = voice === 'openHat' ? 0.35 : voice === 'snare' || voice === 'clap' ? 0.18 : 0.06;
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.6);
      const src = ctx.createBufferSource(); src.buffer = buf;
      const f = ctx.createBiquadFilter();
      f.type = voice === 'snare' || voice === 'clap' ? 'bandpass' : 'highpass';
      f.frequency.value = voice === 'snare' ? 1900 : voice === 'clap' ? 1200 : 7500;
      const g = ctx.createGain(); g.gain.value = voice === 'hat' ? 0.5 : 0.9;
      src.connect(f); f.connect(g); g.connect(out); src.start(time);
      if (voice === 'snare') {
        const o = ctx.createOscillator(), og = ctx.createGain();
        o.frequency.value = 195;
        og.gain.setValueAtTime(0.5, time);
        og.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
        o.connect(og); og.connect(out); o.start(time); o.stop(time + 0.12);
      }
    }
  }

  function playNote(ctx, dest, track, note, time, stepDur) {
    const freq = C.midiToFreq(note.midi);
    const dur = Math.max(0.08, note.len * stepDur);
    const g = ctx.createGain();
    const peak = (note.vel || 0.8) * (track.type === 'bass' ? 0.9 : 0.4);
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(peak, time + 0.008);
    g.gain.setTargetAtTime(peak * 0.55, time + 0.01, dur / 3);
    g.gain.setTargetAtTime(0, time + dur - 0.03, 0.03);
    g.connect(dest);
    if (track.type === 'bass') {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(freq * 1.6, time);
      o.frequency.exponentialRampToValueAtTime(freq, time + 0.05);
      const sat = ctx.createWaveShaper();
      const curve = new Float32Array(128);
      for (let i = 0; i < 128; i++) { const x = i / 64 - 1; curve[i] = Math.tanh(2.2 * x); }
      sat.curve = curve;
      o.connect(sat); sat.connect(g); o.start(time); o.stop(time + dur + 0.2);
    } else {
      for (const detune of [-6, 0, 6]) {
        const o = ctx.createOscillator(); o.type = 'triangle';
        o.frequency.value = freq; o.detune.value = detune;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200;
        o.connect(lp); lp.connect(g); o.start(time); o.stop(time + dur + 0.2);
      }
    }
  }

  function scheduleStep(step, time) {
    const stepDur = C.stepDuration(project.bpm);
    for (const track of project.tracks) {
      const dest = trackNodes.get(track.id) && trackNodes.get(track.id).input;
      if (!dest) continue;
      if (track.type === 'drums') {
        for (const v of C.DRUM_VOICES) {
          const vel = track.pattern[v][step];
          if (vel) playDrum(audioCtx, dest, v, time, vel);
        }
      } else if (track.notes) {
        for (const n of track.notes) if (n.step === step) playNote(audioCtx, dest, track, n, time, stepDur);
      }
    }
    if ($('metroChk').checked && step % 4 === 0) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = step % 16 === 0 ? 1560 : 1040;
      g.gain.setValueAtTime(0.12, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
      o.connect(g); g.connect(masterGain); o.start(time); o.stop(time + 0.06);
    }
  }

  function scheduleClips(fromStep, fromTime) {
    const stepDur = C.stepDuration(project.bpm);
    for (const track of project.tracks) {
      if (!track.clips) continue;
      const dest = trackNodes.get(track.id) && trackNodes.get(track.id).input;
      if (!dest) continue;
      for (const clip of track.clips) {
        const buf = clipBuffers.get(clip.blobKey);
        if (!buf) continue;
        const clipStart = fromTime + (clip.startStep - fromStep) * stepDur;
        const src = audioCtx.createBufferSource();
        src.buffer = buf; src.playbackRate.value = clip.rate || 1;
        src.connect(dest);
        if (clipStart >= audioCtx.currentTime) src.start(clipStart);
        else {
          const offset = (audioCtx.currentTime - clipStart) * (clip.rate || 1);
          if (offset < buf.duration) src.start(audioCtx.currentTime, offset);
        }
        scheduledSources.push(src);
      }
    }
  }

  function schedulerTick() {
    const stepDur = C.stepDuration(project.bpm);
    while (nextStepTime < audioCtx.currentTime + 0.14) {
      scheduleStep(currentStep, nextStepTime);
      const drawStep = currentStep, drawTime = nextStepTime;
      setTimeout(() => highlightStep(drawStep), Math.max(0, (drawTime - audioCtx.currentTime) * 1000));
      currentStep++;
      nextStepTime += stepDur;
      if (currentStep >= totalSteps()) {
        if ($('loopChk').checked) {
          currentStep = 0;
          scheduleClips(0, nextStepTime);
        } else { stopTransport(); return; }
      }
    }
  }

  function playTransport() {
    ensureAudio(); rebuildTrackNodes();
    if (playing) { pauseTransport(); return; }
    playing = true;
    $('btnPlay').textContent = '❚❚';
    currentStep = 0;
    nextStepTime = audioCtx.currentTime + 0.08;
    scheduleClips(0, nextStepTime);
    schedulerTimer = setInterval(schedulerTick, 27);
    schedulerTick();
  }
  function pauseTransport() {
    playing = false;
    $('btnPlay').textContent = '▶';
    clearInterval(schedulerTimer);
    for (const s of scheduledSources) { try { s.stop(); } catch (e) {} }
    scheduledSources = [];
  }
  function stopTransport() {
    pauseTransport();
    currentStep = 0;
    highlightStep(0);
  }

  function highlightStep(step) {
    const bar = Math.floor(step / 16) + 1, beat = Math.floor((step % 16) / 4) + 1;
    $('position').textContent = 'Bar ' + bar + ' · Beat ' + beat;
    $('playhead').style.left = (step / totalSteps() * 100) + '%';
    $$('#stepGrid .step').forEach((el) => {
      el.classList.toggle('now', parseInt(el.dataset.step, 10) === step);
    });
  }

  // ---------- Rendering UI ----------
  function renderTracks() {
    const list = $('trackList'); list.innerHTML = '';
    for (const t of project.tracks) {
      const div = document.createElement('div');
      div.className = 'track' + (t.id === selectedTrackId ? ' selected' : '');
      div.innerHTML = '<span class="dot" style="background:' + t.color + '"></span>' +
        '<div class="tname"><b></b><span>' + t.type + '</span></div>';
      div.querySelector('b').textContent = t.name;
      const mute = document.createElement('button'); mute.className = 'btn mini' + (t.mute ? ' on' : ''); mute.textContent = 'M';
      mute.title = 'Mute'; mute.onclick = (e) => { e.stopPropagation(); t.mute = !t.mute; rebuildTrackNodes(); renderTracks(); renderMixer(); };
      const solo = document.createElement('button'); solo.className = 'btn mini' + (t.solo ? ' on' : ''); solo.textContent = 'S';
      solo.title = 'Solo'; solo.onclick = (e) => { e.stopPropagation(); t.solo = !t.solo; rebuildTrackNodes(); renderTracks(); renderMixer(); };
      const vol = document.createElement('input');
      vol.type = 'range'; vol.min = 0; vol.max = 1.2; vol.step = 0.01; vol.value = t.volume;
      vol.setAttribute('aria-label', t.name + ' volume');
      vol.onclick = (e) => e.stopPropagation();
      vol.oninput = () => { t.volume = parseFloat(vol.value); const n = trackNodes.get(t.id); if (n && !t.mute) n.gain.gain.value = t.volume; };
      const del = document.createElement('button'); del.className = 'btn mini ghost'; del.textContent = '✕';
      del.title = 'Delete track';
      del.onclick = (e) => {
        e.stopPropagation();
        if (project.tracks.length <= 1) return toast('Keep at least one track.');
        project.tracks = project.tracks.filter((x) => x.id !== t.id);
        if (selectedTrackId === t.id) selectedTrackId = project.tracks[0].id;
        rebuildTrackNodes(); renderAll();
      };
      div.append(mute, solo, vol, del);
      div.onclick = () => { selectedTrackId = t.id; renderAll(); };
      list.appendChild(div);
    }
    renderLanes();
  }

  function renderLanes() {
    const lanes = $('clipLanes'); lanes.innerHTML = '';
    for (const t of project.tracks) {
      const lane = document.createElement('div'); lane.className = 'lane';
      if (t.clips) {
        for (const clip of t.clips) {
          const el = document.createElement('div'); el.className = 'clip';
          const durSteps = (clip.duration / (clip.rate || 1)) / C.stepDuration(project.bpm);
          el.style.left = (clip.startStep / totalSteps() * 100) + '%';
          el.style.width = Math.max(4, durSteps / totalSteps() * 100) + '%';
          el.textContent = clip.name;
          el.title = clip.name + ' — click to remove';
          el.onclick = () => {
            t.clips = t.clips.filter((c) => c.id !== clip.id);
            renderAll(); toast('Clip removed.');
          };
          lane.appendChild(el);
        }
      } else {
        const el = document.createElement('div'); el.className = 'clip';
        el.style.left = '0%'; el.style.width = '100%'; el.style.opacity = '.45';
        el.textContent = t.type === 'drums' ? 'Pattern · 4 bars' : 'Notes · ' + (t.notes ? t.notes.length : 0);
        lane.appendChild(el);
      }
      lanes.appendChild(lane);
    }
  }

  function renderSequencer() {
    const grid = $('stepGrid'); grid.innerHTML = '';
    const track = project.tracks.find((t) => t.type === 'drums');
    if (!track) { grid.innerHTML = '<p class="hint">Add a drum track to program steps.</p>'; return; }
    for (const voice of C.DRUM_VOICES) {
      const row = document.createElement('div'); row.className = 'step-row';
      const label = document.createElement('span'); label.className = 'vlabel'; label.textContent = voice;
      row.appendChild(label);
      for (let step = 0; step < totalSteps(); step++) {
        const b = document.createElement('button');
        b.className = 'step' + (track.pattern[voice][step] ? ' on' : '') + (step % 16 === 0 ? ' bar-start' : '');
        b.dataset.step = step;
        b.setAttribute('aria-label', voice + ' step ' + (step + 1));
        b.onclick = () => {
          track.pattern[voice][step] = track.pattern[voice][step] ? 0 : (voice === 'hat' ? 0.7 : 1);
          b.classList.toggle('on', !!track.pattern[voice][step]);
          if (track.pattern[voice][step]) { ensureAudio(); playDrum(audioCtx, trackInput(track), voice, audioCtx.currentTime, 0.9); }
        };
        row.appendChild(b);
      }
      grid.appendChild(row);
    }
  }

  function renderPiano() {
    const grid = $('pianoGrid'); grid.innerHTML = '';
    let track = selectedTrack();
    if (!track.notes) track = project.tracks.find((t) => t.notes);
    if (!track) { grid.innerHTML = '<p class="hint">Add a bass or keys track.</p>'; return; }
    const scale = C.SCALES[project.mode] || C.SCALES.minor;
    const base = track.type === 'bass' ? 36 : 60;
    const rows = [];
    for (let oct = 1; oct >= 0; oct--) {
      for (let i = scale.length - 1; i >= 0; i--) rows.push(base + project.key + scale[i] + oct * 12);
    }
    for (const midi of rows) {
      const row = document.createElement('div'); row.className = 'piano-row';
      const label = document.createElement('span'); label.className = 'nlabel'; label.textContent = C.noteName(midi);
      row.appendChild(label);
      for (let step = 0; step < totalSteps(); step++) {
        const cell = document.createElement('button');
        const has = track.notes.some((n) => n.step === step && n.midi === midi);
        cell.className = 'pcell' + (has ? ' on' : '') + (midi % 12 === project.key ? ' root' : '');
        cell.setAttribute('aria-label', C.noteName(midi) + ' step ' + (step + 1));
        cell.onclick = () => {
          const idx = track.notes.findIndex((n) => n.step === step && n.midi === midi);
          if (idx >= 0) track.notes.splice(idx, 1);
          else {
            track.notes.push({ step, midi, len: 4, vel: 0.85 });
            ensureAudio();
            playNote(audioCtx, trackInput(track), track, { midi, len: 2, vel: 0.85 }, audioCtx.currentTime, C.stepDuration(project.bpm));
          }
          cell.classList.toggle('on');
          renderLanes();
        };
        row.appendChild(cell);
      }
      grid.appendChild(row);
    }
  }

  const FX_DEFS = [
    ['gate', 'Gate threshold', -70, -10, 1, ' dB'],
    ['eqLow', 'EQ low', -12, 12, 0.5, ' dB'],
    ['eqMid', 'EQ mid', -12, 12, 0.5, ' dB'],
    ['eqHigh', 'EQ high', -12, 12, 0.5, ' dB'],
    ['comp', 'Compression', 0, 1, 0.01, ''],
    ['deess', 'De-ess', 0, 1, 0.01, ''],
    ['saturation', 'Saturation', 0, 1, 0.01, ''],
    ['doubler', 'Doubler', 0, 1, 0.01, ''],
    ['reverb', 'Reverb', 0, 1, 0.01, ''],
    ['delay', 'Delay', 0, 1, 0.01, ''],
    ['freeze', 'Freeze sustain', 0, 1, 0.01, ''],
  ];
  function renderFx() {
    const row = $('presetRow'); row.innerHTML = '';
    for (const name of Object.keys(C.VOCAL_PRESETS)) {
      const b = document.createElement('button');
      b.className = 'btn small' + (selectedTrack().fx.preset === name ? ' primary' : ' ghost');
      b.textContent = name;
      b.onclick = () => {
        Object.assign(selectedTrack().fx, C.VOCAL_PRESETS[name], { preset: name });
        rebuildTrackNodes(); renderFx();
        toast(name + ' preset on ' + selectedTrack().name);
      };
      row.appendChild(b);
    }
    const box = $('fxControls'); box.innerHTML = '';
    for (const [key, label, min, max, step, unit] of FX_DEFS) {
      const div = document.createElement('div'); div.className = 'fx';
      const lab = document.createElement('label');
      lab.innerHTML = '<span>' + label + '</span><span>' + selectedTrack().fx[key] + unit + '</span>';
      const input = document.createElement('input');
      input.type = 'range'; input.min = min; input.max = max; input.step = step;
      input.value = selectedTrack().fx[key];
      input.setAttribute('aria-label', label);
      input.oninput = () => {
        selectedTrack().fx[key] = parseFloat(input.value);
        selectedTrack().fx.preset = 'Custom';
        lab.lastChild.textContent = input.value + unit;
        rebuildTrackNodes();
      };
      div.append(lab, input);
      box.appendChild(div);
    }
  }

  function renderMixer() {
    const box = $('mixer'); box.innerHTML = '';
    for (const t of project.tracks) {
      const strip = document.createElement('div'); strip.className = 'strip';
      strip.innerHTML = '<b></b>';
      strip.querySelector('b').textContent = t.name;
      const volLab = document.createElement('label'); volLab.textContent = 'Volume';
      const vol = document.createElement('input');
      vol.type = 'range'; vol.min = 0; vol.max = 1.2; vol.step = 0.01; vol.value = t.volume;
      vol.oninput = () => { t.volume = parseFloat(vol.value); rebuildTrackNodes(); };
      const panLab = document.createElement('label'); panLab.textContent = 'Pan';
      const pan = document.createElement('input');
      pan.type = 'range'; pan.min = -1; pan.max = 1; pan.step = 0.01; pan.value = t.pan;
      pan.oninput = () => { t.pan = parseFloat(pan.value); const n = trackNodes.get(t.id); if (n) n.pan.pan.value = t.pan; };
      strip.append(volLab, vol, panLab, pan);
      box.appendChild(strip);
    }
  }

  function renderAll() {
    $('projectTitle').value = project.title;
    $('bpm').value = project.bpm;
    $('keySel').value = project.key;
    $('modeSel').value = project.mode;
    renderTracks(); renderSequencer(); renderPiano(); renderFx(); renderMixer();
    renderChords();
  }
  function renderChords() {
    const prog = C.progression(project.key, project.mode, 3);
    $('chordReadout').textContent = 'Progression: ' + prog.map((c) => C.noteName(c.root)).join(' → ') +
      ' in ' + C.NOTE_NAMES[project.key] + ' ' + project.mode;
  }

  // ---------- Meters / spectrum / visualizer ----------
  function drawMeters() {
    const meter = $('meterCanvas').getContext('2d');
    const spec = $('spectrum').getContext('2d');
    const viz = $('visualizer').getContext('2d');
    const td = new Float32Array(analyser.fftSize);
    const fd = new Uint8Array(analyser.frequencyBinCount);
    let peakHold = 0;
    function frame() {
      requestAnimationFrame(frame);
      analyser.getFloatTimeDomainData(td);
      let peak = 0;
      for (let i = 0; i < td.length; i++) peak = Math.max(peak, Math.abs(td[i]));
      peakHold = Math.max(peak, peakHold * 0.96);
      meter.clearRect(0, 0, 120, 14);
      const w = Math.min(120, peak * 120);
      const grad = meter.createLinearGradient(0, 0, 120, 0);
      grad.addColorStop(0, '#47c2ff'); grad.addColorStop(0.75, '#5ee0a0'); grad.addColorStop(1, '#ff7847');
      meter.fillStyle = grad; meter.fillRect(0, 2, w, 10);
      $('peakLabel').textContent = peakHold > 0.001 ? (20 * Math.log10(peakHold)).toFixed(1) + ' dB' : '-∞ dB';
      analyser.getByteFrequencyData(fd);
      spec.clearRect(0, 0, 640, 120);
      for (let i = 0; i < 96; i++) {
        const v = fd[Math.floor(Math.pow(i / 96, 1.6) * fd.length * 0.7)] / 255;
        spec.fillStyle = i < 48 ? '#47c2ff' : '#ff7847';
        spec.fillRect(i * 6.6, 120 - v * 115, 5, v * 115);
      }
      // Visualizer: ice/fire particles driven by band energy.
      const t = performance.now() / 1000;
      viz.fillStyle = 'rgba(5,8,15,0.32)'; viz.fillRect(0, 0, 640, 300);
      let low = 0, high = 0;
      for (let i = 0; i < 24; i++) low += fd[i];
      for (let i = 200; i < 420; i++) high += fd[i];
      low /= 24 * 255; high /= 220 * 255;
      for (let i = 0; i < 70; i++) {
        const a = i / 70 * Math.PI * 2 + t * 0.25;
        const r = 46 + low * 120 + Math.sin(t * 2 + i) * 9;
        const x = 320 + Math.cos(a) * r * 1.7, y = 150 + Math.sin(a) * r * 0.72;
        viz.fillStyle = i % 2 ? 'rgba(71,194,255,' + (0.35 + high) + ')' : 'rgba(255,120,71,' + (0.35 + low) + ')';
        viz.beginPath(); viz.arc(x, y, 2 + (i % 2 ? high : low) * 7, 0, Math.PI * 2); viz.fill();
      }
      viz.fillStyle = 'rgba(238,243,255,.92)';
      viz.font = '700 21px system-ui'; viz.textAlign = 'center';
      viz.fillText(project.title, 320, 152);
      viz.font = '13px system-ui'; viz.fillStyle = 'rgba(147,163,196,.95)';
      viz.fillText(profile.name + ' · Frozen In Flames', 320, 174);
    }
    frame();
  }

  // ---------- IndexedDB storage ----------
  function idb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('fif-studio-one', 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('projects', { keyPath: 'id' });
        req.result.createObjectStore('audio');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbPut(store, value, key) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      const req = key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbGet(store, key) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbAll(store) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }
  async function idbDelete(store, key) {
    const db = await idb();
    return new Promise((resolve, reject) => {
      const req = db.transaction(store, 'readwrite').objectStore(store).delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function bufferToWavBlob(buffer) {
    const ch = Math.min(2, buffer.numberOfChannels);
    const len = buffer.length * ch * 2 + 44;
    const ab = new ArrayBuffer(len), v = new DataView(ab);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    ws(0, 'RIFF'); v.setUint32(4, len - 8, true); ws(8, 'WAVE'); ws(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
    v.setUint32(24, buffer.sampleRate, true); v.setUint32(28, buffer.sampleRate * ch * 2, true);
    v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); ws(36, 'data');
    v.setUint32(40, len - 44, true);
    let off = 44;
    const chans = [];
    for (let c = 0; c < ch; c++) chans.push(buffer.getChannelData(c));
    for (let i = 0; i < buffer.length; i++) {
      for (let c = 0; c < ch; c++) {
        const s = Math.max(-1, Math.min(1, chans[c][i]));
        v.setInt16(off, Math.round(s * 32767), true); off += 2;
      }
    }
    return new Blob([ab], { type: 'audio/wav' });
  }

  async function storeClipBuffer(buffer) {
    const key = C.uid('audio');
    clipBuffers.set(key, buffer);
    try { await idbPut('audio', bufferToWavBlob(buffer), key); } catch (e) { /* session-only fallback */ }
    return key;
  }
  async function loadClipBuffer(key) {
    if (clipBuffers.has(key)) return clipBuffers.get(key);
    const blob = await idbGet('audio', key);
    if (!blob) return null;
    ensureAudio();
    const buf = await audioCtx.decodeAudioData(await blob.arrayBuffer());
    clipBuffers.set(key, buf);
    return buf;
  }
  async function hydrateClips() {
    for (const t of project.tracks) {
      if (!t.clips) continue;
      for (const clip of t.clips) if (clip.blobKey) await loadClipBuffer(clip.blobKey).catch(() => null);
    }
  }

  async function addClipToTrack(track, buffer, name, startStep, rate) {
    const blobKey = await storeClipBuffer(buffer);
    track.clips.push({
      id: C.uid('clip'), name, startStep: startStep || 0,
      rate: rate || 1, duration: buffer.duration, blobKey,
    });
    renderAll();
  }

  // ---------- Recording / import ----------
  async function recordToTrack(track, seconds) {
    ensureAudio();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recordChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => recordChunks.push(e.data);
    const done = new Promise((resolve) => { mediaRecorder.onstop = resolve; });
    mediaRecorder.start();
    recording = true;
    $('btnRecord').classList.add('armed');
    if (seconds) setTimeout(() => { if (recording) mediaRecorder.stop(); }, seconds * 1000);
    await done;
    recording = false;
    $('btnRecord').classList.remove('armed');
    stream.getTracks().forEach((t) => t.stop());
    const blob = new Blob(recordChunks, { type: mediaRecorder.mimeType });
    const buffer = await audioCtx.decodeAudioData(await blob.arrayBuffer());
    if (track) await addClipToTrack(track, buffer, 'Recording ' + new Date().toLocaleTimeString(), 0, 1);
    return buffer;
  }

  function parseMidiNotes(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    let pos = 0;
    const read32 = () => { const n = (bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]; pos += 4; return n; };
    const read16 = () => { const n = (bytes[pos] << 8) | bytes[pos + 1]; pos += 2; return n; };
    if (String.fromCharCode(...bytes.slice(0, 4)) !== 'MThd') throw new Error('Not a MIDI file');
    pos = 4; read32(); read16();
    const nTracks = read16(); const ppq = read16() || 480;
    const notes = [];
    for (let tr = 0; tr < nTracks; tr++) {
      if (String.fromCharCode(...bytes.slice(pos, pos + 4)) !== 'MTrk') break;
      pos += 4; const len = read32(); const end = pos + len;
      let tick = 0, status = 0;
      const open = new Map();
      const readVlq = () => { let n = 0; while (pos < end) { const b = bytes[pos++]; n = (n << 7) | (b & 0x7f); if (!(b & 0x80)) break; } return n; };
      while (pos < end) {
        tick += readVlq();
        let b = bytes[pos];
        if (b & 0x80) { status = b; pos++; }
        if (status === 0xff) { pos++; const l = readVlq(); pos += l; continue; }
        if (status === 0xf0 || status === 0xf7) { const l = readVlq(); pos += l; continue; }
        const type = status & 0xf0, channel = status & 0x0f;
        const d1 = bytes[pos++], d2 = (type === 0xc0 || type === 0xd0) ? 0 : bytes[pos++];
        if (type === 0x90 && d2 > 0) open.set(channel + ':' + d1, { tick, vel: d2 / 127, channel });
        if (type === 0x80 || (type === 0x90 && d2 === 0)) {
          const o = open.get(channel + ':' + d1);
          if (o) {
            notes.push({
              step: Math.round(o.tick / (ppq / 4)) % totalSteps(),
              midi: d1, len: Math.max(1, Math.round((tick - o.tick) / (ppq / 4))),
              vel: o.vel, channel,
            });
            open.delete(channel + ':' + d1);
          }
        }
      }
      pos = end;
    }
    return notes;
  }

  // ---------- Offline mixdown / export ----------
  async function renderMixdown() {
    const stepDur = C.stepDuration(project.bpm);
    const duration = totalSteps() * stepDur + 2;
    const ctx = new OfflineAudioContext(2, Math.ceil(duration * 44100), 44100);
    const master = ctx.createGain(); master.gain.value = parseFloat($('masterGain').value);
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -12; comp.ratio.value = 4;
    master.connect(comp); comp.connect(ctx.destination);
    const anySolo = project.tracks.some((t) => t.solo);
    for (const track of project.tracks) {
      if (track.mute || (anySolo && !track.solo)) continue;
      const g = ctx.createGain(); g.gain.value = track.volume;
      const pan = ctx.createStereoPanner(); pan.pan.value = track.pan;
      g.connect(pan); pan.connect(master);
      if (track.type === 'drums') {
        for (const v of C.DRUM_VOICES) {
          track.pattern[v].forEach((vel, step) => {
            if (vel) playDrum(ctx, g, v, step * stepDur, vel);
          });
        }
      } else if (track.notes) {
        for (const n of track.notes) playNote(ctx, g, track, n, n.step * stepDur, stepDur);
      } else if (track.clips) {
        for (const clip of track.clips) {
          const buf = clipBuffers.get(clip.blobKey) || await loadClipBuffer(clip.blobKey);
          if (!buf) continue;
          const src = ctx.createBufferSource();
          src.buffer = buf; src.playbackRate.value = clip.rate || 1;
          src.connect(g);
          src.start(clip.startStep * stepDur);
        }
      }
    }
    return ctx.startRendering();
  }

  function download(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function slug(s) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'frozen-session'; }

  // ---------- Publish / feed / royalties ----------
  function getFeed() { return JSON.parse(localStorage.getItem('fif-feed') || '[]'); }
  function setFeed(feed) { localStorage.setItem('fif-feed', JSON.stringify(feed)); }
  function renderFeed() {
    const feed = getFeed();
    const box = $('feedList'); box.innerHTML = '';
    if (!feed.length) { box.innerHTML = '<p class="hint">Nothing published yet. Publish from the Publish &amp; Own tab and your song lands here.</p>'; return; }
    feed.forEach((item, idx) => {
      const div = document.createElement('div'); div.className = 'feed-item';
      div.innerHTML = '<h3></h3><p class="meta"></p>';
      div.querySelector('h3').textContent = item.title;
      div.querySelector('.meta').textContent = item.author + ' · ' + new Date(item.publishedAt).toLocaleString() +
        ' · provenance ' + item.hash + ' · ' + item.bpm + ' BPM ' + item.key + ' ' + item.mode;
      const like = document.createElement('button');
      like.className = 'btn small ghost';
      like.textContent = '♥ ' + item.likes;
      like.onclick = () => { item.likes++; setFeed(feed); renderFeed(); };
      div.appendChild(like);
      for (const c of item.comments) {
        const p = document.createElement('p'); p.className = 'comment';
        p.textContent = c.author + ': ' + c.text;
        div.appendChild(p);
      }
      const row = document.createElement('div'); row.className = 'row';
      const input = document.createElement('input');
      input.placeholder = 'Add a comment'; input.setAttribute('aria-label', 'Comment');
      input.style.flex = '1';
      const send = document.createElement('button'); send.className = 'btn small'; send.textContent = 'Post';
      send.onclick = () => {
        if (!input.value.trim()) return;
        item.comments.push({ author: profile.name, text: input.value.trim() });
        setFeed(feed); renderFeed();
      };
      row.append(input, send);
      div.appendChild(row);
      box.appendChild(div);
    });
  }

  let splits = [{ name: 'Aries Hilton', pct: 80 }, { name: 'Lucid Triangulation Records', pct: 20 }];
  function renderSplits() {
    const box = $('splitRows'); box.innerHTML = '';
    splits.forEach((s, i) => {
      const row = document.createElement('div'); row.className = 'split-row';
      const name = document.createElement('input'); name.value = s.name; name.setAttribute('aria-label', 'Split name');
      name.oninput = () => { s.name = name.value; renderRoyalty(); };
      const pct = document.createElement('input');
      pct.type = 'number'; pct.min = 0; pct.max = 100; pct.value = s.pct; pct.setAttribute('aria-label', 'Split percent');
      pct.oninput = () => { s.pct = parseFloat(pct.value) || 0; renderRoyalty(); };
      const del = document.createElement('button'); del.className = 'btn small ghost'; del.textContent = '✕';
      del.onclick = () => { splits.splice(i, 1); renderSplits(); };
      row.append(name, pct, del);
      box.appendChild(row);
    });
    renderRoyalty();
  }
  function renderRoyalty() {
    const gross = parseFloat($('royaltyGross').value) || 0;
    try {
      const out = C.royaltySplit(gross, splits);
      $('royaltyOut').innerHTML = out.map((o) =>
        '<div>' + o.name + ': <b>$' + o.amount.toFixed(2) + '</b> (' + o.pct + '%) · recoupment $0 · debt $0</div>'
      ).join('');
    } catch (e) {
      $('royaltyOut').textContent = e.message + ' — adjust splits to 100% or less.';
    }
  }

  async function sha256Hex(text) {
    if (crypto && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    return C.fnv1a(text);
  }

  // ---------- Projects drawer ----------
  async function renderProjectList() {
    const projects = await idbAll('projects').catch(() => []);
    const box = $('projectList'); box.innerHTML = '';
    if (!projects.length) { box.innerHTML = '<p class="status">No saved projects yet. Save this session and it lives here.</p>'; return; }
    projects.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    for (const p of projects) {
      const div = document.createElement('div'); div.className = 'project-item';
      const info = document.createElement('div');
      info.innerHTML = '<b></b><div class="status">' + p.bpm + ' BPM · ' + p.tracks.length + ' tracks · ' +
        new Date(p.updatedAt).toLocaleString() + '</div>';
      info.querySelector('b').textContent = p.title;
      const open = document.createElement('button'); open.className = 'btn small primary'; open.textContent = 'Open';
      open.onclick = async () => {
        stopTransport();
        project = p;
        selectedTrackId = project.tracks[0].id;
        await hydrateClips();
        renderAll();
        $('drawer').hidden = true;
        toast('Opened ' + p.title);
      };
      const del = document.createElement('button'); del.className = 'btn small ghost'; del.textContent = 'Delete';
      del.onclick = async () => { await idbDelete('projects', p.id); renderProjectList(); };
      div.append(info, open, del);
      box.appendChild(div);
    }
  }

  // ---------- Events ----------
  function bind() {
    const keySel = $('keySel');
    C.NOTE_NAMES.forEach((n, i) => {
      const o = document.createElement('option'); o.value = i; o.textContent = n; keySel.appendChild(o);
    });
    $('btnPlay').onclick = playTransport;
    $('btnStop').onclick = stopTransport;
    $('bpm').onchange = () => { project.bpm = C.clamp(parseInt($('bpm').value, 10) || 140, 40, 240); renderLanes(); };
    $('keySel').onchange = () => { project.key = parseInt(keySel.value, 10); renderPiano(); renderChords(); };
    $('modeSel').onchange = () => { project.mode = $('modeSel').value; renderPiano(); renderChords(); };
    $('projectTitle').oninput = () => { project.title = $('projectTitle').value; };
    $('masterGain').oninput = () => { if (masterGain) masterGain.gain.value = parseFloat($('masterGain').value); };

    $$('#editorTabs button').forEach((b) => {
      b.onclick = () => {
        $$('#editorTabs button').forEach((x) => x.classList.toggle('active', x === b));
        $$('.tab-page').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + b.dataset.tab));
        if (b.dataset.tab === 'feed') renderFeed();
      };
    });
    $$('[data-add]').forEach((b) => {
      b.onclick = () => {
        const type = b.dataset.add;
        const names = { drums: 'Drums', bass: 'Bass', keys: 'Keys', audio: 'Audio', tts: 'Aries TTS' };
        const t = C.makeTrack(type, names[type] + ' ' + (project.tracks.length + 1));
        project.tracks.push(t);
        selectedTrackId = t.id;
        rebuildTrackNodes(); renderAll();
      };
    });

    $('btnRecord').onclick = async () => {
      if (recording && mediaRecorder) { mediaRecorder.stop(); return; }
      let track = selectedTrack();
      if (!track.clips) {
        track = project.tracks.find((t) => t.clips) || C.makeTrack('audio', 'Vocal');
        if (!project.tracks.includes(track)) project.tracks.push(track);
        selectedTrackId = track.id;
      }
      try {
        toast('Recording… tap Rec again to stop.');
        await recordToTrack(track, 0);
        toast('Recording placed on ' + track.name);
      } catch (e) { toast('Microphone unavailable: ' + e.message); }
    };

    $('btnClearPattern').onclick = () => {
      const track = project.tracks.find((t) => t.type === 'drums');
      if (track) for (const v of C.DRUM_VOICES) track.pattern[v] = C.emptySteps(project.bars);
      renderSequencer();
    };
    $('btnHumanize').onclick = () => {
      const track = project.tracks.find((t) => t.type === 'drums');
      if (!track) return;
      for (const v of C.DRUM_VOICES) {
        track.pattern[v] = track.pattern[v].map((vel) => vel ? C.clamp(vel * (0.82 + Math.random() * 0.3), 0.2, 1) : 0);
      }
      toast('Velocities humanized.');
    };

    $('btnPrompt').onclick = () => {
      const prompt = $('promptInput').value || 'rage trap';
      const genre = C.genreFromPrompt(prompt);
      let drums = project.tracks.find((t) => t.type === 'drums');
      let bass = project.tracks.find((t) => t.type === 'bass');
      let keys = project.tracks.find((t) => t.type === 'keys');
      if (!drums) { drums = C.makeTrack('drums', '808 Drums'); project.tracks.unshift(drums); }
      if (!bass) { bass = C.makeTrack('bass', '808 Bass'); project.tracks.push(bass); }
      if (!keys) { keys = C.makeTrack('keys', 'Keys'); project.tracks.push(keys); }
      C.applyGenrePattern(project, drums, bass, keys, genre, Math.floor(Math.random() * 9999));
      rebuildTrackNodes(); renderAll();
      toast('Starter generated: ' + genre + ' at ' + project.bpm + ' BPM in ' + C.NOTE_NAMES[project.key] + ' ' + project.mode);
    };
    $('btnChords').onclick = () => {
      const bass = project.tracks.find((t) => t.type === 'bass');
      const keys = project.tracks.find((t) => t.type === 'keys');
      const prog = C.progression(project.key, project.mode, Math.floor(Math.random() * 9999));
      if (bass) bass.notes = prog.flatMap((chord, bar) => [
        { step: bar * 16, midi: chord.root - 12, len: 6, vel: 1 },
        { step: bar * 16 + 10, midi: chord.root - 12, len: 3, vel: 0.9 },
      ]);
      if (keys) keys.notes = prog.flatMap((chord, bar) =>
        chord.notes.map((n) => ({ step: bar * 16, midi: n + 12, len: 14, vel: 0.55 })));
      renderAll();
      toast('Progression written: ' + prog.map((c) => C.noteName(c.root)).join(' → '));
    };

    $('btnBeatboxRec').onclick = async () => {
      try {
        $('beatboxStatus').textContent = 'Recording 4 bars at ' + project.bpm + ' BPM…';
        const seconds = project.bars * 16 * C.stepDuration(project.bpm);
        const buffer = await recordToTrack(null, seconds);
        applyBeatbox(buffer);
      } catch (e) { $('beatboxStatus').textContent = 'Microphone unavailable: ' + e.message; }
    };
    $('beatboxFile').onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      ensureAudio();
      const buffer = await audioCtx.decodeAudioData(await file.arrayBuffer());
      applyBeatbox(buffer);
    };
    function applyBeatbox(buffer) {
      const mono = buffer.getChannelData(0);
      const pattern = C.beatboxToPattern(mono, buffer.sampleRate, project.bpm, project.bars);
      let drums = project.tracks.find((t) => t.type === 'drums');
      if (!drums) { drums = C.makeTrack('drums', 'Beatbox Drums'); project.tracks.unshift(drums); }
      drums.pattern = pattern;
      const hits = Object.values(pattern).flat().filter((v) => v > 0).length;
      $('beatboxStatus').textContent = hits + ' onsets quantized into the drum pattern.';
      renderAll();
      toast('Beatbox mapped: ' + hits + ' hits.');
    }

    let pitchStream = null, pitchTimer = null;
    $('btnPitch').onclick = async () => {
      if (pitchStream) {
        pitchStream.getTracks().forEach((t) => t.stop());
        pitchStream = null; clearInterval(pitchTimer);
        $('pitchReadout').textContent = '—';
        $('btnPitch').textContent = 'Start pitch display';
        return;
      }
      try {
        ensureAudio();
        pitchStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const src = audioCtx.createMediaStreamSource(pitchStream);
        const an = audioCtx.createAnalyser(); an.fftSize = 4096;
        src.connect(an);
        $('btnPitch').textContent = 'Stop pitch display';
        const buf = new Float32Array(an.fftSize);
        pitchTimer = setInterval(() => {
          an.getFloatTimeDomainData(buf);
          let bestLag = -1, bestCorr = 0;
          for (let lag = 24; lag < 900; lag++) {
            let corr = 0;
            for (let i = 0; i < 1024; i++) corr += buf[i] * buf[i + lag];
            if (corr > bestCorr) { bestCorr = corr; bestLag = lag; }
          }
          if (bestLag > 0 && bestCorr > 0.6) {
            const freq = audioCtx.sampleRate / bestLag;
            const midi = C.freqToMidi(freq);
            const nearest = Math.round(midi);
            const cents = Math.round((midi - nearest) * 100);
            $('pitchReadout').textContent = C.noteName(nearest) + ' · ' + freq.toFixed(1) + ' Hz · ' +
              (cents >= 0 ? '+' : '') + cents + ' cents';
          } else {
            $('pitchReadout').textContent = 'Listening…';
          }
        }, 120);
      } catch (e) { toast('Microphone unavailable: ' + e.message); }
    };

    $('audioFile').onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      ensureAudio();
      const buffer = await audioCtx.decodeAudioData(await file.arrayBuffer());
      let track = selectedTrack();
      if (!track.clips) {
        track = C.makeTrack('audio', file.name.replace(/\.[^.]+$/, ''));
        project.tracks.push(track); selectedTrackId = track.id;
      }
      await addClipToTrack(track, buffer, file.name, 0, 1);
      toast('Audio placed on ' + track.name);
    };
    $('midiFile').onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const notes = parseMidiNotes(await file.arrayBuffer());
        const bass = project.tracks.find((t) => t.type === 'bass');
        const keys = project.tracks.find((t) => t.type === 'keys');
        if (bass) bass.notes = notes.filter((n) => n.midi < 55 && n.channel !== 9);
        if (keys) keys.notes = notes.filter((n) => n.midi >= 55 && n.channel !== 9);
        renderAll();
        toast(notes.length + ' MIDI notes imported.');
      } catch (err) { toast('MIDI import failed: ' + err.message); }
    };

    // Aries TTS: clean layer + processed layer, quantized with time-stretch.
    $('btnTtsRender').onclick = async () => {
      const text = $('ttsText').value.trim();
      if (!text) return toast('Type lyrics first.');
      const btn = $('btnTtsRender');
      btn.disabled = true; btn.textContent = 'Rendering…';
      try {
        ensureAudio();
        const result = await window.AriesTTS.synthesize(
          text, parseFloat($('ttsSpeed').value),
          (msg) => { $('ttsStatus').textContent = msg; }
        );
        const samples = result.samples;
        const trim = C.trimSilence(samples, 0.008);
        const trimmed = samples.slice(trim.start, trim.end);
        const buffer = audioCtx.createBuffer(1, trimmed.length, result.sampleRate);
        buffer.copyToChannel(trimmed, 0);
        const fitBars = parseInt($('ttsBars').value, 10);
        const rate = fitBars > 0 ? C.clamp(C.fitRate(buffer.duration, fitBars, project.bpm), 0.5, 2) : 1;
        const startStep = (C.clamp(parseInt($('ttsStartBar').value, 10) || 1, 1, project.bars) - 1) * 16;
        const clean = C.makeTrack('tts', 'Aries TTS · Clean');
        clean.fx = Object.assign(C.defaultFx(), C.VOCAL_PRESETS.Clean, { preset: 'Clean' });
        const processed = C.makeTrack('tts', 'Aries TTS · Processed');
        processed.fx = Object.assign(C.defaultFx(), C.VOCAL_PRESETS['Vocal Nine'], { preset: 'Vocal Nine' });
        processed.volume = 0.55;
        project.tracks.push(clean, processed);
        selectedTrackId = processed.id;
        await addClipToTrack(clean, buffer, 'TTS clean', startStep, rate);
        await addClipToTrack(processed, buffer, 'TTS processed', startStep, rate);
        rebuildTrackNodes(); renderAll();
        $('ttsStatus').textContent = 'Rendered ' + buffer.duration.toFixed(2) + 's in Aries voice, ' +
          'quantized to bar ' + (startStep / 16 + 1) + ' at rate ' + rate.toFixed(3) +
          ' (time-stretch inside the quantize). Clean and processed layers are separate tracks.';
        toast('Aries TTS placed: clean + processed layers.');
      } catch (e) {
        $('ttsStatus').textContent = 'TTS render failed: ' + e.message;
      } finally {
        btn.disabled = false; btn.textContent = 'Render into tracks';
      }
    };

    $('btnAnalyze').onclick = async () => {
      toast('Rendering mixdown for analysis…');
      const buffer = await renderMixdown();
      const a = C.analyzeSamples(buffer.getChannelData(0), buffer.sampleRate);
      $('analysisOut').innerHTML =
        '<div>Peak <b>' + a.peakDb + ' dBFS</b> · RMS <b>' + a.rmsDb + ' dBFS</b> · Crest <b>' + a.crestDb +
        ' dB</b> · Low-energy ratio <b>' + a.lowRatio + '</b></div>' +
        a.suggestions.map((s) => '<div>• ' + s + '</div>').join('');
    };
    $('btnExportWav').onclick = async () => {
      toast('Rendering WAV…');
      const buffer = await renderMixdown();
      download(bufferToWavBlob(buffer), slug(project.title) + '.wav');
      toast('WAV exported.');
    };
    $('btnExportMidi').onclick = () => {
      download(new Blob([C.exportMidi(project)], { type: 'audio/midi' }), slug(project.title) + '.mid');
      toast('MIDI exported.');
    };

    async function publish() {
      const feed = getFeed();
      const previous = feed.length ? feed[0].hash : 'genesis';
      const packet = C.provenancePacket(project, previous);
      packet.sha256 = await sha256Hex(C.canonical(C.serializeProject(project)) + packet.hash);
      $('provenanceOut').textContent = JSON.stringify(packet, null, 2);
      feed.unshift({
        title: project.title, author: profile.name, publishedAt: packet.publishedAt,
        hash: packet.hash, sha256: packet.sha256, bpm: project.bpm,
        key: C.NOTE_NAMES[project.key], mode: project.mode, likes: 0, comments: [],
      });
      setFeed(feed);
      renderFeed();
      toast('Published with provenance ' + packet.hash);
      return packet;
    }
    $('btnProvenance').onclick = publish;
    $('btnPublishTop').onclick = async () => {
      $$('#editorTabs button').find((b) => b.dataset.tab === 'publish').click();
      await publish();
    };

    let vizRecorder = null, vizChunks = [];
    $('btnVizRecord').onclick = () => {
      ensureAudio();
      if (vizRecorder && vizRecorder.state === 'recording') { vizRecorder.stop(); return; }
      const canvasStream = $('visualizer').captureStream(30);
      const mixed = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...masterDest.stream.getAudioTracks(),
      ]);
      vizChunks = [];
      vizRecorder = new MediaRecorder(mixed, { mimeType: 'video/webm' });
      vizRecorder.ondataavailable = (e) => vizChunks.push(e.data);
      vizRecorder.onstop = () => {
        const blob = new Blob(vizChunks, { type: 'video/webm' });
        const link = $('vizDownload');
        link.href = URL.createObjectURL(blob);
        link.hidden = false;
        $('btnVizRecord').textContent = '● Record visualizer';
        toast('Visualizer video ready to download.');
      };
      vizRecorder.start();
      $('btnVizRecord').textContent = '■ Stop recording';
      if (!playing) playTransport();
    };

    $('royaltyGross').oninput = renderRoyalty;
    $('btnAddSplit').onclick = () => { splits.push({ name: 'Collaborator', pct: 0 }); renderSplits(); };

    function shareLink() {
      const url = location.origin + location.pathname + '#p=' + C.shareEncode(project);
      if (navigator.clipboard) navigator.clipboard.writeText(url);
      toast('Share link copied. It carries the project; recorded audio stays in exports.');
      return url;
    }
    $('btnShare').onclick = shareLink;
    $('btnShare2').onclick = shareLink;

    $('btnProjects').onclick = () => { $('drawer').hidden = false; renderProjectList(); };
    $('btnProfile').onclick = () => { $('drawer').hidden = false; renderProjectList(); };
    $('btnCloseDrawer').onclick = () => { $('drawer').hidden = true; };
    $('btnSaveProject').onclick = async () => {
      project.updatedAt = new Date().toISOString();
      await idbPut('projects', C.serializeProject(project));
      renderProjectList();
      toast('Saved ' + project.title);
    };
    $('btnNewProject').onclick = () => {
      stopTransport();
      project = C.starterProject();
      selectedTrackId = project.tracks[0].id;
      rebuildTrackNodes(); renderAll();
      $('drawer').hidden = true;
      toast('New session ready.');
    };
    $('btnExportProject').onclick = () => {
      download(new Blob([JSON.stringify(C.serializeProject(project), null, 2)], { type: 'application/json' }),
        slug(project.title) + '.json');
    };
    $('projectFile').onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      project = JSON.parse(await file.text());
      selectedTrackId = project.tracks[0].id;
      await hydrateClips();
      rebuildTrackNodes(); renderAll();
      toast('Imported ' + project.title);
    };
    $('profileName').value = profile.name;
    $('profileColor').value = profile.color;
    $('profileName').oninput = () => {
      profile.name = $('profileName').value;
      localStorage.setItem('fif-profile', JSON.stringify(profile));
    };
    $('profileColor').oninput = () => {
      profile.color = $('profileColor').value;
      localStorage.setItem('fif-profile', JSON.stringify(profile));
    };

    document.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) {
        e.preventDefault();
        playTransport();
      }
      if (e.key === 'Escape') $('drawer').hidden = true;
    });
  }

  // ---------- Init ----------
  bind();
  if (location.hash.startsWith('#p=')) {
    try {
      project = C.shareDecode(location.hash.slice(3));
      selectedTrackId = project.tracks[0].id;
      toast('Shared project loaded: ' + project.title);
    } catch (e) { /* keep starter */ }
  }
  renderAll();
  renderFeed();
  renderSplits();
  highlightStep(0);
})();
