// Frozen In Flames: Ignition — studio application
// By Aries Drake Hilton (Frozen In Flames), Lucid Triangulation Records.
(function () {
  'use strict';
  const C = window.FIFCore;
  const E = window.FIFEngine;
  const S = window.FIFSocial;
  const ambience = window.FIFUI.createAmbience();
  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  let project = C.normalizeProject(C.starterProject());
  let selectedTrackId = project.tracks[0].id;
  let audioCtx = null, masterGain, masterComp, analyser, masterDest, graph = null, reverbIR = null;
  let workletNode = null, workletPeak = 0;
  let clipBuffers = new Map();
  let playing = false, currentStep = 0, nextStepTime = 0, schedulerTimer = null;
  let scheduledSources = [];
  let mediaRecorder = null, recordChunks = [], recording = false;
  let profile = JSON.parse(localStorage.getItem('fif-profile') || '{"name":"Aries Hilton","color":"#47c2ff"}');
  let history = C.createHistory(80);
  let room = null, peer = null, applyingRemote = false;

  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3600);
  }
  function selectedTrack() { return project.tracks.find((t) => t.id === selectedTrackId) || project.tracks[0]; }
  function patternSteps() { return (project.patternBars || 4) * 16; }
  function arrangementSteps() {
    return project.playMode === 'arrangement' ? (project.arrangementBars || 8) * 16 : patternSteps();
  }
  function totalSteps() { return arrangementSteps(); }

  // ---------- History + collaboration ops ----------
  function snapshot() { return C.serializeProject(project); }
  function pushHistory() { C.historyPush(history, snapshot()); updateUndoButtons(); }
  function updateUndoButtons() {
    $('btnUndo').disabled = !history.past.length;
    $('btnRedo').disabled = !history.future.length;
  }
  function mutate(fn, op) {
    pushHistory();
    fn();
    project.updatedAt = new Date().toISOString();
    syncActivePattern();
    rebuildGraph();
    renderAll();
    broadcastOp(op || { type: 'project', project: snapshot() });
  }
  function broadcastOp(op) {
    if (applyingRemote) return;
    const payload = Object.assign({ from: profile.name, at: Date.now() }, op);
    if (room) room.send(payload).catch(() => {});
    if (peer) peer.send(payload);
  }
  function applyRemoteOp(op) {
    if (!op || op.from === profile.name) return;
    applyingRemote = true;
    try {
      if (op.type === 'project' && op.project) {
        const keepTitle = project.title;
        project = C.normalizeProject(op.project);
        if (!project.tracks.find((t) => t.id === selectedTrackId)) selectedTrackId = project.tracks[0].id;
        hydrateClips();
        rebuildGraph(); renderAll();
        toast('Live edit from ' + op.from + (keepTitle !== project.title ? ': ' + project.title : ''));
      }
    } finally { applyingRemote = false; }
  }
  function syncActivePattern() {
    const active = (project.patterns || []).find((p) => p.id === project.activePatternId);
    if (!active) return;
    const snap = C.snapshotPattern(project, active.name);
    active.drums = snap.drums; active.notesByType = snap.notesByType; active.bars = snap.bars;
  }

  // ---------- Audio graph ----------
  function ensureAudio() {
    if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return audioCtx; }
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain(); masterGain.gain.value = parseFloat($('masterGain').value);
    masterComp = audioCtx.createDynamicsCompressor();
    masterComp.threshold.value = -12; masterComp.ratio.value = 4;
    analyser = audioCtx.createAnalyser(); analyser.fftSize = 2048;
    masterDest = audioCtx.createMediaStreamDestination();
    reverbIR = E.impulseResponse(audioCtx, 2.4, 2.6);
    masterGain.connect(masterComp); masterComp.connect(analyser);
    analyser.connect(audioCtx.destination); analyser.connect(masterDest);
    rebuildGraph();
    drawMeters();
    updateLatencyReadout();
    E.initWorklet(audioCtx, (m) => { workletPeak = m.peak; }).then((result) => {
      if (result.ok) {
        workletNode = result.node;
        // Meter tap on the audio thread; analyser remains the visual source.
        analyser.connect(workletNode);
        const silent = audioCtx.createGain(); silent.gain.value = 0;
        workletNode.connect(silent); silent.connect(audioCtx.destination);
        $('workletStatus').textContent = 'Audio thread processor active: metering runs off the interface thread.';
      } else {
        $('workletStatus').textContent = 'Audio thread processor unavailable here (' + result.reason + '). Metering falls back to the analyser; playback is unaffected.';
      }
    });
    return audioCtx;
  }
  function helpers() {
    return { reverbIR, impulseResponse: (s, d) => E.impulseResponse(audioCtx, s, d), pitchNode: (ctx, params) => E.pitchNode(ctx, params) };
  }
  function rebuildGraph() {
    if (!audioCtx) return;
    graph = E.buildGraph(audioCtx, project, masterGain, helpers());
  }
  function trackInput(track) {
    ensureAudio();
    if (!graph || !graph.trackNodes.has(track.id)) rebuildGraph();
    return graph.trackNodes.get(track.id).input;
  }
  function updateLatencyReadout() {
    const report = C.latencyReport(audioCtx || {}, project.latencyMs || 0);
    $('latencyReadout').textContent = 'Latency ' + report.totalMs.toFixed(1) + ' ms';
    $('latencyDetail').textContent = audioCtx
      ? 'Output ' + report.outputMs.toFixed(1) + ' ms · base ' + report.baseMs.toFixed(1) +
        ' ms · manual calibration ' + report.manualMs + ' ms · total ' + report.totalMs.toFixed(1) +
        ' ms (' + C.latencyOffsetSteps(report.totalMs, project.bpm) + ' steps at ' + project.bpm + ' BPM). Recorded and punched clips are shifted earlier by this amount.'
      : 'Start playback once to measure output latency.';
    return report;
  }

  // ---------- Scheduling ----------
  function scheduleStep(step, time) {
    const stepDur = C.stepDuration(project.bpm);
    const data = C.patternStepData(project, step);
    E.applyAutomation(project, graph, step % patternSteps(), time);
    if (data) {
      const { pattern, localStep } = data;
      for (const track of project.tracks) {
        const nodes = graph.trackNodes.get(track.id);
        if (!nodes) continue;
        if (track.type === 'drums') {
          for (const v of C.DRUM_VOICES) {
            const vel = pattern.drums[v] && pattern.drums[v][localStep];
            if (vel) E.playDrum(audioCtx, nodes.input, v, time, vel);
          }
        } else if (track.notes) {
          const notes = (pattern.notesByType && pattern.notesByType[track.type]) || track.notes;
          for (const n of notes) if (n.step === localStep) E.playNote(audioCtx, nodes.input, track, n, time, stepDur);
        }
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

  function scheduleClipSource(track, clip, fromStep, fromTime, segment) {
    const buf = clipBuffers.get(clip.blobKey);
    const nodes = graph.trackNodes.get(track.id);
    if (!buf || !nodes) return;
    const stepDur = C.stepDuration(project.bpm);
    const rate = clip.rate || 1;
    const startStep = segment ? segment.startStep : clip.startStep;
    const clipStart = fromTime + (startStep - fromStep) * stepDur;
    const src = audioCtx.createBufferSource();
    src.buffer = buf; src.playbackRate.value = rate;
    src.connect(nodes.input);
    const offsetSteps = segment ? segment.offsetSteps : (clip.offset || 0);
    const offsetSec = offsetSteps * stepDur * rate;
    const segDur = segment ? (segment.endStep - segment.startStep) * stepDur : undefined;
    if (clipStart >= audioCtx.currentTime) {
      src.start(clipStart, offsetSec, segDur);
    } else {
      const late = (audioCtx.currentTime - clipStart) * rate;
      if (offsetSec + late < buf.duration) src.start(audioCtx.currentTime, offsetSec + late, segDur);
    }
    scheduledSources.push(src);
  }
  function scheduleClips(fromStep, fromTime) {
    for (const track of project.tracks) {
      if (!track.clips && !track.takes) continue;
      const comp = C.compSegments(track);
      if (comp.length) {
        for (const seg of comp) {
          const take = track.takes.find((t) => t.id === seg.takeId);
          if (take) scheduleClipSource(track, take, fromStep, fromTime, seg);
        }
      } else {
        for (const clip of track.clips || []) scheduleClipSource(track, clip, fromStep, fromTime, null);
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
    ensureAudio(); rebuildGraph();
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
  function stopTransport() { pauseTransport(); currentStep = 0; highlightStep(0); }
  function highlightStep(step) {
    const bar = Math.floor(step / 16) + 1, beat = Math.floor((step % 16) / 4) + 1;
    $('position').textContent = 'Bar ' + bar + ' · Beat ' + beat;
    $('playhead').style.left = (step / totalSteps() * 100) + '%';
    const local = step % patternSteps();
    $$('#stepGrid .step').forEach((el) => {
      el.classList.toggle('now', parseInt(el.dataset.step, 10) === local);
    });
  }

  // ---------- Rendering: tracks, lanes, rack, playlist, session ----------
  function renderTracks() {
    const list = $('trackList'); list.innerHTML = '';
    for (const t of project.tracks) {
      const div = document.createElement('div');
      div.className = 'track' + (t.id === selectedTrackId ? ' selected' : '');
      div.innerHTML = '<span class="dot" style="background:' + t.color + '"></span>' +
        '<div class="tname"><b></b><span>' + t.type + ' · ' + C.routeForTrack(project, t).busName + '</span></div>';
      div.querySelector('b').textContent = t.name;
      const mute = document.createElement('button'); mute.className = 'btn mini' + (t.mute ? ' on' : ''); mute.textContent = 'M';
      mute.title = 'Mute'; mute.onclick = (e) => { e.stopPropagation(); mutate(() => { t.mute = !t.mute; }); };
      const solo = document.createElement('button'); solo.className = 'btn mini' + (t.solo ? ' on' : ''); solo.textContent = 'S';
      solo.title = 'Solo'; solo.onclick = (e) => { e.stopPropagation(); mutate(() => { t.solo = !t.solo; }); };
      const vol = document.createElement('input');
      vol.type = 'range'; vol.min = 0; vol.max = 1.2; vol.step = 0.01; vol.value = t.volume;
      vol.setAttribute('aria-label', t.name + ' volume');
      vol.onclick = (e) => e.stopPropagation();
      vol.oninput = () => { t.volume = parseFloat(vol.value); const n = graph && graph.trackNodes.get(t.id); if (n && !t.mute) n.gain.gain.value = t.volume; };
      vol.onchange = () => broadcastOp({ type: 'project', project: snapshot() });
      const del = document.createElement('button'); del.className = 'btn mini ghost'; del.textContent = '✕';
      del.title = 'Delete track';
      del.onclick = (e) => {
        e.stopPropagation();
        if (project.tracks.length <= 1) return toast('Keep at least one track.');
        mutate(() => {
          project.tracks = project.tracks.filter((x) => x.id !== t.id);
          if (selectedTrackId === t.id) selectedTrackId = project.tracks[0].id;
        });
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
      const comp = C.compSegments(t);
      if (comp.length) {
        for (const seg of comp) {
          const el = document.createElement('div'); el.className = 'clip';
          el.style.left = (seg.startStep / totalSteps() * 100) + '%';
          el.style.width = Math.max(4, (seg.endStep - seg.startStep) / totalSteps() * 100) + '%';
          el.textContent = 'Comp · ' + seg.name;
          lane.appendChild(el);
        }
      } else if (t.clips && t.clips.length) {
        for (const clip of t.clips) {
          const el = document.createElement('div'); el.className = 'clip';
          const durSteps = (clip.duration / (clip.rate || 1)) / C.stepDuration(project.bpm);
          el.style.left = (clip.startStep / totalSteps() * 100) + '%';
          el.style.width = Math.max(4, durSteps / totalSteps() * 100) + '%';
          el.textContent = clip.name;
          el.title = clip.name + ' — click to remove';
          el.onclick = () => mutate(() => { t.clips = t.clips.filter((c) => c.id !== clip.id); });
          lane.appendChild(el);
        }
      } else {
        const el = document.createElement('div'); el.className = 'clip';
        el.style.left = '0%'; el.style.width = '100%'; el.style.opacity = '.45';
        el.textContent = t.type === 'drums'
          ? 'Pattern · ' + (project.patternBars || 4) + ' bars'
          : t.notes ? 'Notes · ' + t.notes.length : 'Empty';
        lane.appendChild(el);
      }
      lanes.appendChild(lane);
    }
  }

  function renderSequencer() {
    const grid = $('stepGrid'); grid.innerHTML = '';
    grid.style.setProperty('--steps', patternSteps());
    const track = project.tracks.find((t) => t.type === 'drums');
    if (!track) { grid.innerHTML = '<p class="hint">Add a drum track to program steps.</p>'; }
    else {
      for (const voice of C.DRUM_VOICES) {
        const row = document.createElement('div'); row.className = 'step-row';
        row.style.gridTemplateColumns = '74px repeat(' + patternSteps() + ',minmax(16px,1fr))';
        const label = document.createElement('span'); label.className = 'vlabel'; label.textContent = voice;
        row.appendChild(label);
        for (let step = 0; step < patternSteps(); step++) {
          const b = document.createElement('button');
          b.className = 'step' + (track.pattern[voice][step] ? ' on' : '') + (step % 16 === 0 ? ' bar-start' : '');
          b.dataset.step = step;
          b.setAttribute('aria-label', voice + ' step ' + (step + 1));
          b.onclick = () => {
            pushHistory();
            track.pattern[voice][step] = track.pattern[voice][step] ? 0 : (voice === 'hat' ? 0.7 : 1);
            b.classList.toggle('on', !!track.pattern[voice][step]);
            syncActivePattern(); updateUndoButtons();
            broadcastOp({ type: 'project', project: snapshot() });
            if (track.pattern[voice][step]) { ensureAudio(); E.playDrum(audioCtx, trackInput(track), voice, audioCtx.currentTime, 0.9); }
          };
          row.appendChild(b);
        }
        grid.appendChild(row);
      }
    }
    renderChannelRack();
  }

  function renderChannelRack() {
    const rack = $('channelRack'); rack.innerHTML = '';
    for (const pat of project.patterns || []) {
      const div = document.createElement('div');
      div.className = 'rack-item' + (pat.id === project.activePatternId ? ' active' : '');
      const hits = Object.values(pat.drums || {}).flat().filter((v) => v > 0).length;
      div.innerHTML = '<b></b><span>' + pat.bars + ' bars · ' + hits + ' drum hits</span>';
      div.querySelector('b').textContent = pat.name;
      div.onclick = () => mutate(() => { syncActivePattern(); C.applyPattern(project, pat); });
      rack.appendChild(div);
    }
    const sel = $('placePattern'); sel.innerHTML = '';
    for (const pat of project.patterns || []) {
      const o = document.createElement('option'); o.value = pat.id; o.textContent = pat.name; sel.appendChild(o);
    }
  }

  function renderPlaylist() {
    const grid = $('playlistGrid'); grid.innerHTML = '';
    const bars = project.arrangementBars || 8;
    const row = document.createElement('div'); row.className = 'playlist-row';
    row.style.gridTemplateColumns = 'repeat(' + bars + ',minmax(70px,1fr))';
    for (let bar = 0; bar < bars; bar++) {
      const place = (project.playlist || []).find((pl) => bar >= pl.startBar && bar < pl.startBar + pl.bars);
      const pat = place && (project.patterns || []).find((p) => p.id === place.patternId);
      const cell = document.createElement('button');
      cell.className = 'place-cell' + (pat ? ' filled' : '');
      cell.textContent = pat ? pat.name : 'Bar ' + (bar + 1);
      cell.title = pat ? 'Click to clear this placement' : 'Empty bar';
      cell.onclick = () => {
        if (!place) return;
        mutate(() => { project.playlist = project.playlist.filter((pl) => pl.id !== place.id); });
      };
      row.appendChild(cell);
    }
    grid.appendChild(row);
    const scenes = $('sceneGrid'); scenes.innerHTML = '';
    for (const scene of project.scenes || []) {
      const div = document.createElement('div');
      div.className = 'rack-item' + (scene.patternId === project.activePatternId && project.playMode === 'session' ? ' active' : '');
      div.innerHTML = '<b></b><span>Launch scene</span>';
      div.querySelector('b').textContent = scene.name;
      div.onclick = () => mutate(() => {
        syncActivePattern();
        const pat = (project.patterns || []).find((p) => p.id === scene.patternId);
        if (pat) C.applyPattern(project, pat);
        project.playMode = 'session';
        $('playMode').value = 'session';
      });
      scenes.appendChild(div);
    }
  }

  let pendingSlide = null;
  function renderPiano() {
    const grid = $('pianoGrid'); grid.innerHTML = '';
    let track = selectedTrack();
    if (!track.notes) track = project.tracks.find((t) => t.notes);
    if (!track) { grid.innerHTML = '<p class="hint">Add a bass, keys, or marxophone track.</p>'; return; }
    if ($('tuningSel')) $('tuningSel').value = track.tuning || 'edo12';
    const scale = C.SCALES[project.mode] || C.SCALES.minor;
    const base = track.type === 'bass' ? 36 : 60;
    const rows = [];
    for (let oct = 1; oct >= 0; oct--) {
      for (let i = scale.length - 1; i >= 0; i--) rows.push(base + project.key + scale[i] + oct * 12);
    }
    const ghosts = new Set(C.ghostNotes(project, track).map((g) => g.step + ':' + g.midi));
    for (const midi of rows) {
      const row = document.createElement('div'); row.className = 'piano-row';
      row.style.gridTemplateColumns = '52px repeat(' + patternSteps() + ',minmax(15px,1fr))';
      const label = document.createElement('span'); label.className = 'nlabel'; label.textContent = C.noteName(midi);
      row.appendChild(label);
      for (let step = 0; step < patternSteps(); step++) {
        const cell = document.createElement('button');
        const note = track.notes.find((n) => n.step === step && n.midi === midi);
        cell.className = 'pcell' + (note ? ' on' : '') + (midi % 12 === project.key ? ' root' : '') +
          (!note && ghosts.has(step + ':' + midi) ? ' ghost' : '') + (note && note.slideTo != null ? ' slide' : '');
        if (note) cell.style.opacity = String(0.45 + (note.vel || 0.8) * 0.55);
        cell.setAttribute('aria-label', C.noteName(midi) + ' step ' + (step + 1));
        cell.onclick = () => {
          const vel = parseFloat($('noteVelocity').value);
          const len = parseInt($('noteLen').value, 10);
          if (pendingSlide) {
            const target = pendingSlide;
            pendingSlide = null;
            mutate(() => { target.slideTo = midi; });
            toast('Slide set: ' + C.noteName(target.midi) + ' glides to ' + C.noteName(midi));
            return;
          }
          const idx = track.notes.findIndex((n) => n.step === step && n.midi === midi);
          if (idx >= 0) {
            if (Math.abs((track.notes[idx].vel || 0.8) - vel) > 0.03 && !$('chordKind').value) {
              mutate(() => C.setNoteVelocity(track, step, midi, vel));
              toast('Velocity ' + Math.round(vel * 100) + '% on ' + C.noteName(midi));
            } else {
              mutate(() => track.notes.splice(idx, 1));
            }
            return;
          }
          pushHistory();
          const kind = $('chordKind').value;
          if (kind) {
            const degree = scale.indexOf(((midi - project.key) % 12 + 12) % 12);
            const midis = C.chordNotes(project.key, project.mode, Math.max(0, degree), Math.floor(midi / 12) - 1, kind);
            C.stampChord(track, step, midis, len, vel);
          } else {
            const note2 = { step, midi, len, vel };
            track.notes.push(note2);
            if ($('slideMode').checked) { pendingSlide = note2; toast('Tap the note to glide to.'); }
          }
          syncActivePattern(); updateUndoButtons();
          broadcastOp({ type: 'project', project: snapshot() });
          ensureAudio();
          E.playNote(audioCtx, trackInput(track), track, { midi, len: 2, vel }, audioCtx.currentTime, C.stepDuration(project.bpm));
          renderPiano(); renderLanes();
        };
        row.appendChild(cell);
      }
      grid.appendChild(row);
    }
  }

  // ---------- Automation editor ----------
  const AUTO_RANGES = { volume: [0, 1.2], pan: [-1, 1], saturation: [0, 1], reverb: [0, 1] };
  function renderAutomation() {
    const canvas = $('autoCanvas');
    const ctx = canvas.getContext('2d');
    const track = selectedTrack();
    const param = $('autoParam').value;
    const [lo, hi] = AUTO_RANGES[param];
    const fallback = param === 'volume' ? track.volume : param === 'pan' ? track.pan : track.fx[param];
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(36,48,74,.9)';
    for (let bar = 0; bar <= (project.patternBars || 4); bar++) {
      const x = bar / (project.patternBars || 4) * W;
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    ctx.strokeStyle = '#47c2ff'; ctx.lineWidth = 2.5; ctx.beginPath();
    for (let step = 0; step <= patternSteps(); step++) {
      const v = C.automationValue(track.automation[param], step, fallback);
      const x = step / patternSteps() * W;
      const y = H - (v - lo) / (hi - lo) * (H - 16) - 8;
      if (step === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.fillStyle = '#ffd166';
    for (const pt of track.automation[param] || []) {
      const x = pt.step / patternSteps() * W;
      const y = H - (pt.value - lo) / (hi - lo) * (H - 16) - 8;
      ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill();
    }
    $('autoReadout').textContent = track.name + ' · ' + param + ' · ' +
      (track.automation[param] || []).length + ' points. Click to add, click a point to remove.';
  }
  function bindAutomation() {
    const canvas = $('autoCanvas');
    canvas.onclick = (e) => {
      const rect = canvas.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;
      const step = Math.round(x * patternSteps());
      const param = $('autoParam').value;
      const [lo, hi] = AUTO_RANGES[param];
      const value = Math.round((lo + (1 - y) * (hi - lo)) * 100) / 100;
      const track = selectedTrack();
      const existing = (track.automation[param] || []).findIndex((p) => Math.abs(p.step - step) <= 1);
      mutate(() => {
        if (existing >= 0) track.automation[param].splice(existing, 1);
        else C.setAutomationPoint(track, param, step, C.clamp(value, lo, hi));
      });
    };
    $('autoParam').onchange = renderAutomation;
    $('btnClearAuto').onclick = () => mutate(() => { selectedTrack().automation[$('autoParam').value] = []; });
  }

  // ---------- Takes, comp, warp ----------
  function renderTakes() {
    const track = selectedTrack();
    const box = $('takeList'); box.innerHTML = '';
    if (!track.takes || !track.takes.length) {
      box.innerHTML = '<p class="hint">No takes on ' + track.name + ' yet. Punch record to lay one down.</p>';
    }
    (track.takes || []).forEach((take, ti) => {
      const div = document.createElement('div'); div.className = 'take-item';
      const regions = (take.regions || []).map((r) =>
        'bars ' + (r.startStep / 16 + 1) + '–' + (r.endStep / 16)).join(', ') || 'no comp region';
      div.innerHTML = '<b></b><div class="status">Starts bar ' + (take.startStep / 16 + 1) +
        ' · ' + take.duration.toFixed(2) + 's · comp: ' + regions + '</div>';
      div.querySelector('b').textContent = take.name;
      const row = document.createElement('div'); row.className = 'row wrap';
      const startBar = document.createElement('input');
      startBar.type = 'number'; startBar.min = 1; startBar.value = take.startStep / 16 + 1;
      startBar.setAttribute('aria-label', 'Comp start bar');
      const endBar = document.createElement('input');
      endBar.type = 'number'; endBar.min = 2; endBar.value = take.startStep / 16 + 3;
      endBar.setAttribute('aria-label', 'Comp end bar');
      const use = document.createElement('button'); use.className = 'btn small primary'; use.textContent = 'Use in comp';
      use.onclick = () => mutate(() => {
        C.selectCompRegion(track, take.id,
          (parseInt(startBar.value, 10) - 1) * 16,
          (parseInt(endBar.value, 10) - 1) * 16);
      });
      const del = document.createElement('button'); del.className = 'btn small ghost'; del.textContent = 'Delete take';
      del.onclick = () => mutate(() => { track.takes.splice(ti, 1); });
      row.append(startBar, endBar, use, del);
      div.appendChild(row);
      box.appendChild(div);
    });

    const warp = $('warpList'); warp.innerHTML = '';
    let anyClip = false;
    for (const t of project.tracks) {
      for (const clip of t.clips || []) {
        anyClip = true;
        const div = document.createElement('div'); div.className = 'warp-item';
        div.innerHTML = '<b></b><div class="status">' + t.name + ' · ' + clip.duration.toFixed(2) +
          's · rate ' + (clip.rate || 1).toFixed(3) + ' · warped length ' +
          C.warpedDuration(clip.duration, clip.rate || 1).toFixed(2) + 's</div>';
        div.querySelector('b').textContent = clip.name;
        const row = document.createElement('div'); row.className = 'row wrap';
        const bars = document.createElement('select');
        bars.setAttribute('aria-label', 'Fit clip to bars');
        for (const b of [1, 2, 4, 8]) {
          const o = document.createElement('option'); o.value = b; o.textContent = b + ' bars'; bars.appendChild(o);
        }
        bars.value = clip.warpBars || 2;
        const fit = document.createElement('button'); fit.className = 'btn small primary'; fit.textContent = 'Warp fit';
        fit.onclick = async () => {
          ensureAudio();
          const buf = clipBuffers.get(clip.blobKey) || await loadClipBuffer(clip.blobKey);
          if (!buf) return toast('Clip audio not loaded yet.');
          const rate = C.clamp(C.warpRateForBars(buf.duration, parseInt(bars.value, 10), project.bpm), 0.4, 2.5);
          const warped = E.warpBuffer(audioCtx, buf, rate);
          pushHistory();
          clip.blobKey = await storeClipBuffer(warped);
          clip.duration = warped.duration;
          clip.rate = 1; clip.warpBars = parseInt(bars.value, 10);
          updateUndoButtons(); renderAll();
          broadcastOp({ type: 'project', project: snapshot() });
          toast(clip.name + ' warped to ' + bars.value + ' bars, pitch preserved.');
        };
        const rate = document.createElement('input');
        rate.type = 'range'; rate.min = 0.5; rate.max = 2; rate.step = 0.01; rate.value = clip.rate || 1;
        rate.setAttribute('aria-label', 'Clip rate');
        rate.onchange = () => mutate(() => { clip.rate = parseFloat(rate.value); });
        row.append(bars, fit, rate);
        div.appendChild(row);
        warp.appendChild(div);
      }
    }
    if (!anyClip) warp.innerHTML = '<p class="hint">Record or import audio and its clips appear here for warping.</p>';
  }

  // ---------- Plugin rack ----------
  function rackTargets() {
    return project.tracks.map((t) => ({ id: t.id, label: 'Track · ' + t.name, obj: t }))
      .concat((project.buses || []).map((b) => ({ id: b.id, label: 'Bus · ' + b.name, obj: b })));
  }
  function renderPlugins() {
    const targetSel = $('rackTarget');
    const current = targetSel.value || selectedTrackId;
    targetSel.innerHTML = '';
    for (const t of rackTargets()) {
      const o = document.createElement('option'); o.value = t.id; o.textContent = t.label; targetSel.appendChild(o);
    }
    targetSel.value = rackTargets().some((t) => t.id === current) ? current : selectedTrackId;
    const typeSel = $('pluginType');
    if (!typeSel.options.length) {
      for (const [type, def] of Object.entries(C.PLUGIN_TYPES)) {
        const o = document.createElement('option'); o.value = type; o.textContent = def.label; typeSel.appendChild(o);
      }
    }
    const presets = JSON.parse(localStorage.getItem('fif-rack-presets') || '{}');
    const presetSel = $('rackPreset'); presetSel.innerHTML = '';
    for (const name of Object.keys(presets)) {
      const o = document.createElement('option'); o.value = name; o.textContent = name; presetSel.appendChild(o);
    }
    const target = rackTargets().find((t) => t.id === targetSel.value);
    const box = $('pluginRack'); box.innerHTML = '';
    if (!target || !target.obj.plugins.length) {
      box.innerHTML = '<p class="hint">Empty rack. Add a module and it inserts after the Vocal Nine chain, in order.</p>';
      return;
    }
    target.obj.plugins.forEach((plugin, idx) => {
      const div = document.createElement('div');
      div.className = 'plugin-item' + (plugin.bypass ? ' bypassed' : '');
      div.innerHTML = '<h4>' + (idx + 1) + '. ' + C.PLUGIN_TYPES[plugin.type].label + '</h4>';
      const params = document.createElement('div'); params.className = 'plugin-params';
      for (const [key, value] of Object.entries(plugin.params)) {
        const lab = document.createElement('label');
        lab.textContent = key + ' ' + value;
        const input = document.createElement('input');
        input.type = 'range';
        const ranges = { gain: [0, 2], low: [-12, 12], mid: [-12, 12], high: [-12, 12], cutoff: [200, 16000], resonance: [0.1, 8], time: [0.05, 1.5] };
        const [lo, hi] = ranges[key] || [0, 1];
        input.min = lo; input.max = hi; input.step = (hi - lo) / 100; input.value = value;
        input.setAttribute('aria-label', plugin.type + ' ' + key);
        input.oninput = () => { plugin.params[key] = parseFloat(input.value); lab.firstChild.textContent = key + ' ' + input.value; };
        input.onchange = () => mutate(() => {});
        lab.appendChild(input);
        params.appendChild(lab);
      }
      div.appendChild(params);
      const row = document.createElement('div'); row.className = 'row wrap';
      const bypass = document.createElement('button');
      bypass.className = 'btn small' + (plugin.bypass ? ' primary' : ' ghost');
      bypass.textContent = plugin.bypass ? 'Bypassed' : 'Bypass';
      bypass.onclick = () => mutate(() => { plugin.bypass = !plugin.bypass; });
      const up = document.createElement('button'); up.className = 'btn small ghost'; up.textContent = '↑';
      up.onclick = () => mutate(() => C.movePlugin(target.obj.plugins, plugin.id, -1));
      const down = document.createElement('button'); down.className = 'btn small ghost'; down.textContent = '↓';
      down.onclick = () => mutate(() => C.movePlugin(target.obj.plugins, plugin.id, 1));
      const del = document.createElement('button'); del.className = 'btn small ghost'; del.textContent = 'Remove';
      del.onclick = () => mutate(() => { target.obj.plugins = target.obj.plugins.filter((p) => p.id !== plugin.id); });
      row.append(bypass, up, down, del);
      div.appendChild(row);
      box.appendChild(div);
    });
  }

  // ---------- Vocal Nine + mixer + buses ----------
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
      b.onclick = () => mutate(() => {
        Object.assign(selectedTrack().fx, C.VOCAL_PRESETS[name], { preset: name });
      });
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
        rebuildGraph();
      };
      input.onchange = () => broadcastOp({ type: 'project', project: snapshot() });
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
      const busSel = document.createElement('select');
      busSel.setAttribute('aria-label', t.name + ' output bus');
      const masterOpt = document.createElement('option'); masterOpt.value = 'master'; masterOpt.textContent = 'Master';
      busSel.appendChild(masterOpt);
      for (const bus of project.buses || []) {
        const o = document.createElement('option'); o.value = bus.id; o.textContent = bus.name; busSel.appendChild(o);
      }
      busSel.value = t.busId || 'master';
      busSel.onchange = () => mutate(() => { t.busId = busSel.value; });
      const volLab = document.createElement('label'); volLab.textContent = 'Volume';
      const vol = document.createElement('input');
      vol.type = 'range'; vol.min = 0; vol.max = 1.2; vol.step = 0.01; vol.value = t.volume;
      vol.oninput = () => { t.volume = parseFloat(vol.value); const n = graph && graph.trackNodes.get(t.id); if (n && !t.mute) n.gain.gain.value = t.volume; };
      const panLab = document.createElement('label'); panLab.textContent = 'Pan';
      const pan = document.createElement('input');
      pan.type = 'range'; pan.min = -1; pan.max = 1; pan.step = 0.01; pan.value = t.pan;
      pan.oninput = () => { t.pan = parseFloat(pan.value); const n = graph && graph.trackNodes.get(t.id); if (n) n.pan.pan.value = t.pan; };
      const sendRLab = document.createElement('label'); sendRLab.className = 'send-lab'; sendRLab.textContent = 'Reverb send';
      const sendR = document.createElement('input');
      sendR.type = 'range'; sendR.min = 0; sendR.max = 1; sendR.step = 0.01; sendR.value = t.sends.reverb;
      sendR.oninput = () => { t.sends.reverb = parseFloat(sendR.value); const n = graph && graph.trackNodes.get(t.id); if (n) n.sendReverb.gain.value = t.sends.reverb; };
      const sendDLab = document.createElement('label'); sendDLab.className = 'send-lab'; sendDLab.textContent = 'Delay send';
      const sendD = document.createElement('input');
      sendD.type = 'range'; sendD.min = 0; sendD.max = 1; sendD.step = 0.01; sendD.value = t.sends.delay;
      sendD.oninput = () => { t.sends.delay = parseFloat(sendD.value); const n = graph && graph.trackNodes.get(t.id); if (n) n.sendDelay.gain.value = t.sends.delay; };
      strip.append(busSel, volLab, vol, panLab, pan, sendRLab, sendR, sendDLab, sendD);
      box.appendChild(strip);
    }
    const busBox = $('busMixer'); busBox.innerHTML = '';
    busBox.style.display = 'grid';
    busBox.style.gridTemplateColumns = 'repeat(auto-fit,minmax(150px,1fr))';
    busBox.style.gap = '.8rem';
    for (const bus of project.buses || []) {
      const strip = document.createElement('div'); strip.className = 'strip bus-strip';
      strip.innerHTML = '<b></b>';
      strip.querySelector('b').textContent = bus.name;
      const volLab = document.createElement('label'); volLab.textContent = 'Bus volume';
      const vol = document.createElement('input');
      vol.type = 'range'; vol.min = 0; vol.max = 1.2; vol.step = 0.01; vol.value = bus.volume;
      vol.oninput = () => { bus.volume = parseFloat(vol.value); const n = graph && graph.busNodes.get(bus.id); if (n) n.gain.gain.value = bus.mute ? 0 : bus.volume; };
      const panLab = document.createElement('label'); panLab.textContent = 'Bus pan';
      const pan = document.createElement('input');
      pan.type = 'range'; pan.min = -1; pan.max = 1; pan.step = 0.01; pan.value = bus.pan || 0;
      pan.oninput = () => { bus.pan = parseFloat(pan.value); const n = graph && graph.busNodes.get(bus.id); if (n) n.pan.pan.value = bus.pan; };
      const mute = document.createElement('button');
      mute.className = 'btn small' + (bus.mute ? ' primary' : ' ghost');
      mute.textContent = bus.mute ? 'Bus muted' : 'Mute bus';
      mute.onclick = () => mutate(() => { bus.mute = !bus.mute; });
      strip.append(volLab, vol, panLab, pan, mute);
      busBox.appendChild(strip);
    }
  }

  function renderAll() {
    $('projectTitle').value = project.title;
    $('bpm').value = project.bpm;
    $('keySel').value = project.key;
    $('modeSel').value = project.mode;
    $('patternBars').value = String(project.patternBars || 4);
    $('playMode').value = project.playMode || 'pattern';
    $('latencyMs').value = project.latencyMs || 0;
    renderTracks(); renderSequencer(); renderPlaylist(); renderPiano();
    renderFx(); renderMixer(); renderAutomation(); renderTakes(); renderPlugins();
    renderChords(); updateUndoButtons(); updateLatencyReadout();
  }
  function renderChords() {
    const prog = C.progression(project.key, project.mode, 3);
    $('chordReadout').textContent = 'Progression: ' + prog.map((c) => C.noteName(c.root)).join(' → ') +
      ' in ' + C.NOTE_NAMES[project.key] + ' ' + project.mode;
  }

  // ---------- Meters, spectrum, visualizer, reactive interface ----------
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
      peak = Math.max(peak, workletPeak * 0.9);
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
      let low = 0, high = 0;
      for (let i = 0; i < 24; i++) low += fd[i];
      for (let i = 200; i < 420; i++) high += fd[i];
      low /= 24 * 255; high /= 220 * 255;
      // Whole interface reacts to the mix, driven by measured gain.
      ambience.apply(peak, low, high);
      const t = performance.now() / 1000;
      viz.fillStyle = 'rgba(5,8,15,0.32)'; viz.fillRect(0, 0, 640, 300);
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
      const req = indexedDB.open('fif-ignition', 1);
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
    if (!key) return null;
    if (clipBuffers.has(key)) return clipBuffers.get(key);
    const blob = await idbGet('audio', key).catch(() => null);
    if (!blob) return null;
    ensureAudio();
    const buf = await audioCtx.decodeAudioData(await blob.arrayBuffer());
    clipBuffers.set(key, buf);
    return buf;
  }
  async function hydrateClips() {
    for (const t of project.tracks) {
      for (const clip of t.clips || []) if (clip.blobKey) await loadClipBuffer(clip.blobKey).catch(() => null);
      for (const take of t.takes || []) if (take.blobKey) await loadClipBuffer(take.blobKey).catch(() => null);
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

  // ---------- Recording, punch-in, import ----------
  async function captureAudio(seconds) {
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
    return audioCtx.decodeAudioData(await blob.arrayBuffer());
  }
  async function recordToTrack(track, seconds) {
    const buffer = await captureAudio(seconds);
    if (track) {
      const report = updateLatencyReadout();
      const start = C.compensatedStartStep(0, report.totalMs, project.bpm);
      pushHistory();
      await addClipToTrack(track, buffer, 'Recording ' + new Date().toLocaleTimeString(), start, 1);
      updateUndoButtons();
      broadcastOp({ type: 'project', project: snapshot() });
    }
    return buffer;
  }
  async function punchRecord() {
    let track = selectedTrack();
    if (!track.clips) {
      track = project.tracks.find((t) => t.clips) || C.makeTrack('audio', 'Vocal');
      if (!project.tracks.includes(track)) project.tracks.push(track);
      selectedTrackId = track.id;
    }
    const inBar = Math.max(1, parseInt($('punchIn').value, 10) || 1);
    const outBar = Math.max(inBar + 1, parseInt($('punchOut').value, 10) || inBar + 2);
    const bars = outBar - inBar;
    const seconds = bars * 16 * C.stepDuration(project.bpm);
    toast('Punch recording bars ' + inBar + '–' + (outBar - 1) + ' on ' + track.name + '…');
    if (!playing) playTransport();
    const buffer = await captureAudio(seconds);
    const report = updateLatencyReadout();
    const startStep = C.compensatedStartStep((inBar - 1) * 16, report.totalMs, project.bpm);
    pushHistory();
    const blobKey = await storeClipBuffer(buffer);
    const take = {
      id: C.uid('take'),
      name: 'Take ' + ((track.takes || []).length + 1),
      blobKey, duration: buffer.duration, startStep, rate: 1,
      regions: [{ startStep: (inBar - 1) * 16, endStep: (outBar - 1) * 16, selected: true }],
    };
    // Newest take wins its range in the comp until reselected.
    for (const old of track.takes) {
      old.regions = (old.regions || []).filter((r) =>
        r.endStep <= take.regions[0].startStep || r.startStep >= take.regions[0].endStep);
    }
    track.takes.push(take);
    updateUndoButtons(); renderAll();
    broadcastOp({ type: 'project', project: snapshot() });
    toast(take.name + ' punched in and placed in the comp.');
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
              step: Math.round(o.tick / (ppq / 4)) % patternSteps(),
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

  // ---------- Offline mixdown: arrangement, buses, automation, comp ----------
  async function renderMixdown() {
    const stepDur = C.stepDuration(project.bpm);
    const steps = totalSteps();
    const duration = steps * stepDur + 2;
    const ctx = new OfflineAudioContext(2, Math.ceil(duration * 44100), 44100);
    const master = ctx.createGain(); master.gain.value = parseFloat($('masterGain').value);
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -12; comp.ratio.value = 4;
    master.connect(comp); comp.connect(ctx.destination);
    const offlineHelpers = {
      reverbIR: E.impulseResponse(ctx, 2.4, 2.6),
      impulseResponse: (s, d) => E.impulseResponse(ctx, s, d),
      pitchNode: () => null, // offline render: doubling fallback, labeled in rack
    };
    const offlineGraph = E.buildGraph(ctx, project, master, offlineHelpers);
    for (let step = 0; step < steps; step++) {
      const time = step * stepDur;
      E.applyAutomation(project, offlineGraph, step % patternSteps(), time);
      const data = C.patternStepData(project, step);
      if (!data) continue;
      const { pattern, localStep } = data;
      for (const track of project.tracks) {
        const nodes = offlineGraph.trackNodes.get(track.id);
        if (!nodes) continue;
        if (track.type === 'drums') {
          for (const v of C.DRUM_VOICES) {
            const vel = pattern.drums[v] && pattern.drums[v][localStep];
            if (vel) E.playDrum(ctx, nodes.input, v, time, vel);
          }
        } else if (track.notes) {
          const notes = (pattern.notesByType && pattern.notesByType[track.type]) || track.notes;
          for (const n of notes) if (n.step === localStep) E.playNote(ctx, nodes.input, track, n, time, stepDur);
        }
      }
    }
    for (const track of project.tracks) {
      const nodes = offlineGraph.trackNodes.get(track.id);
      if (!nodes) continue;
      const compSegs = C.compSegments(track);
      const items = compSegs.length
        ? compSegs.map((seg) => ({ clip: track.takes.find((t) => t.id === seg.takeId), seg }))
        : (track.clips || []).map((clip) => ({ clip, seg: null }));
      for (const { clip, seg } of items) {
        if (!clip) continue;
        const buf = clipBuffers.get(clip.blobKey) || await loadClipBuffer(clip.blobKey);
        if (!buf) continue;
        const src = ctx.createBufferSource();
        src.buffer = buf; src.playbackRate.value = clip.rate || 1;
        src.connect(nodes.input);
        const startStep = seg ? seg.startStep : clip.startStep;
        const offset = (seg ? seg.offsetSteps : (clip.offset || 0)) * stepDur * (clip.rate || 1);
        const segDur = seg ? (seg.endStep - seg.startStep) * stepDur : undefined;
        src.start(startStep * stepDur, offset, segDur);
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
  let feedQuery = '', feedArtist = '';
  let currentSong = null, currentProfile = null, songVizStop = null;
  async function renderFeed() {
    const box = $('feedList'); box.innerHTML = '';
    let feed = C.filterFeed(getFeed(), feedQuery, feedArtist);
    let cloud = false;
    if (S.isCloud()) {
      try { feed = (await S.cloudFeed(feedQuery, feedArtist)).feed; cloud = true; }
      catch (e) { /* local fallback labeled below */ }
    }
    const mode = document.createElement('p');
    mode.className = 'hint';
    mode.textContent = cloud
      ? 'Public feed from your server. Guests listen; likes and comments need an account.'
      : 'Local feed on this device. Connect your server in the Cloud tab to go public.';
    box.appendChild(mode);
    if (!feed.length) {
      const p = document.createElement('p'); p.className = 'hint';
      p.textContent = 'Nothing here yet. Publish from the Publish & Own tab and your song lands here.';
      box.appendChild(p); return;
    }
    feed.forEach((item) => {
      const div = document.createElement('div'); div.className = 'feed-item';
      div.innerHTML = '<h3></h3><p class="meta"></p>';
      div.querySelector('h3').textContent = item.title;
      const prov = item.provenance ? item.provenance.hash : item.hash;
      div.querySelector('.meta').textContent =
        item.author + (item.handle ? ' (@' + item.handle + ')' : '') + ' · ' +
        new Date(item.publishedAt).toLocaleString() +
        (prov ? ' · provenance ' + prov : '') +
        (item.plays != null ? ' · ' + item.plays + ' plays' : '');
      const open = document.createElement('button');
      open.className = 'btn small primary'; open.textContent = 'Listen';
      open.onclick = () => openSong(item, cloud);
      div.appendChild(open);
      if (item.handle && cloud) {
        const prof = document.createElement('button');
        prof.className = 'btn small ghost'; prof.textContent = '@' + item.handle;
        prof.onclick = () => openProfile(item.handle);
        div.appendChild(prof);
      }
      const like = document.createElement('button');
      like.className = 'btn small ghost';
      like.textContent = '♥ ' + item.likes;
      like.onclick = async () => {
        if (cloud) {
          if (!S.token()) return toast('Sign in to like. Guests listen free.');
          try { await S.cloudLike(item.id); } catch (e) { toast(e.message); }
        } else { item.likes++; const all = getFeed(); const row = all.find((x) => x.title === item.title); if (row) row.likes = item.likes; setFeed(all); }
        renderFeed();
      };
      div.appendChild(like);
      for (const c of item.comments || []) {
        const p = document.createElement('p'); p.className = 'comment';
        p.textContent = c.author + ': ' + (c.body || c.text);
        div.appendChild(p);
      }
      const row = document.createElement('div'); row.className = 'row';
      const input = document.createElement('input');
      input.placeholder = cloud && !S.token() ? 'Sign in to comment' : 'Add a comment';
      input.setAttribute('aria-label', 'Comment');
      input.style.flex = '1';
      const send = document.createElement('button'); send.className = 'btn small'; send.textContent = 'Post';
      send.onclick = async () => {
        if (!input.value.trim()) return;
        if (cloud) {
          if (!S.token()) return toast('Sign in to comment. Guests listen free.');
          try { await S.cloudComment(item.id, input.value.trim()); } catch (e) { toast(e.message); }
        } else {
          const all = getFeed();
          const row2 = all.find((x) => x.title === item.title);
          if (row2) { row2.comments = row2.comments || []; row2.comments.push({ author: profile.name, text: input.value.trim() }); setFeed(all); }
        }
        renderFeed();
      };
      row.append(input, send);
      div.appendChild(row);
      box.appendChild(div);
    });
  }

  function openSong(item, cloud) {
    currentSong = item;
    $('profileView').hidden = true;
    $('songView').hidden = false;
    $('songTitle').textContent = item.title;
    $('songMeta').textContent = item.author + (item.handle ? ' (@' + item.handle + ')' : '') +
      ' · ' + (item.plays || 0) + ' plays · ' + (item.likes || 0) + ' likes' +
      (item.provenance ? ' · provenance ' + item.provenance.hash : '');
    const player = $('songPlayer');
    const link = $('songPageLink');
    if (cloud && item.audioSha256) {
      player.src = S.endpoint() + '/api/v1/blobs/' + item.audioSha256;
      link.href = S.endpoint() + '/song/' + item.id;
      link.hidden = false;
      let counted = false;
      player.onplay = () => {
        if (!counted) { counted = true; S.cloudPlay(item.id).catch(() => {}); }
      };
    } else {
      player.removeAttribute('src');
      link.hidden = true;
      $('songMeta').textContent += ' · local song: play it from the studio transport';
    }
    $('btnSongArtist').style.display = item.handle && cloud ? '' : 'none';
    const comments = $('songComments');
    comments.innerHTML = '';
    for (const c of item.comments || []) {
      const p = document.createElement('p'); p.className = 'comment';
      p.textContent = c.author + ': ' + (c.body || c.text);
      comments.appendChild(p);
    }
    drawSongCanvas(item);
    $('songView').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function drawSongCanvas(item) {
    if (songVizStop) cancelAnimationFrame(songVizStop);
    const canvas = $('songCanvas');
    const x = canvas.getContext('2d');
    const player = $('songPlayer');
    const seed = item.visualSeed || 7;
    const draw = (t) => {
      if ($('songView').hidden) return;
      const g = x.createLinearGradient(0, 0, 640, 260);
      g.addColorStop(0, '#0b2a4a'); g.addColorStop(1, '#4a140b');
      x.fillStyle = g; x.fillRect(0, 0, 640, 260);
      for (let i = 0; i < 64; i++) {
        const h = 24 + Math.abs(Math.sin(t / 600 + i + seed)) * 190 * (player.paused ? 0.3 : 1);
        x.fillStyle = i % 2 ? '#47c2ff' : '#ff7847';
        x.fillRect(i * 10, 260 - h, 6, h);
      }
      songVizStop = requestAnimationFrame(draw);
    };
    songVizStop = requestAnimationFrame(draw);
  }
  async function openProfile(handle) {
    try {
      const data = await S.cloudProfile(handle);
      currentProfile = data;
      $('songView').hidden = true;
      $('profileView').hidden = false;
      $('profileTitle').textContent = data.profile.displayName + ' (@' + data.profile.handle + ')';
      $('profileMeta').textContent = (data.profile.bio || '') +
        ' · ' + data.followers + ' followers · ' + data.following + ' following · ' +
        data.songs.length + ' songs';
      $('btnFollow').textContent = data.isFollowing ? 'Unfollow' : 'Follow';
      const box = $('profileSongs'); box.innerHTML = '';
      for (const song of data.songs) {
        const row = document.createElement('div'); row.className = 'row wrap';
        const label = document.createElement('span');
        label.textContent = song.title + ' · ' + song.plays + ' plays · ♥ ' + song.likes;
        const open = document.createElement('button');
        open.className = 'btn small primary'; open.textContent = 'Listen';
        open.onclick = () => openSong(song, true);
        row.append(label, open);
        box.appendChild(row);
      }
    } catch (e) { toast(e.message); }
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
  async function makeProvenance() {
    const feed = getFeed();
    const previous = feed.length ? feed[0].hash : 'genesis';
    const packet = C.provenancePacket(project, previous);
    packet.sha256 = await sha256Hex(C.canonical(C.serializeProject(project)) + packet.hash);
    return packet;
  }
  async function publish() {
    const packet = await makeProvenance();
    $('provenanceOut').textContent = JSON.stringify(packet, null, 2);
    const item = {
      title: project.title, author: profile.name, publishedAt: packet.publishedAt,
      hash: packet.hash, sha256: packet.sha256, bpm: project.bpm,
      key: C.NOTE_NAMES[project.key], mode: project.mode, likes: 0, comments: [],
    };
    if (S.isCloud() && S.token()) {
      try {
        toast('Rendering mix and publishing to your server…');
        const buffer = await renderMixdown();
        const wav = bufferToWavBlob(buffer);
        const published = await S.cloudPublishSong(
          C.serializeProject(project), wav, splits, packet, { duration: buffer.duration });
        item.id = published.id;
        item.songUrl = S.endpoint() + published.songUrl;
        toast('Published. Public song page: ' + item.songUrl);
        renderFeed();
        openSong(published.song, true);
        return packet;
      } catch (e) { toast('Server publish failed, saved locally: ' + e.message); }
    }
    const feed = getFeed();
    feed.unshift(item);
    setFeed(feed);
    renderFeed();
    toast('Published with provenance ' + packet.hash);
    return packet;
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
        pushHistory();
        project = C.normalizeProject(p);
        selectedTrackId = project.tracks[0].id;
        await hydrateClips();
        rebuildGraph(); renderAll();
        $('drawer').hidden = true;
        toast('Opened ' + p.title);
      };
      const del = document.createElement('button'); del.className = 'btn small ghost'; del.textContent = 'Delete';
      del.onclick = async () => { await idbDelete('projects', p.id); renderProjectList(); };
      div.append(info, open, del);
      box.appendChild(div);
    }
  }

  // ---------- Cloud ----------
  function renderCloudMode() {
    const cfg = S.config();
    $('cloudEndpoint').value = cfg.endpoint || '';
    $('cloudMode').textContent = S.isCloud()
      ? 'Connected to ' + S.endpoint() + (S.token() ? ' as ' + (cfg.handle ? '@' + cfg.handle : cfg.name || 'signed in') + '.' : '. Sign in to sync, publish publicly, and join rooms.')
      : 'Local mode: projects, feed, and profile live on this device. Connect your Ignition server for accounts, sync, public feed, live rooms, and distribution intake. The server ships in this repository and runs anywhere you control.';
    $('acctStatus').textContent = S.token() ? 'Signed in as ' + (cfg.handle ? '@' + cfg.handle : cfg.name) : 'Not signed in.';
  }
  function bindCloud() {
    $('btnCloudSave').onclick = () => {
      const cfg = S.config();
      cfg.endpoint = $('cloudEndpoint').value.trim().replace(/\/$/, '');
      S.saveConfig(cfg);
      renderCloudMode(); renderFeed();
      toast(cfg.endpoint ? 'Server connected: ' + cfg.endpoint : 'Local mode.');
    };
    $('btnCloudHealth').onclick = async () => {
      try {
        const cfg = S.config();
        cfg.endpoint = $('cloudEndpoint').value.trim().replace(/\/$/, '');
        S.saveConfig(cfg);
        const health = await S.cloud().health();
        $('cloudStatus').textContent = 'Server healthy: ' + health.service + ' at ' + health.time;
        renderCloudMode();
      } catch (e) { $('cloudStatus').textContent = 'Server check failed: ' + e.message; }
    };
    $('btnRegister').onclick = async () => {
      try {
        await S.register($('acctEmail').value.trim(), $('acctPassword').value, $('acctName').value.trim());
        renderCloudMode(); renderFeed();
        toast('Account created. Welcome to Ignition.');
      } catch (e) { $('acctStatus').textContent = e.message; }
    };
    $('btnLogin').onclick = async () => {
      try {
        await S.login($('acctEmail').value.trim(), $('acctPassword').value);
        renderCloudMode(); renderFeed();
        toast('Signed in.');
      } catch (e) { $('acctStatus').textContent = e.message; }
    };
    $('btnLogout').onclick = () => { S.logout(); renderCloudMode(); renderFeed(); };
    $('btnCloudSaveProject').onclick = async () => {
      try {
        syncActivePattern();
        await S.cloudSaveProject(C.serializeProject(project));
        toast('Saved to cloud: ' + project.title);
      } catch (e) { toast(e.message); }
    };
    $('btnCloudList').onclick = async () => {
      try {
        const { projects } = await S.cloudListProjects();
        const box = $('cloudProjectList'); box.innerHTML = '';
        if (!projects.length) box.innerHTML = '<p class="status">No cloud projects yet.</p>';
        for (const p of projects) {
          const row = document.createElement('div'); row.className = 'row wrap';
          const label = document.createElement('span'); label.textContent = p.title;
          const open = document.createElement('button'); open.className = 'btn small primary'; open.textContent = 'Open';
          open.onclick = async () => {
            const rec = await S.cloudLoadProject(p.id);
            pushHistory();
            project = C.normalizeProject(rec.project);
            selectedTrackId = project.tracks[0].id;
            await hydrateClips();
            rebuildGraph(); renderAll();
            toast('Opened cloud project ' + project.title);
          };
          row.append(label, open);
          box.appendChild(row);
        }
      } catch (e) { toast(e.message); }
    };
    $('btnJoinRoom').onclick = () => {
      try {
        if (room) room.close();
        room = S.joinRoom($('roomId').value.trim() || 'frozen-room',
          (op) => applyRemoteOp(op),
          (presence) => { $('roomStatus').textContent = presence.peers + ' in the room. Edits sync live.'; });
        $('roomStatus').textContent = 'Joined room. Edits sync live.';
        broadcastOp({ type: 'project', project: snapshot() });
      } catch (e) { $('roomStatus').textContent = e.message; }
    };
    $('btnLeaveRoom').onclick = () => {
      if (room) room.close();
      room = null;
      $('roomStatus').textContent = 'Left the room.';
    };
    $('btnPeerHost').onclick = async () => {
      peer = S.peerHost((op) => applyRemoteOp(op), () => {
        $('peerStatus').textContent = 'Peer connected. Edits sync live.';
        broadcastOp({ type: 'project', project: snapshot() });
      });
      $('peerCode').value = await peer.offer();
      $('peerStatus').textContent = 'Send this code to your collaborator. Paste their answer code back and accept it.';
    };
    $('btnPeerJoin').onclick = async () => {
      const code = $('peerCode').value.trim();
      if (!code) return toast('Paste the host code first.');
      peer = S.peerJoin((op) => applyRemoteOp(op), () => {
        $('peerStatus').textContent = 'Peer connected. Edits sync live.';
      });
      $('peerCode').value = await peer.answer(code);
      $('peerStatus').textContent = 'Send this answer code back to the host.';
    };
    $('btnPeerAccept').onclick = async () => {
      if (!peer || !peer.acceptAnswer) return toast('Host a peer link first.');
      await peer.acceptAnswer($('peerCode').value.trim());
      $('peerStatus').textContent = 'Answer accepted. Connecting…';
    };
    async function buildDistributionPackage() {
      const packet = await makeProvenance();
      const pkg = C.distributionPackage(project, splits, packet);
      toast('Rendering mixdown for the delivery package…');
      const buffer = await renderMixdown();
      const wav = bufferToWavBlob(buffer);
      const bytes = new Uint8Array(await wav.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 32768) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
      }
      pkg.audioWavBase64 = btoa(binary);
      pkg.audioSha256 = await sha256Hex(binary);
      return pkg;
    }
    $('btnDistPackage').onclick = async () => {
      const pkg = await buildDistributionPackage();
      download(new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' }),
        slug(project.title) + '-distribution-package.json');
      $('distStatus').textContent = 'Delivery package downloaded: audio, metadata, splits, provenance. Store delivery uses distributor credentials you hold.';
    };
    $('btnDistIntake').onclick = async () => {
      try {
        const pkg = await buildDistributionPackage();
        const result = await S.distributionIntake(pkg);
        $('distStatus').textContent = 'Intake ' + result.id + ': ' + result.note;
      } catch (e) { $('distStatus').textContent = e.message; }
    };
  }

  // ---------- Events ----------
  function bind() {
    const keySel = $('keySel');
    C.NOTE_NAMES.forEach((n, i) => {
      const o = document.createElement('option'); o.value = i; o.textContent = n; keySel.appendChild(o);
    });
    $('btnPlay').onclick = playTransport;
    $('btnStop').onclick = stopTransport;
    $('btnUndo').onclick = () => {
      const prev = C.historyUndo(history, snapshot());
      if (!prev) return;
      project = C.normalizeProject(prev);
      if (!project.tracks.find((t) => t.id === selectedTrackId)) selectedTrackId = project.tracks[0].id;
      hydrateClips(); rebuildGraph(); renderAll();
      broadcastOp({ type: 'project', project: snapshot() });
    };
    $('btnRedo').onclick = () => {
      const next = C.historyRedo(history, snapshot());
      if (!next) return;
      project = C.normalizeProject(next);
      if (!project.tracks.find((t) => t.id === selectedTrackId)) selectedTrackId = project.tracks[0].id;
      hydrateClips(); rebuildGraph(); renderAll();
      broadcastOp({ type: 'project', project: snapshot() });
    };
    $('bpm').onchange = () => mutate(() => { project.bpm = C.clamp(parseInt($('bpm').value, 10) || 140, 40, 240); });
    $('keySel').onchange = () => mutate(() => { project.key = parseInt(keySel.value, 10); });
    $('modeSel').onchange = () => mutate(() => { project.mode = $('modeSel').value; });
    $('patternBars').onchange = () => mutate(() => {
      C.resizePatternData(project, parseInt($('patternBars').value, 10));
    });
    $('playMode').onchange = () => mutate(() => { project.playMode = $('playMode').value; });
    $('projectTitle').oninput = () => { project.title = $('projectTitle').value; };
    $('projectTitle').onchange = () => broadcastOp({ type: 'project', project: snapshot() });
    $('masterGain').oninput = () => { if (masterGain) masterGain.gain.value = parseFloat($('masterGain').value); };
    $('ambienceRange').value = ambience.intensity;
    $('ambienceRange').oninput = () => ambience.setIntensity(parseFloat($('ambienceRange').value));
    if (ambience.reducedMotion) {
      ambience.setEnabled(false);
      $('ambienceRange').title = 'Reduced motion is on in your system; ambience stays still.';
    }

    $$('#editorTabs button').forEach((b) => {
      b.onclick = () => {
        $$('#editorTabs button').forEach((x) => x.classList.toggle('active', x === b));
        $$('.tab-page').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + b.dataset.tab));
        if (b.dataset.tab === 'feed') renderFeed();
        if (b.dataset.tab === 'automation') renderAutomation();
        if (b.dataset.tab === 'cloud') renderCloudMode();
      };
    });
    $$('[data-add]').forEach((b) => {
      b.onclick = () => {
        const type = b.dataset.add;
        const names = { drums: 'Drums', bass: 'Bass', keys: 'Keys', marxophone: 'Marxophone', audio: 'Audio', tts: 'Aries TTS' };
        mutate(() => {
          const t = C.makeTrack(type, names[type] + ' ' + (project.tracks.length + 1));
          if (type === 'drums') {
            for (const v of C.DRUM_VOICES) t.pattern[v] = C.emptySteps(project.patternBars || 4);
          }
          project.tracks.push(t);
          selectedTrackId = t.id;
        });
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
    $('btnPunch').onclick = async () => {
      try { await punchRecord(); }
      catch (e) { toast('Punch record failed: ' + e.message); }
    };
    $('btnLatency').onclick = () => { ensureAudio(); updateLatencyReadout(); toast('Latency measured.'); };
    $('latencyMs').onchange = () => mutate(() => { project.latencyMs = parseFloat($('latencyMs').value) || 0; });

    $('btnClearPattern').onclick = () => mutate(() => {
      const track = project.tracks.find((t) => t.type === 'drums');
      if (track) for (const v of C.DRUM_VOICES) track.pattern[v] = C.emptySteps(project.patternBars || 4);
    });
    $('btnHumanize').onclick = () => mutate(() => {
      const track = project.tracks.find((t) => t.type === 'drums');
      if (!track) return;
      for (const v of C.DRUM_VOICES) {
        track.pattern[v] = track.pattern[v].map((vel) => vel ? C.clamp(vel * (0.82 + Math.random() * 0.3), 0.2, 1) : 0);
      }
    });
    $('btnNewPattern').onclick = () => mutate(() => {
      syncActivePattern();
      const pat = C.snapshotPattern(project, 'Pattern ' + String.fromCharCode(65 + project.patterns.length));
      for (const v of C.DRUM_VOICES) pat.drums[v] = C.emptySteps(pat.bars);
      pat.notesByType = {};
      project.patterns.push(pat);
      C.applyPattern(project, pat);
    });
    $('btnDuplicatePattern').onclick = () => mutate(() => {
      syncActivePattern();
      const active = project.patterns.find((p) => p.id === project.activePatternId);
      const copy = JSON.parse(JSON.stringify(active));
      copy.id = C.uid('pat'); copy.name = active.name + ' copy';
      project.patterns.push(copy);
      C.applyPattern(project, copy);
    });
    $('btnPlace').onclick = () => mutate(() => {
      const startBar = Math.max(0, (parseInt($('placeStart').value, 10) || 1) - 1);
      const bars = Math.max(1, parseInt($('placeBars').value, 10) || 4);
      project.arrangementBars = Math.max(project.arrangementBars || 8, startBar + bars);
      project.playlist = (project.playlist || []).filter((pl) =>
        pl.startBar + pl.bars <= startBar || pl.startBar >= startBar + bars);
      project.playlist.push({ id: C.uid('place'), patternId: $('placePattern').value, startBar, bars });
    });
    $('btnNewScene').onclick = () => mutate(() => {
      project.scenes.push({
        id: C.uid('scene'),
        name: 'Scene ' + String.fromCharCode(65 + project.scenes.length),
        patternId: project.activePatternId,
      });
    });

    $('btnAddBus').onclick = () => mutate(() => {
      project.buses.push({
        id: C.uid('bus'), name: 'Bus ' + (project.buses.length + 1),
        volume: 0.9, pan: 0, mute: false, fx: C.defaultFx(), plugins: [],
      });
    });
    $('rackTarget').onchange = renderPlugins;
    $('btnAddPlugin').onclick = () => {
      const target = rackTargets().find((t) => t.id === $('rackTarget').value);
      if (!target) return;
      mutate(() => target.obj.plugins.push(C.makePlugin($('pluginType').value)));
    };
    $('btnSaveRackPreset').onclick = () => {
      const target = rackTargets().find((t) => t.id === $('rackTarget').value);
      if (!target) return;
      const presets = JSON.parse(localStorage.getItem('fif-rack-presets') || '{}');
      const name = target.label + ' rack ' + new Date().toLocaleTimeString();
      presets[name] = JSON.parse(JSON.stringify(target.obj.plugins));
      localStorage.setItem('fif-rack-presets', JSON.stringify(presets));
      renderPlugins();
      toast('Rack preset saved: ' + name);
    };
    $('btnLoadRackPreset').onclick = () => {
      const target = rackTargets().find((t) => t.id === $('rackTarget').value);
      const presets = JSON.parse(localStorage.getItem('fif-rack-presets') || '{}');
      const preset = presets[$('rackPreset').value];
      if (!target || !preset) return toast('Save a rack preset first.');
      mutate(() => {
        target.obj.plugins = JSON.parse(JSON.stringify(preset))
          .map((p) => Object.assign(p, { id: C.uid('plug') }));
      });
    };

    $('btnPrompt').onclick = () => {
      const prompt = $('promptInput').value || 'rage trap';
      const genre = C.genreFromPrompt(prompt);
      mutate(() => {
        let drums = project.tracks.find((t) => t.type === 'drums');
        let bass = project.tracks.find((t) => t.type === 'bass');
        let keys = project.tracks.find((t) => t.type === 'keys');
        if (!drums) { drums = C.makeTrack('drums', '808 Drums'); project.tracks.unshift(drums); }
        if (!bass) { bass = C.makeTrack('bass', '808 Bass'); project.tracks.push(bass); }
        if (!keys) { keys = C.makeTrack('keys', 'Keys'); project.tracks.push(keys); }
        project.bars = project.patternBars || 4;
        C.applyGenrePattern(project, drums, bass, keys, genre, Math.floor(Math.random() * 9999));
      });
      toast('Starter generated: ' + genre + ' at ' + project.bpm + ' BPM in ' + C.NOTE_NAMES[project.key] + ' ' + project.mode);
    };
    $('btnChords').onclick = () => {
      mutate(() => {
        const bass = project.tracks.find((t) => t.type === 'bass');
        const keys = project.tracks.find((t) => t.type === 'keys');
        const prog = C.progression(project.key, project.mode, Math.floor(Math.random() * 9999));
        if (bass) bass.notes = prog.flatMap((chord, bar) => [
          { step: bar * 16, midi: chord.root - 12, len: 6, vel: 1 },
          { step: bar * 16 + 10, midi: chord.root - 12, len: 3, vel: 0.9 },
        ]).filter((n) => n.step < patternSteps());
        if (keys) keys.notes = prog.flatMap((chord, bar) =>
          chord.notes.map((n) => ({ step: bar * 16, midi: n + 12, len: 14, vel: 0.55 })))
          .filter((n) => n.step < patternSteps());
      });
      toast('Progression written.');
    };

    $('btnBeatboxRec').onclick = async () => {
      try {
        $('beatboxStatus').textContent = 'Recording ' + (project.patternBars || 4) + ' bars at ' + project.bpm + ' BPM…';
        const seconds = patternSteps() * C.stepDuration(project.bpm);
        const buffer = await captureAudio(seconds);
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
      const pattern = C.beatboxToPattern(mono, buffer.sampleRate, project.bpm, project.patternBars || 4);
      mutate(() => {
        let drums = project.tracks.find((t) => t.type === 'drums');
        if (!drums) { drums = C.makeTrack('drums', 'Beatbox Drums'); project.tracks.unshift(drums); }
        drums.pattern = pattern;
      });
      const hits = Object.values(pattern).flat().filter((v) => v > 0).length;
      $('beatboxStatus').textContent = hits + ' onsets quantized into the drum pattern.';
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
      pushHistory();
      await addClipToTrack(track, buffer, file.name, 0, 1);
      updateUndoButtons();
      broadcastOp({ type: 'project', project: snapshot() });
      toast('Audio placed on ' + track.name);
    };
    $('midiFile').onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try {
        const notes = parseMidiNotes(await file.arrayBuffer());
        mutate(() => {
          const bass = project.tracks.find((t) => t.type === 'bass');
          const keys = project.tracks.find((t) => t.type === 'keys');
          if (bass) bass.notes = notes.filter((n) => n.midi < 55 && n.channel !== 9);
          if (keys) keys.notes = notes.filter((n) => n.midi >= 55 && n.channel !== 9);
        });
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
          text, C.emotionSpeed($('ttsEmotion').value, parseFloat($('ttsSpeed').value)),
          (msg) => { $('ttsStatus').textContent = msg; }
        );
        const samples = result.samples;
        const trim = C.trimSilence(samples, 0.008);
        const trimmed = samples.slice(trim.start, trim.end);
        const buffer = audioCtx.createBuffer(1, trimmed.length, result.sampleRate);
        buffer.copyToChannel(trimmed, 0);
        const fitBars = parseInt($('ttsBars').value, 10);
        const rate = fitBars > 0 ? C.clamp(C.fitRate(buffer.duration, fitBars, project.bpm), 0.5, 2) : 1;
        const warped = fitBars > 0 ? E.warpBuffer(audioCtx, buffer, rate) : buffer;
        const startStep = (C.clamp(parseInt($('ttsStartBar').value, 10) || 1, 1, project.patternBars || 4) - 1) * 16;
        pushHistory();
        const clean = C.makeTrack('tts', 'Aries TTS · Clean');
        clean.fx = Object.assign(C.defaultFx(), C.VOCAL_PRESETS.Clean, { preset: 'Clean' });
        clean.busId = 'bus-vocal';
        const processed = C.makeTrack('tts', 'Aries TTS · Processed');
        processed.fx = Object.assign(C.defaultFx(), C.VOCAL_PRESETS['Vocal Nine'], { preset: 'Vocal Nine' });
        processed.volume = 0.55;
        processed.busId = 'bus-vocal';
        processed.sends = { reverb: 0.3, delay: 0.12 };
        project.tracks.push(clean, processed);
        selectedTrackId = processed.id;
        await addClipToTrack(clean, warped, 'TTS clean', startStep, 1);
        await addClipToTrack(processed, warped, 'TTS processed', startStep, 1);
        rebuildGraph(); renderAll(); updateUndoButtons();
        broadcastOp({ type: 'project', project: snapshot() });
        $('ttsStatus').textContent = 'Rendered ' + buffer.duration.toFixed(2) + 's in Aries voice, ' +
          'quantized to bar ' + (startStep / 16 + 1) + ' with pitch-preserved time-stretch inside the quantize. ' +
          'Clean and processed layers are separate tracks on the Vocal Bus.';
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


    // Feed search, song view, profile, server royalty ledger.
    $('btnFeedSearch').onclick = () => {
      feedQuery = $('feedSearch').value.trim();
      feedArtist = $('feedArtist').value.trim();
      renderFeed();
    };
    $('btnFeedClear').onclick = () => {
      feedQuery = ''; feedArtist = '';
      $('feedSearch').value = ''; $('feedArtist').value = '';
      renderFeed();
    };
    $('btnSongClose').onclick = () => { $('songView').hidden = true; $('songPlayer').pause(); };
    $('btnSongArtist').onclick = () => { if (currentSong && currentSong.handle) openProfile(currentSong.handle); };
    $('btnProfileClose').onclick = () => { $('profileView').hidden = true; };
    $('btnFollow').onclick = async () => {
      if (!currentProfile) return;
      if (!S.token()) return toast('Sign in to follow. Guests listen free.');
      try {
        await S.cloudFollow(currentProfile.profile.handle, !currentProfile.isFollowing);
        openProfile(currentProfile.profile.handle);
      } catch (e) { toast(e.message); }
    };
    async function renderLedger() {
      const out = $('ledgerOut');
      if (!S.isCloud() || !S.token()) {
        out.textContent = 'Connect your server and sign in to read the royalty ledger. Local split math above still works.';
        return;
      }
      try {
        const data = await S.cloudRoyalties();
        out.innerHTML =
          '<div>Balance <b>' + C.formatCents(data.balanceCents) + '</b> · service share 15% · recoupment $0 · debt $0</div>' +
          '<div>' + data.releases.length + ' releases · ' + data.earnings.length +
          ' earnings reports · ' + data.withdrawals.length + ' ledger withdrawals</div>' +
          data.earnings.slice(-5).map((e) =>
            '<div>' + e.source + ': gross ' + C.formatCents(e.gross_cents) +
            ' → artist ' + C.formatCents(e.artist_cents) + '</div>').join('');
      } catch (e) { out.textContent = e.message; }
    }
    $('btnRoyaltyLedger').onclick = renderLedger;
    $('btnReportEarn').onclick = async () => {
      if (!S.token()) return toast('Sign in to report earnings.');
      try {
        const grossCents = Math.round((parseFloat($('earnGross').value) || 0) * 100);
        const data = await S.cloudReportEarnings({ grossCents, source: 'manual report' });
        toast('Earnings recorded: artist share ' + C.formatCents(data.split.artistCents) + ' after 15% service share.');
        renderLedger();
      } catch (e) { toast(e.message); }
    };
    $('btnWithdraw').onclick = async () => {
      if (!S.token()) return toast('Sign in to record a withdrawal.');
      try {
        const amountCents = Math.round((parseFloat($('withdrawAmt').value) || 0) * 100);
        const data = await S.cloudWithdraw(amountCents);
        toast('Ledger withdrawal recorded. Balance ' + C.formatCents(data.balanceCents) + '. No money was sent by this app.');
        renderLedger();
      } catch (e) { toast(e.message); }
    };
    // Tuning + TTS emotion selectors.
    const tuningSel = $('tuningSel');
    for (const [value, label] of Object.entries(C.TUNINGS)) {
      const opt = document.createElement('option');
      opt.value = value; opt.textContent = label;
      tuningSel.appendChild(opt);
    }
    tuningSel.onchange = () => {
      const track = selectedTrack();
      if (track && track.notes) {
        mutate(() => { track.tuning = tuningSel.value; });
        toast(track.name + ' tuning: ' + C.TUNINGS[tuningSel.value]);
      }
    };
    const emotionSel = $('ttsEmotion');
    for (const [value, def] of Object.entries(C.TTS_EMOTIONS)) {
      const opt = document.createElement('option');
      opt.value = value; opt.textContent = def.label;
      emotionSel.appendChild(opt);
    }
    $('royaltyGross').oninput = renderRoyalty;
    $('btnAddSplit').onclick = () => { splits.push({ name: 'Collaborator', pct: 0 }); renderSplits(); };

    function shareLink() {
      syncActivePattern();
      const url = location.origin + location.pathname + '#p=' + C.shareEncode(project);
      if (navigator.clipboard) navigator.clipboard.writeText(url);
      toast('Share link copied. It carries the project; recorded audio stays in exports and cloud storage.');
      return url;
    }
    $('btnShare').onclick = shareLink;
    $('btnShare2').onclick = shareLink;

    $('btnProjects').onclick = () => { $('drawer').hidden = false; renderProjectList(); };
    $('btnProfile').onclick = () => { $('drawer').hidden = false; renderProjectList(); };
    $('btnCloseDrawer').onclick = () => { $('drawer').hidden = true; };
    $('btnSaveProject').onclick = async () => {
      syncActivePattern();
      project.updatedAt = new Date().toISOString();
      await idbPut('projects', C.serializeProject(project));
      renderProjectList();
      toast('Saved ' + project.title);
    };
    $('btnNewProject').onclick = () => {
      stopTransport();
      pushHistory();
      project = C.normalizeProject(C.starterProject());
      selectedTrackId = project.tracks[0].id;
      rebuildGraph(); renderAll(); updateUndoButtons();
      $('drawer').hidden = true;
      toast('New session ready.');
    };
    $('btnExportProject').onclick = () => {
      syncActivePattern();
      download(new Blob([JSON.stringify(C.serializeProject(project), null, 2)], { type: 'application/json' }),
        slug(project.title) + '.json');
    };
    $('projectFile').onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      pushHistory();
      project = C.normalizeProject(JSON.parse(await file.text()));
      selectedTrackId = project.tracks[0].id;
      await hydrateClips();
      rebuildGraph(); renderAll(); updateUndoButtons();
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
      const tag = document.activeElement && document.activeElement.tagName;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) $('btnRedo').click(); else $('btnUndo').click();
        return;
      }
      if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test(tag)) {
        e.preventDefault();
        playTransport();
      }
      if (e.key === 'Escape') $('drawer').hidden = true;
    });
  }

  // ---------- Init ----------
  bind();
  bindAutomation();
  bindCloud();
  if (location.hash.startsWith('#p=')) {
    try {
      project = C.normalizeProject(C.shareDecode(location.hash.slice(3)));
      selectedTrackId = project.tracks[0].id;
      toast('Shared project loaded: ' + project.title);
    } catch (e) { /* keep starter */ }
  }
  renderAll();
  renderFeed();
  renderSplits();
  renderCloudMode();
  highlightStep(0);
})();
