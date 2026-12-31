// Frozen In Flames: Ignition — studio controller, typed.
// Svelte owns the shell; React islands own mixer and effects;
// this controller owns the project, transport, and audio graph,
// publishing snapshots through the shared store.
// By Aries Drake Hilton (Frozen In Flames), Lucid Triangulation Records.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
import { FIFCore } from './core';
import { FIFEngine } from './engine';
import { FIFSocial } from './social';
import { FIFVisuals } from './visuals';
import { FIFUI } from './ui';
import { AriesTTS } from './tts';
import { mixerChannel, fxChannel, registerActions } from './store';

// Frozen In Flames: Ignition — studio application
// By Aries Drake Hilton (Frozen In Flames), Lucid Triangulation Records.
export function initStudio(): void {
const C: Any = FIFCore;
const E: Any = FIFEngine;
const S: Any = FIFSocial;
const visuals = FIFVisuals.createEngine(document.getElementById('bgCanvas'), document.getElementById('burstCanvas'));
let pxPerBar = 180;
const trackPulse = new Map(); // trackId -> 0..1 decaying level for clip pulse
function burstAt(el: any, midi: any, vel: any) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  visuals.hit((r.left + r.width / 2) / innerWidth, (r.top + r.height / 2) / innerHeight, midi, vel);
}
function pulseTrack(trackId: any, vel: any) {
  trackPulse.set(trackId, Math.max(trackPulse.get(trackId) || 0, Math.min(1, vel || 0.8)));
}
const $ = (id: string): Any => document.getElementById(id);
const $$ = (sel: string): Any[] => Array.from(document.querySelectorAll(sel));

let project: Any = C.normalizeProject(C.starterProject());
let selectedTrackId = project.tracks[0].id;
let audioCtx: Any = null, masterGain: Any, masterComp: Any, analyser: Any, masterDest: Any, graph: Any = null, reverbIR: Any = null;
let workletNode: Any = null, workletPeak = 0;
let clipBuffers = new Map();
let playing = false, currentStep = 0, nextStepTime = 0, schedulerTimer: Any = null;
let scheduledSources: Any[] = [];
let mediaRecorder: Any = null, recordChunks: Any[] = [], recording = false;
let profile = JSON.parse(localStorage.getItem('fif-profile') || '{"name":"Aries Hilton","color":"#47c2ff"}');
let history = C.createHistory(80);
let room: Any = null, peer: Any = null, applyingRemote = false;

function toast(msg: any) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 3600);
}
function selectedTrack() { return project.tracks.find((t: any) => t.id === selectedTrackId) || project.tracks[0]; }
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
function mutate(fn: any, op?: any) {
  pushHistory();
  fn();
  project.updatedAt = new Date().toISOString();
  syncActivePattern();
  rebuildGraph();
  renderAll();
  broadcastOp(op || { type: 'project', project: snapshot() });
}
function broadcastOp(op: any) {
  if (applyingRemote) return;
  const payload = Object.assign({ from: profile.name, at: Date.now() }, op);
  if (room) room.send(payload).catch(() => {});
  if (peer) peer.send(payload);
}
function applyRemoteOp(op: any) {
  if (!op || op.from === profile.name) return;
  applyingRemote = true;
  try {
    if (op.type === 'project' && op.project) {
      const keepTitle = project.title;
      project = C.normalizeProject(op.project);
      if (!project.tracks.find((t: any) => t.id === selectedTrackId)) selectedTrackId = project.tracks[0].id;
      hydrateClips();
      rebuildGraph(); renderAll();
      toast('Live edit from ' + op.from + (keepTitle !== project.title ? ': ' + project.title : ''));
    }
  } finally { applyingRemote = false; }
}
function syncActivePattern() {
  const active = (project.patterns || []).find((p: any) => p.id === project.activePatternId);
  if (!active) return;
  const snap = C.snapshotPattern(project, active.name);
  active.drums = snap.drums; active.notesByType = snap.notesByType; active.bars = snap.bars;
}

// ---------- Audio graph ----------
function ensureAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return audioCtx; }
  audioCtx = new (window.AudioContext || (window as Any).webkitAudioContext)();
  masterGain = audioCtx.createGain(); masterGain.gain.value = parseFloat($('masterGain').value);
  masterComp = audioCtx.createDynamicsCompressor();
  masterComp.threshold.value = -12; masterComp.ratio.value = String(4);
  analyser = audioCtx.createAnalyser(); analyser.fftSize = 2048;
  masterDest = audioCtx.createMediaStreamDestination();
  reverbIR = E.impulseResponse(audioCtx, 2.4, 2.6);
  masterGain.connect(masterComp); masterComp.connect(analyser);
  analyser.connect(audioCtx.destination); analyser.connect(masterDest);
  rebuildGraph();
  drawMeters();
  updateLatencyReadout();
  E.initWorklet(audioCtx, (m: any) => { workletPeak = m.peak; }).then((result: any) => {
    if (result.ok) {
      workletNode = result.node;
      // Meter tap on the audio thread; analyser remains the visual source.
      analyser.connect(workletNode);
      const silent = audioCtx.createGain(); silent.gain.value = String(0);
      workletNode.connect(silent); silent.connect(audioCtx.destination);
      $('workletStatus').textContent = 'Audio thread processor active: metering runs off the interface thread.';
    } else {
      $('workletStatus').textContent = 'Audio thread processor unavailable here (' + result.reason + '). Metering falls back to the analyser; playback is unaffected.';
    }
  });
  return audioCtx;
}
function helpers() {
  return { reverbIR, impulseResponse: (s: any, d: any) => E.impulseResponse(audioCtx, s, d), pitchNode: (ctx: any, params: any) => E.pitchNode(ctx, params) };
}
function rebuildGraph() {
  if (!audioCtx) return;
  graph = E.buildGraph(audioCtx, project, masterGain, helpers());
}
function trackInput(track: any) {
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
function scheduleStep(step: any, time: any) {
  const stepDur = C.stepDuration(project.bpm);
  if (step % 2 === 1 && project.swing) time += stepDur * project.swing;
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
          if (vel) {
            E.playDrum(audioCtx, nodes.input, v, time, vel);
            const delay = Math.max(0, (time - audioCtx.currentTime) * 1000);
            setTimeout(() => { pulseTrack(track.id, vel); visuals.hit(FIFVisuals.panX(0.3 + (localStep % 16) / 30, track.pan), 0.72, C.DRUM_MIDI[v] || 36, vel); }, delay);
          }
        }
      } else if (track.notes) {
        const notes = (pattern.notesByType && pattern.notesByType[track.type]) || track.notes;
        const active = notes.filter((n: any) => n.step === localStep);
        if (active.length) visuals.setChordDensity(active.length + 1);
        for (const n of active) {
          E.playNote(audioCtx, nodes.input, track, n, time, stepDur);
          const delay = Math.max(0, (time - audioCtx.currentTime) * 1000);
          setTimeout(() => { pulseTrack(track.id, n.vel || 0.8); visuals.hit(FIFVisuals.panX(0.38 + (localStep % 16) / 34, track.pan), 0.55 - (n.midi - 48) / 160, n.midi, n.vel || 0.8); }, delay);
        }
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

function scheduleClipSource(track: any, clip: any, fromStep: any, fromTime: any, segment: any) {
  const buf = clipBuffers.get(clip.blobKey);
  const nodes = graph.trackNodes.get(track.id);
  if (!buf || !nodes) return;
  const stepDur = C.stepDuration(project.bpm);
  const rate = clip.rate || 1;
  const startStep = segment ? segment.startStep : clip.startStep;
  const clipStart = fromTime + (startStep - fromStep) * stepDur;
  const src = audioCtx.createBufferSource();
  src.buffer = buf; src.playbackRate.value = String(rate);
  const fadeGain = audioCtx.createGain();
  src.connect(fadeGain); fadeGain.connect(nodes.input);
  const clipDur = buf.duration / rate;
  const t0 = Math.max(audioCtx.currentTime, fromTime + ((segment ? segment.startStep : clip.startStep) - fromStep) * stepDur);
  if (clip.fadeIn) { fadeGain.gain.setValueAtTime(0, t0); fadeGain.gain.linearRampToValueAtTime(1, t0 + clip.fadeIn); }
  if (clip.fadeOut) {
    fadeGain.gain.setValueAtTime(1, Math.max(t0, t0 + clipDur - clip.fadeOut));
    fadeGain.gain.linearRampToValueAtTime(0, t0 + clipDur);
  }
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
function scheduleClips(fromStep: any, fromTime: any) {
  for (const track of project.tracks) {
    if (!track.clips && !track.takes) continue;
    const comp = C.compSegments(track);
    if (comp.length) {
      for (const seg of comp) {
        const take = track.takes.find((t: any) => t.id === seg.takeId);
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
        if (project.playMode === 'session' && project.followAction && project.followAction !== 'repeat') {
          if (project.followAction === 'stop') { stopTransport(); return; }
          const scenes = project.scenes || [];
          const idx = scenes.findIndex((sc: any) => sc.patternId === project.activePatternId);
          const next = scenes[(idx + 1) % Math.max(1, scenes.length)];
          if (next) {
            const pat = (project.patterns || []).find((x: any) => x.id === next.patternId);
            if (pat) { syncActivePattern(); C.applyPattern(project, pat); renderAll(); }
          }
        }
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
  for (const s of scheduledSources) { try { s.stop(); } catch (e: any) {} }
  scheduledSources = [];
}
function stopTransport() { pauseTransport(); currentStep = 0; highlightStep(0); }
function highlightStep(step: any) {
  const bar = Math.floor(step / 16) + 1, beat = Math.floor((step % 16) / 4) + 1;
  $('position').textContent = 'Bar ' + bar + ' · Beat ' + beat;
  const frac = step / totalSteps();
  $('playhead').style.left = (frac * 100) + '%';
  $('playheadTrail').style.left = (frac * 100) + '%';
  visuals.setPlayhead(frac, playing);
  const local = step % patternSteps();
  $$('#stepGrid .step').forEach((el: any) => {
    el.classList.toggle('now', parseInt(el.dataset.step, 10) === local);
  });
}

// ---------- Rendering: tracks, lanes, rack, playlist, session ----------
function timelineBars() { return Math.max(1, Math.round(totalSteps() / 16)); }
function renderRuler() {
  const ruler = $('ruler'); ruler.innerHTML = '';
  const bars = timelineBars();
  ruler.style.width = (bars * pxPerBar) + 'px';
  for (let bar = 0; bar < bars; bar++) {
    const el = document.createElement('div');
    el.className = 'ruler-bar';
    el.style.left = (bar * pxPerBar) + 'px';
    el.style.width = pxPerBar + 'px';
    el.textContent = 'Bar ' + (bar + 1);
    ruler.appendChild(el);
  }
  $('zoomLabel').textContent = Math.round(pxPerBar / 180 * 100) + '%';
}
function drawWaveform(canvas: any, buffer: any, color: any) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(40, canvas.clientWidth || 160), h = Math.max(18, canvas.clientHeight || 30);
  canvas.width = w * dpr; canvas.height = h * dpr;
  const x = canvas.getContext('2d'); x.scale(dpr, dpr);
  const data = buffer.getChannelData(0);
  const per = Math.max(1, Math.floor(data.length / w));
  x.fillStyle = 'rgba(255,255,255,.88)';
  for (let i = 0; i < w; i++) {
    let peak = 0;
    for (let j = 0; j < per; j += Math.max(1, Math.floor(per / 24))) {
      peak = Math.max(peak, Math.abs(data[i * per + j] || 0));
    }
    const bh = Math.max(1.5, peak * (h - 3));
    x.fillRect(i, (h - bh) / 2, 1, bh);
  }
  x.fillStyle = color; x.globalAlpha = 0.25; x.fillRect(0, h / 2 - 0.5, w, 1);
}
function drawNoteClip(canvas: any, track: any) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(40, canvas.clientWidth || 160), h = Math.max(18, canvas.clientHeight || 30);
  canvas.width = w * dpr; canvas.height = h * dpr;
  const x = canvas.getContext('2d'); x.scale(dpr, dpr);
  const steps = totalSteps();
  if (track.type === 'drums' && track.pattern) {
    C.DRUM_VOICES.forEach((voice: any, vi: any) => {
      const y = 2 + vi * (h - 4) / C.DRUM_VOICES.length;
      (track.pattern[voice] || []).forEach((vel: any, step: any) => {
        if (!vel) return;
        x.fillStyle = FIFVisuals.pitchColor(C.DRUM_MIDI[voice] || 36).css;
        x.globalAlpha = 0.45 + vel * 0.55;
        x.fillRect(step / steps * w, y, Math.max(2, w / steps - 1), Math.max(2, (h - 6) / C.DRUM_VOICES.length));
      });
    });
    x.globalAlpha = 1;
    return;
  }
  const notes = track.notes || [];
  if (!notes.length) return;
  const midis = notes.map((n: any) => n.midi);
  const lo = Math.min(...midis) - 2, hi = Math.max(...midis) + 2;
  for (const n of notes) {
    const nx = n.step / steps * w;
    const nw = Math.max(3, (n.len || 4) / steps * w);
    const ny = h - 4 - (n.midi - lo) / Math.max(1, hi - lo) * (h - 8);
    x.fillStyle = FIFVisuals.pitchColor(n.midi).css;
    x.globalAlpha = 0.5 + (n.vel || 0.8) * 0.5;
    x.beginPath(); x.roundRect(nx, ny - 2, nw, 4, 2); x.fill();
  }
  x.globalAlpha = 1;
}
function renderTracks() {
  const list = $('trackList'); list.innerHTML = '';
  for (const t of project.tracks) {
    const div = document.createElement('div');
    div.className = 'track' + (t.id === selectedTrackId ? ' selected' : '');
    div.style.setProperty('--tcolor', t.color);
    div.dataset.trackId = String(t.id);
    div.innerHTML = '<span class="dot"></span>' +
      '<div class="tname"><b></b><span class="ttype">' + t.type + ' · ' + C.routeForTrack(project, t).busName + '</span>' +
      '<div class="track-meter"><i></i></div></div><div class="thead-btns"></div>';
    div.querySelector('b')!.textContent = t.name;
    const arm = document.createElement('button');
    arm.className = 'btn mini arm' + (t.armed ? ' on' : ''); arm.textContent = '●';
    arm.title = 'Arm for recording'; arm.setAttribute('aria-label', 'Arm ' + t.name);
    arm.onclick = (e: any) => { e.stopPropagation(); mutate(() => { t.armed = !t.armed; }); };
    const mute = document.createElement('button'); mute.className = 'btn mini' + (t.mute ? ' on' : ''); mute.textContent = 'M';
    mute.title = 'Mute'; mute.onclick = (e: any) => { e.stopPropagation(); mutate(() => { t.mute = !t.mute; }); };
    const solo = document.createElement('button'); solo.className = 'btn mini' + (t.solo ? ' on' : ''); solo.textContent = 'S';
    solo.title = 'Solo'; solo.onclick = (e: any) => { e.stopPropagation(); mutate(() => { t.solo = !t.solo; }); };
    const del = document.createElement('button'); del.className = 'btn mini ghost'; del.textContent = '✕';
    del.title = 'Delete track';
    del.onclick = (e: any) => {
      e.stopPropagation();
      if (project.tracks.length <= 1) return toast('Keep at least one track.');
      mutate(() => {
        project.tracks = project.tracks.filter((x: any) => x.id !== t.id);
        if (selectedTrackId === t.id) selectedTrackId = project.tracks[0].id;
      });
    };
    div.querySelector('.thead-btns')!.append(arm, mute, solo, del);
    div.onclick = () => { selectedTrackId = t.id; renderAll(); };
    list.appendChild(div);
  }
  renderRuler();
  renderLanes();
}

function renderLanes() {
  const lanes = $('clipLanes'); lanes.innerHTML = '';
  const bars = timelineBars();
  const width = bars * pxPerBar;
  $('laneContent').style.width = width + 'px';
  $('laneContent').style.setProperty('--barpx', pxPerBar + 'px');
  $('laneContent').style.setProperty('--beatpx', (pxPerBar / 4) + 'px');
  for (const t of project.tracks) {
    const lane = document.createElement('div');
    lane.className = 'lane' + (t.id === selectedTrackId ? ' selected' : '');
    lane.dataset.trackId = String(t.id);
    lane.style.setProperty('--tcolor', t.color);
    lane.onclick = () => { selectedTrackId = t.id; renderAll(); };
    const comp = C.compSegments(t);
    const addClip = (leftPct: any, widthPct: any, name: any, draw: any) => {
      const el = document.createElement('div'); el.className = 'clip';
      el.dataset.trackId = String(t.id);
      el.style.setProperty('--tcolor', t.color);
      el.style.left = leftPct + '%';
      el.style.width = Math.max(3, widthPct) + '%';
      el.innerHTML = '<span class="clip-name"></span>';
      el.querySelector('.clip-name')!.textContent = name;
      const canvas = document.createElement('canvas');
      el.appendChild(canvas);
      lane.appendChild(el);
      requestAnimationFrame(() => draw && draw(canvas));
      return el;
    };
    if (comp.length) {
      for (const seg of comp) {
        const take = (t.takes || []).find((x: any) => x.id === seg.takeId);
        const buf = take && clipBuffers.get(take.blobKey);
        addClip(seg.startStep / totalSteps() * 100, (seg.endStep - seg.startStep) / totalSteps() * 100,
          'Comp · ' + seg.name, buf ? (c: any) => drawWaveform(c, buf, t.color) : null);
      }
    } else if (t.clips && t.clips.length) {
      for (const clip of t.clips) {
        const durSteps = (clip.duration / (clip.rate || 1)) / C.stepDuration(project.bpm);
        const buf = clipBuffers.get(clip.blobKey);
        const el = addClip(clip.startStep / totalSteps() * 100, durSteps / totalSteps() * 100,
          clip.name, buf ? (c: any) => drawWaveform(c, buf, t.color) : null);
        el.title = clip.name + ' — click to remove';
        el.onclick = (e: any) => { e.stopPropagation(); mutate(() => { t.clips = t.clips.filter((c: any) => c.id !== clip.id); }); };
      }
    } else {
      const label = t.type === 'drums'
        ? 'Pattern · ' + (project.patternBars || 4) + ' bars'
        : t.notes ? t.name + ' · ' + t.notes.length + ' notes' : 'Empty — record or import';
      addClip(0, 100, label, (t.notes || t.type === 'drums') ? (c: any) => drawNoteClip(c, t) : null);
    }
    lanes.appendChild(lane);
  }
}

function renderSequencer() {
  const grid = $('stepGrid'); grid.innerHTML = '';
  grid.style.setProperty('--steps', patternSteps());
  const track = project.tracks.find((t: any) => t.type === 'drums');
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
        b.dataset.step = String(step);
        b.setAttribute('aria-label', voice + ' step ' + (step + 1));
        const paint = () => {
          if (track.pattern[voice][step]) return;
          track.pattern[voice][step] = voice === 'hat' ? 0.7 : 1;
          b.classList.add('on'); syncActivePattern();
          burstAt(b, C.DRUM_MIDI[voice] || 36, track.pattern[voice][step]);
        };
        b.onpointerdown = (e: any) => { if (e.buttons) { pushHistory(); (window as Any)._painting = true; } };
        b.onpointerenter = (e: any) => { if ((window as Any)._painting && e.buttons) paint(); };
        b.onclick = () => {
          if ((window as Any)._painted) { (window as Any)._painted = false; return; }
          pushHistory();
          track.pattern[voice][step] = track.pattern[voice][step] ? 0 : (voice === 'hat' ? 0.7 : 1);
          b.classList.toggle('on', !!track.pattern[voice][step]);
          syncActivePattern(); updateUndoButtons();
          broadcastOp({ type: 'project', project: snapshot() });
          if (track.pattern[voice][step]) { ensureAudio(); E.playDrum(audioCtx, trackInput(track), voice, audioCtx.currentTime, 0.9); burstAt(b, C.DRUM_MIDI[voice] || 36, track.pattern[voice][step]); pulseTrack(track.id, track.pattern[voice][step]); }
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
    const hits = Object.values(pat.drums || {}).flat().filter((v: any) => v > 0).length;
    div.innerHTML = '<b></b><span>' + pat.bars + ' bars · ' + hits + ' drum hits</span>';
    div.querySelector('b')!.textContent = pat.name;
    div.onclick = () => mutate(() => { syncActivePattern(); C.applyPattern(project, pat); });
    rack.appendChild(div);
  }
  const sel = $('placePattern'); sel.innerHTML = '';
  for (const pat of project.patterns || []) {
    const o = document.createElement('option'); o.value = String(pat.id); o.textContent = pat.name; sel.appendChild(o);
  }
}

function renderPlaylist() {
  const grid = $('playlistGrid'); grid.innerHTML = '';
  const bars = project.arrangementBars || 8;
  const row = document.createElement('div'); row.className = 'playlist-row';
  row.style.gridTemplateColumns = 'repeat(' + bars + ',minmax(70px,1fr))';
  for (let bar = 0; bar < bars; bar++) {
    const place = (project.playlist || []).find((pl: any) => bar >= pl.startBar && bar < pl.startBar + pl.bars);
    const pat = place && (project.patterns || []).find((p: any) => p.id === place.patternId);
    const cell = document.createElement('button');
    cell.className = 'place-cell' + (pat ? ' filled' : '');
    cell.textContent = pat ? pat.name : 'Bar ' + (bar + 1);
    cell.title = pat ? 'Click to clear this placement' : 'Empty bar';
    cell.onclick = () => {
      if (!place) return;
      mutate(() => { project.playlist = project.playlist.filter((pl: any) => pl.id !== place.id); });
    };
    row.appendChild(cell);
  }
  grid.appendChild(row);
  const scenes = $('sceneGrid'); scenes.innerHTML = '';
  for (const scene of project.scenes || []) {
    const div = document.createElement('div');
    div.className = 'rack-item' + (scene.patternId === project.activePatternId && project.playMode === 'session' ? ' active' : '');
    div.innerHTML = '<b></b><span>Launch scene</span>';
    div.querySelector('b')!.textContent = scene.name;
    div.onclick = () => mutate(() => {
      syncActivePattern();
      const pat = (project.patterns || []).find((p: any) => p.id === scene.patternId);
      if (pat) C.applyPattern(project, pat);
      project.playMode = 'session';
      $('playMode').value = 'session';
    });
    scenes.appendChild(div);
  }
}

let pendingSlide: Any = null;
function renderPiano() {
  const grid = $('pianoGrid'); grid.innerHTML = '';
  let track = selectedTrack();
  if (!track.notes) track = project.tracks.find((t: any) => t.notes);
  if (!track) { grid.innerHTML = '<p class="hint">Add a bass, keys, or marxophone track.</p>'; return; }
  if ($('tuningSel')) $('tuningSel').value = track.tuning || 'edo12';
  const scale = C.SCALES[project.mode] || C.SCALES.minor;
  const base = track.type === 'bass' ? 36 : 60;
  const rows = [];
  for (let oct = 1; oct >= 0; oct--) {
    for (let i = scale.length - 1; i >= 0; i--) rows.push(base + project.key + scale[i] + oct * 12);
  }
  const ghosts = new Set(C.ghostNotes(project, track).map((g: any) => g.step + ':' + g.midi));
  for (const midi of rows) {
    const row = document.createElement('div'); row.className = 'piano-row';
    row.style.gridTemplateColumns = '52px repeat(' + patternSteps() + ',minmax(15px,1fr))';
    const label = document.createElement('span'); label.className = 'nlabel'; label.textContent = C.noteName(midi);
    row.appendChild(label);
    for (let step = 0; step < patternSteps(); step++) {
      const cell = document.createElement('button');
      const note = track.notes.find((n: any) => n.step === step && n.midi === midi);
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
        const idx = track.notes.findIndex((n: any) => n.step === step && n.midi === midi);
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
        burstAt(cell, midi, vel); pulseTrack(track.id, vel);
        renderPiano(); renderLanes();
      };
      row.appendChild(cell);
    }
    grid.appendChild(row);
  }
}

// ---------- Automation editor ----------
const AUTO_RANGES: Record<string, [number, number]> = { volume: [0, 1.2], pan: [-1, 1], saturation: [0, 1], reverb: [0, 1] };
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
  canvas.onclick = (e: any) => {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    const step = Math.round(x * patternSteps());
    const param = $('autoParam').value;
    const [lo, hi] = AUTO_RANGES[param];
    const value = Math.round((lo + (1 - y) * (hi - lo)) * 100) / 100;
    const track = selectedTrack();
    const existing = (track.automation[param] || []).findIndex((p: any) => Math.abs(p.step - step) <= 1);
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
  (track.takes || []).forEach((take: any, ti: any) => {
    const div = document.createElement('div'); div.className = 'take-item';
    const regions = (take.regions || []).map((r: any) =>
      'bars ' + (r.startStep / 16 + 1) + '–' + (r.endStep / 16)).join(', ') || 'no comp region';
    div.innerHTML = '<b></b><div class="status">Starts bar ' + (take.startStep / 16 + 1) +
      ' · ' + take.duration.toFixed(2) + 's · comp: ' + regions + '</div>';
    div.querySelector('b')!.textContent = take.name;
    const row = document.createElement('div'); row.className = 'row wrap';
    const startBar = document.createElement('input');
    startBar.type = 'number'; startBar.min = String(1); startBar.value = String(take.startStep / 16 + 1);
    startBar.setAttribute('aria-label', 'Comp start bar');
    const endBar = document.createElement('input');
    endBar.type = 'number'; endBar.min = String(2); endBar.value = String(take.startStep / 16 + 3);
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
      div.querySelector('b')!.textContent = clip.name;
      const row = document.createElement('div'); row.className = 'row wrap';
      const bars = document.createElement('select');
      bars.setAttribute('aria-label', 'Fit clip to bars');
      for (const b of [1, 2, 4, 8]) {
        const o = document.createElement('option'); o.value = String(b); o.textContent = b + ' bars'; bars.appendChild(o);
      }
      bars.value = String(clip.warpBars || 2);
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
      rate.type = 'range'; rate.min = String(0.5); rate.max = String(2); rate.step = String(0.01); rate.value = String(clip.rate || 1);
      rate.setAttribute('aria-label', 'Clip rate');
      rate.onchange = () => mutate(() => { clip.rate = parseFloat(rate.value); });
      row.append(bars, fit, rate);
      const editRow = document.createElement('div'); editRow.className = 'row wrap';
      const mkBtn = (label: any, fn: any) => {
        const b = document.createElement('button'); b.className = 'btn small ghost'; b.textContent = label;
        b.onclick = () => mutate(fn); return b;
      };
      editRow.append(
        mkBtn('Split at playhead', () => {
          const at = Math.max(clip.startStep + 1, currentStep);
          const copy = Object.assign({}, clip, { id: C.uid('clip'), startStep: at, offset: (clip.offset || 0) + (at - clip.startStep), name: clip.name + ' (split)' });
          t.clips.push(copy);
          toast('Clip split at bar ' + (at / 16 + 1));
        }),
        mkBtn('Nudge −1 step', () => { clip.startStep = Math.max(0, clip.startStep - 1); }),
        mkBtn('Nudge +1 step', () => { clip.startStep += 1; }),
        mkBtn('Fade in', () => { clip.fadeIn = clip.fadeIn ? 0 : 0.5; toast('Fade in ' + (clip.fadeIn ? 'on' : 'off')); }),
        mkBtn('Fade out', () => { clip.fadeOut = clip.fadeOut ? 0 : 0.5; toast('Fade out ' + (clip.fadeOut ? 'on' : 'off')); })
      );
      div.appendChild(row);
      div.appendChild(editRow);
      warp.appendChild(div);
    }
  }
  if (!anyClip) warp.innerHTML = '<p class="hint">Record or import audio and its clips appear here for warping.</p>';
}

// ---------- Plugin rack ----------
function rackTargets() {
  return project.tracks.map((t: any) => ({ id: t.id, label: 'Track · ' + t.name, obj: t }))
    .concat((project.buses || []).map((b: any) => ({ id: b.id, label: 'Bus · ' + b.name, obj: b })));
}
function publishIslands() {
  const targetSel = $('rackTarget');
  if (targetSel) {
    const current = targetSel.value || selectedTrackId;
    targetSel.innerHTML = '';
    for (const t of rackTargets()) {
      const o = document.createElement('option'); o.value = t.id; o.textContent = t.label; targetSel.appendChild(o);
    }
    targetSel.value = rackTargets().some((t: Any) => t.id === current) ? current : selectedTrackId;
    const typeSel = $('pluginType');
    if (typeSel && !typeSel.options.length) {
      for (const [type, def] of Object.entries(C.PLUGIN_TYPES) as [string, Any][]) {
        const o = document.createElement('option'); o.value = type; o.textContent = def.label; typeSel.appendChild(o);
      }
    }
    const presets = JSON.parse(localStorage.getItem('fif-rack-presets') || '{}');
    const presetSel = $('rackPreset');
    if (presetSel) {
      presetSel.innerHTML = '';
      for (const name of Object.keys(presets)) {
        const o = document.createElement('option'); o.value = name; o.textContent = name; presetSel.appendChild(o);
      }
    }
    const row = $('presetRow');
    if (row) {
      row.innerHTML = '';
      for (const name of Object.keys(C.VOCAL_PRESETS)) {
        const b = document.createElement('button');
        b.className = 'btn small' + (selectedTrack().fx.preset === name ? ' primary' : ' ghost');
        b.textContent = name;
        b.onclick = () => mutate(() => {
          Object.assign(selectedTrack().fx, C.VOCAL_PRESETS[name], { preset: name });
        });
        row.appendChild(b);
      }
    }
  }
  const rackTargetId = targetSel ? targetSel.value : selectedTrackId;
  const snapshot = { project, selectedTrackId, levels: Object.fromEntries(trackPulse), rackTargetId };
  mixerChannel.publish(snapshot);
  fxChannel.publish(snapshot);
}
function renderPlugins() { publishIslands(); }
function renderFx() { publishIslands(); }
function renderMixer() { publishIslands(); }

function renderAll() {
  $('projectTitle').value = String(project.title);
  $('bpm').value = String(project.bpm);
  $('keySel').value = String(project.key);
  $('modeSel').value = String(project.mode);
  $('patternBars').value = String(project.patternBars || 4);
  $('playMode').value = project.playMode || 'pattern';
  $('latencyMs').value = String(project.latencyMs || 0);
  renderTracks(); renderSequencer(); renderPlaylist(); renderPiano();
  renderFx(); renderMixer(); renderAutomation(); renderTakes(); renderPlugins();
  renderChords(); updateUndoButtons(); updateLatencyReadout();
}
function renderChords() {
  const prog = C.progression(project.key, project.mode, 3);
  $('chordReadout').textContent = 'Progression: ' + prog.map((c: any) => C.noteName(c.root)).join(' → ') +
    ' in ' + C.NOTE_NAMES[project.key] + ' ' + project.mode;
}

// ---------- Meters, spectrum, visualizer, reactive interface ----------
function drawMeters() {
  const meter = $('meterCanvas').getContext('2d');
  const spec = $('spectrum').getContext('2d');
  const viz = $('visualizer').getContext('2d');
  const td = new Float32Array(analyser.fftSize);
  const fd = new Uint8Array(analyser.frequencyBinCount);
  let peakHold = 0, cpuSmooth = 0, lastFrameT = performance.now();
  function frame() {
    requestAnimationFrame(frame);
    analyser.getFloatTimeDomainData(td);
    let peak = 0, sumSq = 0;
    for (let i = 0; i < td.length; i++) { peak = Math.max(peak, Math.abs(td[i])); sumSq += td[i] * td[i]; }
    const rms = Math.sqrt(sumSq / td.length);
    peak = Math.max(peak, workletPeak * 0.9);
    peakHold = Math.max(peak, peakHold * 0.96);
    meter.clearRect(0, 0, 120, 14);
    const w = Math.min(120, peak * 120);
    const grad = meter.createLinearGradient(0, 0, 120, 0);
    grad.addColorStop(0, '#47c2ff'); grad.addColorStop(0.75, '#5ee0a0'); grad.addColorStop(1, '#ff7847');
    meter.fillStyle = grad; meter.fillRect(0, 2, w, 10);
    $('peakLabel').textContent = peakHold > 0.001 ? (20 * Math.log10(peakHold)).toFixed(1) + ' dB' : '-∞ dB';
    const nowF = performance.now();
    cpuSmooth = cpuSmooth * 0.92 + Math.min(100, Math.max(0, (nowF - lastFrameT - 16.7) / 16.7 * 100)) * 0.08;
    lastFrameT = nowF;
    $('cpuReadout').textContent = 'CPU ' + Math.round(cpuSmooth) + '%';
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
    visuals.setLevels(rms, peak, low, high);
    visuals.setKey(project.key, project.mode);
    for (const [id, v] of trackPulse) {
      const next = v * 0.9;
      if (next < 0.02) trackPulse.delete(id); else trackPulse.set(id, next);
      document.querySelectorAll('.clip[data-track-id="' + id + '"]').forEach((el: any) => el.style.setProperty('--pulse', next.toFixed(3)));
      document.querySelectorAll('.track[data-track-id="' + id + '"] .track-meter i, .strip[data-track-id="' + id + '"] .strip-meter i')
        .forEach((el: any) => { el.style.width = Math.min(100, next * 100) + '%'; });
    }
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


// ---------- Side browser: instruments, Aries TTS, effects, presets ----------
function dissolveSyllables(text: any) {
  if (visuals.settings.reducedMotion) return;
  const layer = $('syllableLayer');
  const words = text.split(/\s+/).slice(0, 24);
  const target = $('timelineWrap').getBoundingClientRect();
  words.forEach((word: any, i: any) => {
    const el = document.createElement('span');
    el.className = 'syllable';
    el.textContent = word;
    el.style.left = (12 + (i % 6) * 13) + 'vw';
    el.style.top = (58 + Math.floor(i / 6) * 6) + 'vh';
    el.style.fontSize = (17 + (i % 4) * 4) + 'px';
    el.style.color = FIFVisuals.pitchColor(55 + i * 2).css;
    layer.appendChild(el);
    requestAnimationFrame(() => {
      el.style.left = (target.left + 210 + (i / Math.max(1, words.length)) * (target.width - 260)) + 'px';
      el.style.top = (target.top + target.height - 44) + 'px';
      el.style.opacity = '0';
      el.style.transform = 'scale(.55)';
    });
    setTimeout(() => el.remove(), 1500);
  });
}
function openTab(name: any) {
  $$('#editorTabs button').forEach((x: any) => x.classList.toggle('active', x.dataset.tab === name));
  $$('.tab-page').forEach((pg: any) => pg.classList.toggle('active', pg.id === 'tab-' + name));
  if (name === 'feed') renderFeed();
  if (name === 'automation') renderAutomation();
  if (name === 'cloud') renderCloudMode();
  $('browser').classList.remove('open');
}
function addTrackOfType(type: any) {
  const names: Record<string, string> = { drums: 'Drums', bass: 'Bass', keys: 'Keys', marxophone: 'Marxophone', audio: 'Audio', tts: 'Aries TTS' };
  mutate(() => {
    const t = C.makeTrack(type, names[type] + ' ' + (project.tracks.length + 1));
    if (type === 'drums') for (const v of C.DRUM_VOICES) t.pattern[v] = C.emptySteps(project.patternBars || 4);
    project.tracks.push(t);
    selectedTrackId = t.id;
  });
}
function renderBrowser(filter?: any) {
  const q = String(filter || '').toLowerCase();
  const box = $('browserList'); box.innerHTML = '';
  const groups: Any[] = [
    ['Instruments', [
      ['🥁', '#ff7847', '808 Drums', 'Step sequencer kit', () => { addTrackOfType('drums'); openTab('sequencer'); }],
      ['🎛️', '#47c2ff', '808 Bass', 'Sliding sub notes', () => { addTrackOfType('bass'); openTab('piano'); }],
      ['🎹', '#b78bff', 'Keys', 'Chords and melody', () => { addTrackOfType('keys'); openTab('piano'); }],
      ['✨', '#ff9de2', 'Marxophone', 'Microtonal hammer voice', () => { addTrackOfType('marxophone'); openTab('piano'); }],
      ['🎙️', '#5ee0a0', 'Audio track', 'Record or import', () => addTrackOfType('audio')],
    ]],
    ['Voice', [
      ['🔥', '#ffd166', 'Aries TTS', 'Lyrics in his voice, clean + processed', () => openTab('tts')],
      ['🎚️', '#47c2ff', 'Vocal Nine', 'Nine-stage vocal chain', () => openTab('vocal')],
      ['🎤', '#5ee0a0', 'Pitch trainer', 'Live note and cents', () => openTab('create')],
    ]],
    ['Effects', [
      ['🧩', '#b78bff', 'Plugin rack', 'Reorderable insert modules', () => openTab('plugins')],
      ['📈', '#47c2ff', 'Automation', 'Draw volume, pan, saturation, reverb', () => openTab('automation')],
      ['🎞️', '#ff9de2', 'Takes and warp', 'Punch, comp, time-stretch', () => openTab('takes')],
    ]],
    ['Starters', [
      ['✍️', '#ffd166', 'Prompt starter', 'Describe the record', () => openTab('create')],
      ['🎼', '#47c2ff', 'Chord progression', 'In key, written to bass and keys', () => openTab('create')],
      ['👄', '#ff7847', 'Beatbox to drums', 'Onsets become a pattern', () => openTab('create')],
    ]],
    ['Vocal presets', Object.keys(C.VOCAL_PRESETS).map((name: any) => [
      '❄️', '#47c2ff', name, 'Apply to selected track',
      () => { mutate(() => Object.assign(selectedTrack().fx, C.VOCAL_PRESETS[name], { preset: name })); openTab('vocal'); },
    ])],
  ];
  for (const [group, items] of groups) {
    const visible = items.filter(([, , name, sub]: Any) => !q || (name + ' ' + sub + ' ' + group).toLowerCase().includes(q));
    if (!visible.length) continue;
    const h = document.createElement('div'); h.className = 'browser-group'; h.textContent = group;
    box.appendChild(h);
    for (const [icon, color, name, sub, action] of visible) {
      const b = document.createElement('button');
      b.className = 'browser-item';
      b.style.setProperty('--bcolor', color);
      b.innerHTML = '<span class="bicon">' + icon + '</span><span><b></b><span></span></span>';
      b.querySelector('b')!.textContent = name;
      b.querySelectorAll('span')[2].textContent = sub;
      b.onclick = action;
      box.appendChild(b);
    }
  }
  if (!box.children.length) box.innerHTML = '<p class="hint">Nothing matches. Try drums, voice, preset.</p>';
}

// ---------- IndexedDB storage ----------
function idb(): Promise<Any> {
  return new Promise((resolve: any, reject: any) => {
    const req = indexedDB.open('fif-ignition', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('projects', { keyPath: 'id' });
      req.result.createObjectStore('audio');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbPut(store: any, value: any, key?: any) {
  const db = await idb();
  return new Promise((resolve: any, reject: any) => {
    const tx = db.transaction(store, 'readwrite');
    const req = key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(store: any, key: any) {
  const db = await idb();
  return new Promise((resolve: any, reject: any) => {
    const req = db.transaction(store).objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbAll(store: any) {
  const db = await idb();
  return new Promise((resolve: any, reject: any) => {
    const req = db.transaction(store).objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function idbDelete(store: any, key: any) {
  const db = await idb();
  return new Promise((resolve: any, reject: any) => {
    const req = db.transaction(store, 'readwrite').objectStore(store).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function bufferToWavBlob(buffer: any) {
  const ch = Math.min(2, buffer.numberOfChannels);
  const len = buffer.length * ch * 2 + 44;
  const ab = new ArrayBuffer(len), v = new DataView(ab);
  const ws = (o: any, s: any) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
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

async function storeClipBuffer(buffer: any) {
  const key = C.uid('audio');
  clipBuffers.set(key, buffer);
  try { await idbPut('audio', bufferToWavBlob(buffer), key); } catch (e: any) { /* session-only fallback */ }
  return key;
}
async function loadClipBuffer(key: any) {
  if (!key) return null;
  if (clipBuffers.has(key)) return clipBuffers.get(key);
  const blob: Any = await idbGet('audio', key).catch(() => null);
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
async function addClipToTrack(track: any, buffer: any, name: any, startStep: any, rate: any) {
  const blobKey = await storeClipBuffer(buffer);
  track.clips.push({
    id: C.uid('clip'), name, startStep: startStep || 0,
    rate: rate || 1, duration: buffer.duration, blobKey,
  });
  renderAll();
}

// ---------- Recording, punch-in, import ----------
async function captureAudio(seconds: any) {
  ensureAudio();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  recordChunks = [];
  mediaRecorder = new MediaRecorder(stream);
  mediaRecorder.ondataavailable = (e: any) => recordChunks.push(e.data);
  const done = new Promise((resolve: any) => { mediaRecorder.onstop = resolve; });
  mediaRecorder.start();
  recording = true;
  $('btnRecord').classList.add('armed');
  document.body.classList.add('recording');
  if (seconds) setTimeout(() => { if (recording) mediaRecorder.stop(); }, seconds * 1000);
  await done;
  recording = false;
  $('btnRecord').classList.remove('armed');
  document.body.classList.remove('recording');
  stream.getTracks().forEach((t: any) => t.stop());
  const blob: Any = new Blob(recordChunks, { type: mediaRecorder.mimeType });
  return audioCtx.decodeAudioData(await blob.arrayBuffer());
}
async function recordToTrack(track: any, seconds: any) {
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
    track = project.tracks.find((t: any) => t.clips) || C.makeTrack('audio', 'Vocal');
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
    old.regions = (old.regions || []).filter((r: any) =>
      r.endStep <= take.regions[0].startStep || r.startStep >= take.regions[0].endStep);
  }
  track.takes.push(take);
  updateUndoButtons(); renderAll();
  broadcastOp({ type: 'project', project: snapshot() });
  toast(take.name + ' punched in and placed in the comp.');
}

function parseMidiNotes(arrayBuffer: any) {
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
    impulseResponse: (s: any, d: any) => E.impulseResponse(ctx, s, d),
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
      ? compSegs.map((seg: any) => ({ clip: track.takes.find((t: any) => t.id === seg.takeId), seg }))
      : (track.clips || []).map((clip: any) => ({ clip, seg: null }));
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

function download(blob: any, filename: any) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function slug(s: any) { return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'frozen-session'; }

// ---------- Publish / feed / royalties ----------
function getFeed() { return JSON.parse(localStorage.getItem('fif-feed') || '[]'); }
function setFeed(feed: any) { localStorage.setItem('fif-feed', JSON.stringify(feed)); }
let feedQuery = '', feedArtist = '';
let currentSong: Any = null, currentProfile: Any = null, songVizStop: Any = null;

// Seeded fire-and-ice artwork per song: same seed, same art, forever.
function drawArtwork(canvas: any, item: any) {
  const x = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const seed = item.visualSeed || C.seedFromString(item.title || 'frozen');
  const rand = C.rng(seed);
  const hue = Math.floor(rand() * 360);
  const g = x.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, 'hsl(' + hue + ' 85% 16%)');
  g.addColorStop(0.55, '#0a101d');
  g.addColorStop(1, 'hsl(' + ((hue + 150) % 360) + ' 88% 18%)');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const cx = W * (0.3 + rand() * 0.4), cy = H * (0.35 + rand() * 0.3);
  for (let ring = 9; ring >= 1; ring--) {
    x.beginPath();
    const r = ring * (16 + rand() * 12);
    x.arc(cx, cy, r, rand() * 6.28, rand() * 3 + 2.4);
    x.strokeStyle = ring % 2
      ? 'hsla(' + hue + ' 95% 68% / ' + (0.16 + ring * 0.05) + ')'
      : 'hsla(' + ((hue + 150) % 360) + ' 96% 62% / ' + (0.16 + ring * 0.05) + ')';
    x.lineWidth = 3 + rand() * 7;
    x.stroke();
  }
  for (let i = 0; i < 90; i++) {
    const px = rand() * W, py = rand() * H;
    x.fillStyle = rand() > 0.5 ? 'hsla(' + hue + ' 95% 78% / .8)' : 'hsla(' + ((hue + 150) % 360) + ' 96% 70% / .8)';
    x.beginPath(); x.arc(px, py, 1 + rand() * 3.2, 0, Math.PI * 2); x.fill();
  }
  x.fillStyle = 'rgba(244,248,255,.95)';
  x.font = '800 34px system-ui';
  x.fillText('❄🔥', 22, H - 24);
}
function drawFeedWave(canvas: any, item: any) {
  if (!canvas) return;
  const x = canvas.getContext('2d');
  const seed = item.visualSeed || C.seedFromString(item.title || 'frozen');
  const rand = C.rng(seed + 99);
  const bars = 72;
  for (let i = 0; i < bars; i++) {
    const v = 0.18 + Math.abs(Math.sin(i * 0.55 + seed % 7)) * (0.35 + rand() * 0.6);
    const midi = 40 + Math.round((i / bars) * 36);
    x.fillStyle = FIFVisuals.pitchColor(midi).css;
    x.globalAlpha = 0.55 + v * 0.45;
    const h = v * 40;
    x.beginPath(); x.roundRect(i * (560 / bars) + 1, (44 - h) / 2, 560 / bars - 2.5, h, 2); x.fill();
  }
  x.globalAlpha = 1;
}
async function renderFeed() {
  const box = $('feedList'); box.innerHTML = '';
  let feed = C.filterFeed(getFeed(), feedQuery, feedArtist);
  let cloud = false;
  if (S.isCloud()) {
    try { feed = (await S.cloudFeed(feedQuery, feedArtist)).feed; cloud = true; }
    catch (e: any) { /* local fallback labeled below */ }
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
  feed.forEach((item: any) => {
    const div = document.createElement('div'); div.className = 'feed-item';
    const art = document.createElement('canvas');
    art.className = 'feed-art'; art.width = 640; art.height = 360;
    art.setAttribute('aria-label', 'Artwork for ' + item.title);
    div.appendChild(art);
    drawArtwork(art, item);
    const body = document.createElement('div'); body.className = 'feed-body';
    body.innerHTML = '<h3></h3><p class="meta"></p><canvas class="feed-wave" width="560" height="44" aria-label="Song waveform"></canvas><div class="feed-stats"></div><div class="feed-actions"></div>';
    div.appendChild(body);
    body.querySelector('h3')!.textContent = item.title;
    const prov = item.provenance ? item.provenance.hash : item.hash;
    const avatar = document.createElement('span');
    avatar.className = 'feed-avatar';
    avatar.textContent = (item.author || 'F').trim().charAt(0).toUpperCase();
    body.querySelector('h3')!.prepend(avatar);
    drawFeedWave(body.querySelector('.feed-wave')!, item);
    body.querySelector('.meta')!.textContent =
      item.author + (item.handle ? ' (@' + item.handle + ')' : '') + ' · ' +
      new Date(item.publishedAt).toLocaleDateString() +
      '';
    if (prov) {
      const seal = document.createElement('span');
      seal.className = 'provenance-seal';
      seal.textContent = '⛓ provenance ' + String(prov).slice(0, 12) + '…';
      body.querySelector('.meta')!.append(' ', seal);
    }
    body.querySelector('.feed-stats')!.innerHTML =
      '<span>▶ ' + (item.plays || 0) + ' plays</span><span>♥ ' + (item.likes || 0) + '</span>' +
      '<span>💬 ' + ((item.comments || []).length) + '</span>';
    const open = document.createElement('button');
    open.className = 'btn small primary'; open.textContent = 'Listen';
    open.onclick = () => openSong(item, cloud);
    body.querySelector('.feed-actions')!.appendChild(open);
    if (item.handle && cloud) {
      const prof = document.createElement('button');
      prof.className = 'btn small ghost'; prof.textContent = '@' + item.handle;
      prof.onclick = () => openProfile(item.handle);
      body.querySelector('.feed-actions')!.appendChild(prof);
    }
    const like = document.createElement('button');
    like.className = 'btn small ghost';
    like.textContent = '♥ ' + item.likes;
    like.onclick = async () => {
      if (cloud) {
        if (!S.token()) return toast('Sign in to like. Guests listen free.');
        try { await S.cloudLike(item.id); } catch (e: any) { toast(e.message); }
      } else { item.likes++; const all = getFeed(); const row = all.find((x: any) => x.title === item.title); if (row) row.likes = item.likes; setFeed(all); }
      renderFeed();
    };
    body.querySelector('.feed-actions')!.appendChild(like);
    for (const c of (item.comments || []).slice(-2)) {
      const p = document.createElement('p'); p.className = 'comment';
      p.textContent = c.author + ': ' + (c.body || c.text);
      body.appendChild(p);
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
        try { await S.cloudComment(item.id, input.value.trim()); } catch (e: any) { toast(e.message); }
      } else {
        const all = getFeed();
        const row2 = all.find((x: any) => x.title === item.title);
        if (row2) { row2.comments = row2.comments || []; row2.comments.push({ author: profile.name, text: input.value.trim() }); setFeed(all); }
      }
      renderFeed();
    };
    row.append(input, send);
    body.appendChild(row);
    box.appendChild(div);
  });
}

function openSong(item: any, cloud: any) {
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
function drawSongCanvas(item: any) {
  if (songVizStop) cancelAnimationFrame(songVizStop);
  const canvas = $('songCanvas');
  const x = canvas.getContext('2d');
  const player = $('songPlayer');
  const seed = item.visualSeed || 7;
  const draw = (t: any) => {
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
async function openProfile(handle: any) {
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
  } catch (e: any) { toast(e.message); }
}

let splits = [{ name: 'Aries Hilton', pct: 80 }, { name: 'Lucid Triangulation Records', pct: 20 }];
function renderSplits() {
  const box = $('splitRows'); box.innerHTML = '';
  splits.forEach((s: any, i: any) => {
    const row = document.createElement('div'); row.className = 'split-row';
    const name = document.createElement('input'); name.value = String(s.name); name.setAttribute('aria-label', 'Split name');
    name.oninput = () => { s.name = name.value; renderRoyalty(); };
    const pct = document.createElement('input');
    pct.type = 'number'; pct.min = String(0); pct.max = String(100); pct.value = String(s.pct); pct.setAttribute('aria-label', 'Split percent');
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
    $('royaltyOut').innerHTML = out.map((o: any) =>
      '<div>' + o.name + ': <b>$' + o.amount.toFixed(2) + '</b> (' + o.pct + '%) · recoupment $0 · debt $0</div>'
    ).join('');
  } catch (e: any) {
    $('royaltyOut').textContent = e.message + ' — adjust splits to 100% or less.';
  }
}

async function sha256Hex(text: any) {
  if (crypto && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest)).map((b: any) => b.toString(16).padStart(2, '0')).join('');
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
  for (let i = 0; i < 7; i++) {
    setTimeout(() => visuals.hit(0.2 + i * 0.1, 0.42, 48 + i * 5, 1), i * 90);
  }
  $('provenanceOut').classList.remove('seal-flash');
  void $('provenanceOut').offsetWidth;
  $('provenanceOut').classList.add('seal-flash');
  const item: Any = {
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
    } catch (e: any) { toast('Server publish failed, saved locally: ' + e.message); }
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
  const projects: Any = await idbAll('projects').catch(() => []);
  const box = $('projectList'); box.innerHTML = '';
  if (!projects.length) { box.innerHTML = '<p class="status">No saved projects yet. Save this session and it lives here.</p>'; return; }
  projects.sort((a: any, b: any) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  for (const p of projects) {
    const div = document.createElement('div'); div.className = 'project-item';
    const info = document.createElement('div');
    info.innerHTML = '<b></b><div class="status">' + p.bpm + ' BPM · ' + p.tracks.length + ' tracks · ' +
      new Date(p.updatedAt).toLocaleString() + '</div>';
    info.querySelector('b')!.textContent = p.title;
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
  $('cloudEndpoint').value = S.endpoint();
  $('cloudMode').textContent = S.isCloud()
    ? 'Live backend connected: ' + S.endpoint() + (S.token() ? ' as ' + (cfg.handle ? '@' + cfg.handle : cfg.name || 'signed in') + '.' : '. Sign in to sync, publish publicly, and join rooms.')
    : 'Local mode: projects, feed, and profile live on this device. Restore the live backend address above to reconnect accounts, sync, public feed, and live rooms.';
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
    } catch (e: any) { $('cloudStatus').textContent = 'Server check failed: ' + e.message; }
  };
  $('btnRegister').onclick = async () => {
    try {
      await S.register($('acctEmail').value.trim(), $('acctPassword').value, $('acctName').value.trim());
      renderCloudMode(); renderFeed();
      toast('Account created. Welcome to Ignition.');
    } catch (e: any) { $('acctStatus').textContent = e.message; }
  };
  $('btnLogin').onclick = async () => {
    try {
      await S.login($('acctEmail').value.trim(), $('acctPassword').value);
      renderCloudMode(); renderFeed();
      toast('Signed in.');
    } catch (e: any) { $('acctStatus').textContent = e.message; }
  };
  $('btnLogout').onclick = () => { S.logout(); renderCloudMode(); renderFeed(); };
  $('btnCloudSaveProject').onclick = async () => {
    try {
      syncActivePattern();
      await S.cloudSaveProject(C.serializeProject(project));
      toast('Saved to cloud: ' + project.title);
    } catch (e: any) { toast(e.message); }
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
    } catch (e: any) { toast(e.message); }
  };
  $('btnJoinRoom').onclick = () => {
    try {
      if (room) room.close();
      room = S.joinRoom($('roomId').value.trim() || 'frozen-room',
        (op: any) => applyRemoteOp(op),
        (presence: any) => { $('roomStatus').textContent = presence.peers + ' in the room. Edits sync live.'; });
      $('roomStatus').textContent = 'Joined room. Edits sync live.';
      broadcastOp({ type: 'project', project: snapshot() });
    } catch (e: any) { $('roomStatus').textContent = e.message; }
  };
  $('btnLeaveRoom').onclick = () => {
    if (room) room.close();
    room = null;
    $('roomStatus').textContent = 'Left the room.';
  };
  $('btnPeerHost').onclick = async () => {
    peer = S.peerHost((op: any) => applyRemoteOp(op), () => {
      $('peerStatus').textContent = 'Peer connected. Edits sync live.';
      broadcastOp({ type: 'project', project: snapshot() });
    });
    $('peerCode').value = await peer.offer();
    $('peerStatus').textContent = 'Send this code to your collaborator. Paste their answer code back and accept it.';
  };
  $('btnPeerJoin').onclick = async () => {
    const code = $('peerCode').value.trim();
    if (!code) return toast('Paste the host code first.');
    peer = S.peerJoin((op: any) => applyRemoteOp(op), () => {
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
      binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 32768)));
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
    } catch (e: any) { $('distStatus').textContent = e.message; }
  };
}

// ---------- Events ----------
function bind() {
  const keySel = $('keySel');
  C.NOTE_NAMES.forEach((n: any, i: any) => {
    const o = document.createElement('option'); o.value = String(i); o.textContent = n; keySel.appendChild(o);
  });
  $('btnPlay').onclick = playTransport;
  $('btnStop').onclick = stopTransport;
  $('btnUndo').onclick = () => {
    const prev = C.historyUndo(history, snapshot());
    if (!prev) return;
    project = C.normalizeProject(prev);
    if (!project.tracks.find((t: any) => t.id === selectedTrackId)) selectedTrackId = project.tracks[0].id;
    hydrateClips(); rebuildGraph(); renderAll();
    broadcastOp({ type: 'project', project: snapshot() });
  };
  $('btnRedo').onclick = () => {
    const next = C.historyRedo(history, snapshot());
    if (!next) return;
    project = C.normalizeProject(next);
    if (!project.tracks.find((t: any) => t.id === selectedTrackId)) selectedTrackId = project.tracks[0].id;
    hydrateClips(); rebuildGraph(); renderAll();
    broadcastOp({ type: 'project', project: snapshot() });
  };
  $('bpm').onchange = () => mutate(() => { project.bpm = C.clamp(parseInt($('bpm').value, 10) || 140, 40, 240); });
  $('keySel').onchange = () => { mutate(() => { project.key = parseInt(keySel.value, 10); }); visuals.setKey(project.key, project.mode); };
  $('modeSel').onchange = () => { mutate(() => { project.mode = $('modeSel').value; }); visuals.setKey(project.key, project.mode); };
  $('patternBars').onchange = () => mutate(() => {
    C.resizePatternData(project, parseInt($('patternBars').value, 10));
  });
  $('playMode').onchange = () => mutate(() => { project.playMode = $('playMode').value; });
  $('projectTitle').oninput = () => { project.title = $('projectTitle').value; };
  $('projectTitle').onchange = () => broadcastOp({ type: 'project', project: snapshot() });
  $('masterGain').oninput = () => { if (masterGain) masterGain.gain.value = parseFloat($('masterGain').value); };
  // Visuals are gain-driven; the only visual settings live here.
  $('setReducedMotion').checked = visuals.settings.reducedMotion;
  $('setDisableFlashing').checked = visuals.settings.disableFlashing;
  $('setReducedMotion').onchange = () => visuals.updateSettings({ reducedMotion: $('setReducedMotion').checked });
  $('setDisableFlashing').onchange = () => visuals.updateSettings({ disableFlashing: $('setDisableFlashing').checked });
  $('btnSettings').onclick = () => { $('settingsDrawer').hidden = false; };
  $('btnCloseSettings').onclick = () => { $('settingsDrawer').hidden = true; };
  $('btnBrowser').onclick = () => $('browser').classList.toggle('open');
  $('btnDockToggle').onclick = () => {
    const dock = $('mixerDock');
    dock.classList.toggle('collapsed');
    $('btnDockToggle').textContent = dock.classList.contains('collapsed') ? '▸' : '▾';
  };
  $('btnZoomIn').onclick = () => { pxPerBar = Math.min(420, Math.round(pxPerBar * 1.3)); renderRuler(); renderLanes(); };
  $('btnZoomOut').onclick = () => { pxPerBar = Math.max(70, Math.round(pxPerBar / 1.3)); renderRuler(); renderLanes(); };
  $('laneScroll').addEventListener('scroll', () => { $('rulerScroll').scrollLeft = $('laneScroll').scrollLeft; });
  project.timeSig = project.timeSig || '4/4';
  $('timeSig').value = String(project.timeSig);
  $('timeSig').onchange = () => mutate(() => { project.timeSig = $('timeSig').value; });

  // Three views of one project + drawers + history menu + spec tools.
  $$('.view-switch button').forEach((b: any) => {
    b.onclick = () => {
      $$('.view-switch button').forEach((x: any) => x.classList.toggle('active', x === b));
      if (b.dataset.view === 'arrangement') { project.playMode = 'arrangement'; $('playMode').value = 'arrangement'; openTab('arrange'); }
      if (b.dataset.view === 'session') { project.playMode = 'session'; $('playMode').value = 'session'; openTab('arrange'); }
      if (b.dataset.view === 'patterns') { project.playMode = 'pattern'; $('playMode').value = 'pattern'; openTab('sequencer'); }
      $('tracksPane').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
  });
  $$('.drawer-bar button').forEach((b: any) => {
    b.onclick = () => {
      if (b.dataset.drawer === 'mixer') {
        $('mixerDock').classList.remove('collapsed');
        $('mixerDock').scrollIntoView({ behavior: 'smooth' });
      } else openTab(b.dataset.drawer);
    };
  });
  $('btnHistory').onclick = () => {
    const menu = $('historyMenu');
    menu.hidden = !menu.hidden;
    if (menu.hidden) return;
    menu.innerHTML = '<p class="status">History: ' + history.past.length + ' steps back, ' + history.future.length + ' forward</p>';
    const mk = (label: any, fn: any, disabled: any) => {
      const b = document.createElement('button'); b.textContent = label; b.disabled = disabled;
      b.onclick = () => { menu.hidden = true; fn(); };
      menu.appendChild(b);
    };
    mk('Undo one step', () => $('btnUndo').click(), !history.past.length);
    mk('Undo five steps', () => { for (let i = 0; i < 5; i++) $('btnUndo').click(); }, !history.past.length);
    mk('Redo one step', () => $('btnRedo').click(), !history.future.length);
    mk('Redo five steps', () => { for (let i = 0; i < 5; i++) $('btnRedo').click(); }, !history.future.length);
  };
  project.swing = project.swing || 0;
  $('swingRange').value = String(project.swing);
  $('swingRange').oninput = () => { project.swing = parseFloat($('swingRange').value); };
  $('swingRange').onchange = () => broadcastOp({ type: 'project', project: snapshot() });
  project.followAction = project.followAction || 'repeat';
  $('followAction').value = String(project.followAction);
  $('followAction').onchange = () => mutate(() => { project.followAction = $('followAction').value; });
  // Device macro lives in the React effects island.
  // Piano tools: strum, arpeggiate, quick quantize.
  const pianoTrack = () => selectedTrack().notes ? selectedTrack() : project.tracks.find((t: any) => t.notes);
  $('btnStrum').onclick = () => mutate(() => {
    const t = pianoTrack(); if (!t) return;
    const byStep: Record<string, Any> = {};
    for (const n of t.notes) (byStep[n.step] = byStep[n.step] || []).push(n);
    for (const group of Object.values(byStep)) {
      group.sort((a: any, b: any) => a.midi - b.midi).forEach((n: any, i: any) => { n.step = Math.min(patternSteps() - 1, n.step + i); });
    }
    toast('Chords strummed on ' + t.name);
  });
  $('btnArp').onclick = () => mutate(() => {
    const t = pianoTrack(); if (!t || !t.notes.length) return;
    const notes = [...t.notes].sort((a: any, b: any) => a.step - b.step || a.midi - b.midi);
    const out: Any[] = [];
    notes.forEach((n: any, i: any) => {
      out.push({ step: (n.step + i * 2) % patternSteps(), midi: n.midi + (i % 2 ? 12 : 0), len: 2, vel: n.vel || 0.8 });
    });
    t.notes = out;
    toast('Arpeggiated ' + t.name);
  });
  $('btnQuantize').onclick = () => mutate(() => {
    const t = pianoTrack(); if (!t) return;
    for (const n of t.notes) n.step = Math.round(n.step / 4) * 4;
    toast('Quantized to the beat on ' + t.name);
  });
  // Stems export: one WAV per track, soloed in turn.
  $('btnExportStems').onclick = async () => {
    toast('Rendering stems…');
    const keep = project.tracks.map((t: any) => ({ mute: t.mute, solo: t.solo }));
    for (const track of project.tracks) {
      project.tracks.forEach((t: any) => { t.solo = t === track; t.mute = false; });
      const buffer = await renderMixdown();
      download(bufferToWavBlob(buffer), slug(project.title) + '-' + slug(track.name) + '.wav');
    }
    project.tracks.forEach((t: any, i: any) => { t.mute = keep[i].mute; t.solo = keep[i].solo; });
    renderAll();
    toast('Stems exported: ' + project.tracks.length + ' tracks.');
  };
  // Browser drag-in: drop audio files anywhere on the browser or timeline.
  for (const zone of [$('browser'), $('tracksPane')]) {
    zone.addEventListener('dragover', (e: any) => { e.preventDefault(); $('browser').classList.add('drag-over'); });
    zone.addEventListener('dragleave', () => $('browser').classList.remove('drag-over'));
    zone.addEventListener('drop', async (e: any) => {
      e.preventDefault();
      $('browser').classList.remove('drag-over');
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      ensureAudio();
      const buffer = await audioCtx.decodeAudioData(await file.arrayBuffer());
      pushHistory();
      const track = C.makeTrack('audio', file.name.replace(/\.[^.]+$/, ''));
      project.tracks.push(track);
      selectedTrackId = track.id;
      await addClipToTrack(track, buffer, track.name, 0, 1);
      rebuildGraph(); renderAll(); updateUndoButtons();
      toast('Sample placed on the timeline: ' + track.name);
    });
  }
  renderBrowser();
  $('browserSearch').oninput = () => renderBrowser($('browserSearch').value);

  $$('#editorTabs button').forEach((b: any) => {
    b.onclick = () => {
      $$('#editorTabs button').forEach((x: any) => x.classList.toggle('active', x === b));
      $$('.tab-page').forEach((p: any) => p.classList.toggle('active', p.id === 'tab-' + b.dataset.tab));
      if (b.dataset.tab === 'feed') renderFeed();
      if (b.dataset.tab === 'automation') renderAutomation();
      if (b.dataset.tab === 'cloud') renderCloudMode();
    };
  });
  $$('[data-add]').forEach((b: any) => {
    b.onclick = () => {
      const type = b.dataset.add;
      const names: Record<string, string> = { drums: 'Drums', bass: 'Bass', keys: 'Keys', marxophone: 'Marxophone', audio: 'Audio', tts: 'Aries TTS' };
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
      track = project.tracks.find((t: any) => t.clips) || C.makeTrack('audio', 'Vocal');
      if (!project.tracks.includes(track)) project.tracks.push(track);
      selectedTrackId = track.id;
    }
    try {
      toast('Recording… tap Rec again to stop.');
      await recordToTrack(track, 0);
      toast('Recording placed on ' + track.name);
    } catch (e: any) { toast('Microphone unavailable: ' + e.message); }
  };
  $('btnPunch').onclick = async () => {
    try { await punchRecord(); }
    catch (e: any) { toast('Punch record failed: ' + e.message); }
  };
  $('btnLatency').onclick = () => { ensureAudio(); updateLatencyReadout(); toast('Latency measured.'); };
  $('latencyMs').onchange = () => mutate(() => { project.latencyMs = parseFloat($('latencyMs').value) || 0; });

  $('btnClearPattern').onclick = () => mutate(() => {
    const track = project.tracks.find((t: any) => t.type === 'drums');
    if (track) for (const v of C.DRUM_VOICES) track.pattern[v] = C.emptySteps(project.patternBars || 4);
  });
  $('btnHumanize').onclick = () => mutate(() => {
    const track = project.tracks.find((t: any) => t.type === 'drums');
    if (!track) return;
    for (const v of C.DRUM_VOICES) {
      track.pattern[v] = track.pattern[v].map((vel: any) => vel ? C.clamp(vel * (0.82 + Math.random() * 0.3), 0.2, 1) : 0);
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
    const active = project.patterns.find((p: any) => p.id === project.activePatternId);
    const copy = JSON.parse(JSON.stringify(active));
    copy.id = C.uid('pat'); copy.name = active.name + ' copy';
    project.patterns.push(copy);
    C.applyPattern(project, copy);
  });
  $('btnPlace').onclick = () => mutate(() => {
    const startBar = Math.max(0, (parseInt($('placeStart').value, 10) || 1) - 1);
    const bars = Math.max(1, parseInt($('placeBars').value, 10) || 4);
    project.arrangementBars = Math.max(project.arrangementBars || 8, startBar + bars);
    project.playlist = (project.playlist || []).filter((pl: any) =>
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
    const target = rackTargets().find((t: any) => t.id === $('rackTarget').value);
    if (!target) return;
    mutate(() => target.obj.plugins.push(C.makePlugin($('pluginType').value)));
  };
  $('btnSaveRackPreset').onclick = () => {
    const target = rackTargets().find((t: any) => t.id === $('rackTarget').value);
    if (!target) return;
    const presets = JSON.parse(localStorage.getItem('fif-rack-presets') || '{}');
    const name = target.label + ' rack ' + new Date().toLocaleTimeString();
    presets[name] = JSON.parse(JSON.stringify(target.obj.plugins));
    localStorage.setItem('fif-rack-presets', JSON.stringify(presets));
    renderPlugins();
    toast('Rack preset saved: ' + name);
  };
  $('btnLoadRackPreset').onclick = () => {
    const target = rackTargets().find((t: any) => t.id === $('rackTarget').value);
    const presets = JSON.parse(localStorage.getItem('fif-rack-presets') || '{}');
    const preset = presets[$('rackPreset').value];
    if (!target || !preset) return toast('Save a rack preset first.');
    mutate(() => {
      target.obj.plugins = JSON.parse(JSON.stringify(preset))
        .map((p: any) => Object.assign(p, { id: C.uid('plug') }));
    });
  };

  $('btnPrompt').onclick = () => {
    const prompt = $('promptInput').value || 'rage trap';
    const genre = C.genreFromPrompt(prompt);
    mutate(() => {
      let drums = project.tracks.find((t: any) => t.type === 'drums');
      let bass = project.tracks.find((t: any) => t.type === 'bass');
      let keys = project.tracks.find((t: any) => t.type === 'keys');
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
      const bass = project.tracks.find((t: any) => t.type === 'bass');
      const keys = project.tracks.find((t: any) => t.type === 'keys');
      const prog = C.progression(project.key, project.mode, Math.floor(Math.random() * 9999));
      if (bass) bass.notes = prog.flatMap((chord: any, bar: any) => [
        { step: bar * 16, midi: chord.root - 12, len: 6, vel: 1 },
        { step: bar * 16 + 10, midi: chord.root - 12, len: 3, vel: 0.9 },
      ]).filter((n: any) => n.step < patternSteps());
      if (keys) keys.notes = prog.flatMap((chord: any, bar: any) =>
        chord.notes.map((n: any) => ({ step: bar * 16, midi: n + 12, len: 14, vel: 0.55 })))
        .filter((n: any) => n.step < patternSteps());
    });
    toast('Progression written.');
  };

  $('btnBeatboxRec').onclick = async () => {
    try {
      $('beatboxStatus').textContent = 'Recording ' + (project.patternBars || 4) + ' bars at ' + project.bpm + ' BPM…';
      const seconds = patternSteps() * C.stepDuration(project.bpm);
      const buffer = await captureAudio(seconds);
      applyBeatbox(buffer);
    } catch (e: any) { $('beatboxStatus').textContent = 'Microphone unavailable: ' + e.message; }
  };
  $('beatboxFile').onchange = async (e: any) => {
    const file = e.target.files[0]; if (!file) return;
    ensureAudio();
    const buffer = await audioCtx.decodeAudioData(await file.arrayBuffer());
    applyBeatbox(buffer);
  };
  function applyBeatbox(buffer: any) {
    const mono = buffer.getChannelData(0);
    const pattern = C.beatboxToPattern(mono, buffer.sampleRate, project.bpm, project.patternBars || 4);
    mutate(() => {
      let drums = project.tracks.find((t: any) => t.type === 'drums');
      if (!drums) { drums = C.makeTrack('drums', 'Beatbox Drums'); project.tracks.unshift(drums); }
      drums.pattern = pattern;
    });
    const hits = Object.values(pattern).flat().filter((v: any) => v > 0).length;
    $('beatboxStatus').textContent = hits + ' onsets quantized into the drum pattern.';
    toast('Beatbox mapped: ' + hits + ' hits.');
  }

  let pitchStream: Any = null, pitchTimer: Any = null;
  $('btnPitch').onclick = async () => {
    if (pitchStream) {
      pitchStream.getTracks().forEach((t: any) => t.stop());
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
    } catch (e: any) { toast('Microphone unavailable: ' + e.message); }
  };

  $('audioFile').onchange = async (e: any) => {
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
  $('midiFile').onchange = async (e: any) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const notes = parseMidiNotes(await file.arrayBuffer());
      mutate(() => {
        const bass = project.tracks.find((t: any) => t.type === 'bass');
        const keys = project.tracks.find((t: any) => t.type === 'keys');
        if (bass) bass.notes = notes.filter((n: any) => n.midi < 55 && n.channel !== 9);
        if (keys) keys.notes = notes.filter((n: any) => n.midi >= 55 && n.channel !== 9);
      });
      toast(notes.length + ' MIDI notes imported.');
    } catch (err: any) { toast('MIDI import failed: ' + err.message); }
  };

  // Aries TTS: clean layer + processed layer, quantized with time-stretch.
  $('btnTtsRender').onclick = async () => {
    const text = $('ttsText').value.trim();
    if (!text) return toast('Type lyrics first.');
    const btn = $('btnTtsRender');
    btn.disabled = true; btn.textContent = 'Rendering…';
    dissolveSyllables(text);
    try {
      ensureAudio();
      const result: Any = await AriesTTS.synthesize(
        text, C.emotionSpeed($('ttsEmotion').value, parseFloat($('ttsSpeed').value)),
        (msg: any) => { $('ttsStatus').textContent = msg; }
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
    } catch (e: any) {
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
      a.suggestions.map((s: any) => '<div>• ' + s + '</div>').join('');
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
    $$('#editorTabs button').find((b: any) => b.dataset.tab === 'publish').click();
    await publish();
  };

  let vizRecorder: Any = null, vizChunks: Any[] = [];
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
    vizRecorder.ondataavailable = (e: any) => vizChunks.push(e.data);
    vizRecorder.onstop = () => {
      const blob: Any = new Blob(vizChunks, { type: 'video/webm' });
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
    } catch (e: any) { toast(e.message); }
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
        data.earnings.slice(-5).map((e: any) =>
          '<div>' + e.source + ': gross ' + C.formatCents(e.gross_cents) +
          ' → artist ' + C.formatCents(e.artist_cents) + '</div>').join('');
    } catch (e: any) { out.textContent = e.message; }
  }
  $('btnRoyaltyLedger').onclick = renderLedger;
  $('btnReportEarn').onclick = async () => {
    if (!S.token()) return toast('Sign in to report earnings.');
    try {
      const grossCents = Math.round((parseFloat($('earnGross').value) || 0) * 100);
      const data = await S.cloudReportEarnings({ grossCents, source: 'manual report' });
      toast('Earnings recorded: artist share ' + C.formatCents(data.split.artistCents) + ' after 15% service share.');
      renderLedger();
    } catch (e: any) { toast(e.message); }
  };
  $('btnWithdraw').onclick = async () => {
    if (!S.token()) return toast('Sign in to record a withdrawal.');
    try {
      const amountCents = Math.round((parseFloat($('withdrawAmt').value) || 0) * 100);
      const data = await S.cloudWithdraw(amountCents);
      toast('Ledger withdrawal recorded. Balance ' + C.formatCents(data.balanceCents) + '. No money was sent by this app.');
      renderLedger();
    } catch (e: any) { toast(e.message); }
  };
  // Tuning + TTS emotion selectors.
  const tuningSel = $('tuningSel');
  for (const [value, label] of Object.entries(C.TUNINGS)) {
    const opt = document.createElement('option');
    opt.value = String(value); opt.textContent = String(label);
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
  for (const [value, def] of Object.entries(C.TTS_EMOTIONS) as [string, Any][]) {
    const opt = document.createElement('option');
    opt.value = String(value); opt.textContent = def.label;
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
  $('projectFile').onchange = async (e: any) => {
    const file = e.target.files[0]; if (!file) return;
    pushHistory();
    project = C.normalizeProject(JSON.parse(await file.text()));
    selectedTrackId = project.tracks[0].id;
    await hydrateClips();
    rebuildGraph(); renderAll(); updateUndoButtons();
    toast('Imported ' + project.title);
  };
  $('profileName').value = String(profile.name);
  $('profileColor').value = String(profile.color);
  $('profileName').oninput = () => {
    profile.name = $('profileName').value;
    localStorage.setItem('fif-profile', JSON.stringify(profile));
  };
  $('profileColor').oninput = () => {
    profile.color = $('profileColor').value;
    localStorage.setItem('fif-profile', JSON.stringify(profile));
  };

  document.addEventListener('keydown', (e: any) => {
    const tag: Any = document.activeElement && document.activeElement.tagName;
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

// ---------- React island actions (shared store, one state) ----------
registerActions({
  setTrackVolume(id: string, value: number, commit: boolean) {
    const t = project.tracks.find((x: Any) => x.id === id); if (!t) return;
    t.volume = value; rebuildGraph();
    if (commit) { pushHistory(); broadcastOp({ type: 'project', project: snapshot() }); publishIslands(); }
  },
  setTrackPan(id: string, value: number, commit: boolean) {
    const t = project.tracks.find((x: Any) => x.id === id); if (!t) return;
    t.pan = value; rebuildGraph();
    if (commit) { pushHistory(); broadcastOp({ type: 'project', project: snapshot() }); publishIslands(); }
  },
  setTrackSend(id: string, kind: 'reverb' | 'delay', value: number, commit: boolean) {
    const t = project.tracks.find((x: Any) => x.id === id); if (!t) return;
    t.sends[kind] = value; rebuildGraph();
    if (commit) { pushHistory(); broadcastOp({ type: 'project', project: snapshot() }); publishIslands(); }
  },
  setTrackBus(id: string, busId: string) {
    mutate(() => { const t = project.tracks.find((x: Any) => x.id === id); if (t) t.busId = busId; });
  },
  toggleTrackMute(id: string) { mutate(() => { const t = project.tracks.find((x: Any) => x.id === id); if (t) t.mute = !t.mute; }); },
  toggleTrackSolo(id: string) { mutate(() => { const t = project.tracks.find((x: Any) => x.id === id); if (t) t.solo = !t.solo; }); },
  selectTrack(id: string) { selectedTrackId = id; renderAll(); },
  setBusVolume(id: string, value: number, commit: boolean) {
    const b = (project.buses || []).find((x: Any) => x.id === id); if (!b) return;
    b.volume = value; rebuildGraph();
    if (commit) { pushHistory(); broadcastOp({ type: 'project', project: snapshot() }); publishIslands(); }
  },
  setBusPan(id: string, value: number, commit: boolean) {
    const b = (project.buses || []).find((x: Any) => x.id === id); if (!b) return;
    b.pan = value; rebuildGraph();
    if (commit) { pushHistory(); broadcastOp({ type: 'project', project: snapshot() }); publishIslands(); }
  },
  toggleBusMute(id: string) { mutate(() => { const b = (project.buses || []).find((x: Any) => x.id === id); if (b) b.mute = !b.mute; }); },
  toggleBusSolo(id: string) { mutate(() => { const b = (project.buses || []).find((x: Any) => x.id === id); if (b) b.solo = !b.solo; }); },
  setFxParam(trackId: string, key: string, value: number, commit: boolean) {
    const t = project.tracks.find((x: Any) => x.id === trackId); if (!t) return;
    t.fx[key] = value; rebuildGraph();
    if (commit) { pushHistory(); broadcastOp({ type: 'project', project: snapshot() }); publishIslands(); }
  },
  setPluginParam(ownerId: string, pluginId: string, key: string, value: number, commit: boolean) {
    const owner = [...project.tracks, ...(project.buses || [])].find((x: Any) => x.id === ownerId);
    const plug = owner && (owner.plugins || []).find((x: Any) => x.id === pluginId);
    if (!plug) return;
    plug.params[key] = value; rebuildGraph();
    if (commit) { pushHistory(); broadcastOp({ type: 'project', project: snapshot() }); publishIslands(); }
  },
  togglePluginBypass(ownerId: string, pluginId: string) {
    mutate(() => {
      const owner = [...project.tracks, ...(project.buses || [])].find((x: Any) => x.id === ownerId);
      const plug = owner && (owner.plugins || []).find((x: Any) => x.id === pluginId);
      if (plug) plug.bypass = !plug.bypass;
    });
  },
  movePlugin(ownerId: string, pluginId: string, dir: number) {
    mutate(() => {
      const owner = [...project.tracks, ...(project.buses || [])].find((x: Any) => x.id === ownerId);
      if (owner) owner.plugins = C.movePlugin(owner.plugins || [], pluginId, dir);
    });
  },
  removePlugin(ownerId: string, pluginId: string) {
    mutate(() => {
      const owner = [...project.tracks, ...(project.buses || [])].find((x: Any) => x.id === ownerId);
      if (owner) owner.plugins = (owner.plugins || []).filter((x: Any) => x.id !== pluginId);
    });
  },
  setMacro(value: number, commit: boolean) {
    const t = selectedTrack();
    t.fx.saturation = value; t.fx.reverb = value * 0.6; t.fx.delay = value * 0.4;
    t.fx.comp = 0.25 + value * 0.65;
    rebuildGraph();
    if (commit) { pushHistory(); broadcastOp({ type: 'project', project: snapshot() }); publishIslands(); }
  },
});


// ---------- Init ----------
bind();
bindAutomation();
bindCloud();
if (location.hash.startsWith('#p=')) {
  try {
    project = C.normalizeProject(C.shareDecode(location.hash.slice(3)));
    selectedTrackId = project.tracks[0].id;
    toast('Shared project loaded: ' + project.title);
  } catch (e: any) { /* keep starter */ }
}
renderAll();
renderFeed();
renderSplits();
renderCloudMode();
highlightStep(0);
}

