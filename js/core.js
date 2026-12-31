// Frozen In Flames: Ignition — core logic (pure, testable in Node and browser)
// By Aries Drake Hilton (Frozen In Flames), Lucid Triangulation Records.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FIFCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const SCALES = {
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  };
  const DRUM_VOICES = ['kick', 'snare', 'clap', 'hat', 'openHat', 'tom', 'rim', 'shaker'];

  function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  function freqToMidi(f) { return 69 + 12 * Math.log2(f / 440); }
  function noteName(m) { return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  // Deterministic RNG so generated starters are reproducible from a seed.
  function rng(seed) {
    let s = (seed >>> 0) || 1;
    return function () {
      s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }
  function seedFromString(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  // ---- Project model -------------------------------------------------------
  let uidCounter = 1;
  function uid(prefix) { return (prefix || 'id') + '-' + (uidCounter++).toString(36) + '-' + Date.now().toString(36); }

  function emptySteps(bars) { return new Array(bars * 16).fill(0); }

  function makeTrack(type, name) {
    const t = {
      id: uid('trk'), type, name,
      volume: 0.8, pan: 0, mute: false, solo: false,
      color: { drums: '#ff7847', bass: '#47c2ff', keys: '#b78bff', marxophone: '#ff9de2', audio: '#5ee0a0', tts: '#ffd166' }[type] || '#cccccc',
      fx: defaultFx(),
      busId: 'master',
      sends: { reverb: 0, delay: 0 },
      automation: { volume: [], pan: [], saturation: [], reverb: [] },
      plugins: [],
      takes: [],
    };
    if (type === 'drums') {
      t.pattern = {};
      for (const v of DRUM_VOICES) t.pattern[v] = emptySteps(4);
    }
    if (type === 'bass' || type === 'keys' || type === 'marxophone') { t.notes = []; t.tuning = 'edo12'; t.cents = 0; } // {step, midi, len, vel}
    if (type === 'audio' || type === 'tts') t.clips = []; // {id,name,startStep,rate,blobKey,duration}
    return t;
  }

  function defaultFx() {
    return {
      gate: -60, eqLow: 0, eqMid: 0, eqHigh: 0, comp: 0.3, deess: 0,
      saturation: 0, doubler: 0, reverb: 0.15, delay: 0, delayTime: 0.375,
      freeze: 0, preset: 'Clean',
    };
  }

  const VOCAL_PRESETS = {
    'Clean': { gate: -60, eqLow: 0, eqMid: 0, eqHigh: 0, comp: 0.2, deess: 0, saturation: 0, doubler: 0, reverb: 0.08, delay: 0, freeze: 0 },
    'Vocal Nine': { gate: -42, eqLow: -2, eqMid: 1.5, eqHigh: 3, comp: 0.55, deess: 0.4, saturation: 0.18, doubler: 0.25, reverb: 0.22, delay: 0.12, freeze: 0 },
    'Frozen': { gate: -48, eqLow: -3, eqMid: 0, eqHigh: 5, comp: 0.4, deess: 0.3, saturation: 0.05, doubler: 0.45, reverb: 0.45, delay: 0.3, freeze: 0.35 },
    'Flames': { gate: -38, eqLow: 2, eqMid: 2.5, eqHigh: 2, comp: 0.75, deess: 0.5, saturation: 0.55, doubler: 0.2, reverb: 0.12, delay: 0.08, freeze: 0 },
    'Rage Crunk': { gate: -34, eqLow: 3, eqMid: 3, eqHigh: 1, comp: 0.9, deess: 0.35, saturation: 0.8, doubler: 0.35, reverb: 0.06, delay: 0.05, freeze: 0 },
    'Telephone': { gate: -45, eqLow: -12, eqMid: 6, eqHigh: -10, comp: 0.8, deess: 0.6, saturation: 0.4, doubler: 0, reverb: 0.03, delay: 0, freeze: 0 },
  };

  function starterProject() {
    const p = {
      version: 1, id: uid('proj'), title: 'Untitled Frozen Session',
      bpm: 140, key: 2, mode: 'minor', bars: 4, swing: 0,
      author: 'Aries Drake Hilton (Frozen In Flames)',
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      tracks: [],
      patternBars: 4, arrangementBars: 8, playMode: 'pattern',
      patterns: [], playlist: [], scenes: [], activePatternId: null,
      buses: [
        { id: 'bus-drums', name: 'Drums Bus', volume: 0.9, pan: 0, mute: false, fx: defaultFx(), plugins: [] },
        { id: 'bus-vocal', name: 'Vocal Bus', volume: 0.9, pan: 0, mute: false, fx: defaultFx(), plugins: [] },
      ],
      latencyMs: 0,
    };
    const drums = makeTrack('drums', '808 Drums');
    const bass = makeTrack('bass', '808 Bass');
    const keys = makeTrack('keys', 'Keys');
    const vocal = makeTrack('audio', 'Vocal');
    const marxo = makeTrack('marxophone', 'Marxophone');
    marxo.notes = [0, 8, 16, 24, 32, 40, 48, 56].map((step, i) => ({
      step, midi: 62 + [0, 3, 7, 10, 7, 3, 0, -2][i], len: 6, vel: 0.7,
    }));
    applyGenrePattern(p, drums, bass, keys, 'rage trap', 7);
    drums.busId = 'bus-drums'; bass.busId = 'bus-drums';
    vocal.busId = 'bus-vocal'; vocal.sends = { reverb: 0.25, delay: 0.1 };
    p.tracks = [drums, bass, keys, marxo, vocal];
    const pat = snapshotPattern(p, 'Pattern A');
    p.patterns = [pat];
    p.activePatternId = pat.id;
    p.playlist = [{ id: uid('place'), patternId: pat.id, startBar: 0, bars: 8 }];
    p.scenes = [{ id: uid('scene'), name: 'Scene A', patternId: pat.id }];
    return p;
  }

  // ---- Generative starters (Text-to-MIDI + VariTheory) --------------------
  const GENRES = {
    'rage trap': { bpm: 140, mode: 'minor', kick: [0, 10], snare: [8], hatDensity: 0.85, bassRoot: true },
    'boom bap': { bpm: 90, mode: 'dorian', kick: [0, 7, 10], snare: [4, 12], hatDensity: 0.5, bassRoot: true },
    'house': { bpm: 124, mode: 'minor', kick: [0, 4, 8, 12], snare: [], hatDensity: 0.5, bassRoot: true },
    'drill': { bpm: 142, mode: 'minor', kick: [0, 6, 10], snare: [8], hatDensity: 0.7, bassRoot: true },
    'lofi': { bpm: 76, mode: 'major', kick: [0, 10], snare: [4, 12], hatDensity: 0.4, bassRoot: false },
    'emo rap': { bpm: 96, mode: 'minor', kick: [0, 8, 10], snare: [4, 12], hatDensity: 0.65, bassRoot: true },
    'afrobeats': { bpm: 104, mode: 'major', kick: [0, 6, 8], snare: [4, 12], hatDensity: 0.6, bassRoot: false },
    'techno': { bpm: 130, mode: 'phrygian', kick: [0, 4, 8, 12], snare: [], hatDensity: 0.75, bassRoot: true },
  };

  function genreFromPrompt(prompt) {
    const s = String(prompt || '').toLowerCase();
    for (const g of Object.keys(GENRES)) if (s.includes(g)) return g;
    if (/trap|808|rage|crunk/.test(s)) return 'rage trap';
    if (/boom|bap|90s|old school/.test(s)) return 'boom bap';
    if (/house|club|dance/.test(s)) return 'house';
    if (/drill/.test(s)) return 'drill';
    if (/lo-?fi|chill|study/.test(s)) return 'lofi';
    if (/emo|guitar|sad/.test(s)) return 'emo rap';
    if (/afro/.test(s)) return 'afrobeats';
    if (/techno|rave/.test(s)) return 'techno';
    return 'rage trap';
  }

  // Chord progression from scale degrees; returns array per bar of midi chord tones.
  function progression(key, mode, seed) {
    const scale = SCALES[mode] || SCALES.minor;
    const rand = rng(seed || 1);
    const pools = [[0, 5, 3, 6], [0, 3, 5, 4], [5, 3, 0, 4], [0, 6, 5, 4]];
    const degrees = pools[Math.floor(rand() * pools.length)];
    return degrees.map((d) => {
      const root = 48 + key + scale[d % 7] + (d >= 7 ? 12 : 0);
      const third = 48 + key + scale[(d + 2) % 7] + (d + 2 >= 7 ? 12 : 0);
      const fifth = 48 + key + scale[(d + 4) % 7] + (d + 4 >= 7 ? 12 : 0);
      return { degree: d, root, notes: [root, third, fifth] };
    });
  }

  function applyGenrePattern(project, drums, bass, keys, genreName, seed) {
    const g = GENRES[genreName] || GENRES['rage trap'];
    const rand = rng(seedFromString(genreName) + (seed || 0));
    project.bpm = g.bpm; project.mode = g.mode;
    for (const v of DRUM_VOICES) drums.pattern[v] = emptySteps(project.bars);
    for (let bar = 0; bar < project.bars; bar++) {
      const o = bar * 16;
      for (const s of g.kick) drums.pattern.kick[o + s] = 1;
      for (const s of g.snare) drums.pattern.snare[o + s] = 1;
      if (genreName === 'house' || genreName === 'techno') {
        for (const s of [4, 12]) drums.pattern.clap[o + s] = 1;
        for (const s of [2, 6, 10, 14]) drums.pattern.openHat[o + s] = 1;
      }
      for (let s = 0; s < 16; s++) {
        if (rand() < g.hatDensity && s % 2 === 0) drums.pattern.hat[o + s] = s % 4 === 2 ? 0.7 : 1;
        else if (rand() < g.hatDensity * 0.35) drums.pattern.hat[o + s] = 0.45;
      }
      if (bar === project.bars - 1) { drums.pattern.tom[o + 14] = 1; drums.pattern.rim[o + 15] = 0.8; }
    }
    const prog = progression(project.key, project.mode, seed || 3);
    bass.notes = []; keys.notes = [];
    prog.forEach((chord, bar) => {
      const o = bar * 16;
      const rootMidi = chord.root - 12;
      bass.notes.push({ step: o, midi: rootMidi, len: 6, vel: 1 });
      bass.notes.push({ step: o + 10, midi: rootMidi, len: 3, vel: 0.9 });
      if (rand() < 0.7) bass.notes.push({ step: o + 14, midi: rootMidi + 7, len: 2, vel: 0.7 });
      for (const n of chord.notes) keys.notes.push({ step: o, midi: n + 12, len: 14, vel: 0.55 });
    });
    project.progression = prog.map((c) => c.degree);
    return project;
  }

  // ---- Quantize / time-stretch math (Aries cover method) ------------------
  function stepDuration(bpm) { return 60 / bpm / 4; } // 16th note
  function quantizeStep(seconds, bpm) { return Math.round(seconds / stepDuration(bpm)); }
  // Rate needed to fit a clip of `clipSeconds` into `bars` bars at bpm.
  function fitRate(clipSeconds, bars, bpm) {
    const target = bars * 16 * stepDuration(bpm);
    return clipSeconds / target; // playbackRate >1 = faster/shorter
  }
  function trimSilence(samples, threshold) {
    const th = threshold == null ? 0.01 : threshold;
    let start = 0, end = samples.length;
    while (start < end && Math.abs(samples[start]) < th) start++;
    while (end > start && Math.abs(samples[end - 1]) < th) end--;
    return { start, end };
  }

  // ---- Royalty math: percentage split, no recoupment, no debt -------------
  function royaltySplit(gross, splits) {
    const totalPct = splits.reduce((a, s) => a + s.pct, 0);
    if (totalPct > 100.0001) throw new Error('Splits exceed 100%');
    return splits.map((s) => ({
      name: s.name, pct: s.pct,
      amount: Math.round(gross * s.pct) / 100,
      recoupment: 0, debt: 0,
    }));
  }

  // ---- Provenance ----------------------------------------------------------
  function canonical(obj) {
    if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
    if (Array.isArray(obj)) return '[' + obj.map(canonical).join(',') + ']';
    return '{' + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ':' + canonical(obj[k])).join(',') + '}';
  }
  function fnv1a(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return ('0000000' + (h >>> 0).toString(16)).slice(-8);
  }
  function provenancePacket(project, previousHash) {
    const body = {
      title: project.title, author: project.author, bpm: project.bpm,
      key: NOTE_NAMES[project.key], mode: project.mode,
      tracks: project.tracks.map((t) => ({ name: t.name, type: t.type })),
      createdAt: project.createdAt, publishedAt: new Date().toISOString(),
      previousHash: previousHash || 'genesis',
    };
    body.hash = fnv1a(canonical(body));
    return body;
  }

  // ---- MIDI export (Standard MIDI File, format 1) --------------------------
  function vlq(n) {
    const bytes = [n & 0x7f]; n >>= 7;
    while (n > 0) { bytes.unshift((n & 0x7f) | 0x80); n >>= 7; }
    return bytes;
  }
  const DRUM_MIDI = { kick: 36, snare: 38, clap: 39, hat: 42, openHat: 46, tom: 45, rim: 37, shaker: 70 };
  function exportMidi(project) {
    const ppq = 480, stepTicks = ppq / 4;
    const tracksBytes = [];
    // Tempo track
    const usPerBeat = Math.round(60000000 / project.bpm);
    tracksBytes.push([0, 0xff, 0x51, 0x03, (usPerBeat >> 16) & 255, (usPerBeat >> 8) & 255, usPerBeat & 255, 0, 0xff, 0x2f, 0]);
    project.tracks.forEach((t, ti) => {
      const events = []; // {tick, bytes}
      const channel = t.type === 'drums' ? 9 : ti % 16 === 9 ? 8 : ti % 16;
      if (t.type === 'drums') {
        for (const v of DRUM_VOICES) {
          (t.pattern[v] || []).forEach((vel, step) => {
            if (!vel) return;
            const tick = step * stepTicks;
            events.push({ tick, bytes: [0x90 | channel, DRUM_MIDI[v], Math.round(vel * 110)] });
            events.push({ tick: tick + stepTicks - 10, bytes: [0x80 | channel, DRUM_MIDI[v], 0] });
          });
        }
      } else if (t.notes) {
        for (const n of t.notes) {
          const tick = n.step * stepTicks;
          events.push({ tick, bytes: [0x90 | channel, n.midi, Math.round((n.vel || 0.8) * 110)] });
          events.push({ tick: tick + n.len * stepTicks - 10, bytes: [0x80 | channel, n.midi, 0] });
        }
      }
      events.sort((a, b) => a.tick - b.tick);
      const bytes = [];
      const nameBytes = Array.from(t.name).map((c) => c.charCodeAt(0) & 127);
      bytes.push(0, 0xff, 0x03, nameBytes.length, ...nameBytes);
      let last = 0;
      for (const e of events) { bytes.push(...vlq(e.tick - last), ...e.bytes); last = e.tick; }
      bytes.push(0, 0xff, 0x2f, 0);
      tracksBytes.push(bytes);
    });
    const out = [];
    const push32 = (n) => out.push((n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255);
    const push16 = (n) => out.push((n >> 8) & 255, n & 255);
    out.push(0x4d, 0x54, 0x68, 0x64); push32(6); push16(1); push16(tracksBytes.length); push16(ppq);
    for (const tb of tracksBytes) { out.push(0x4d, 0x54, 0x72, 0x6b); push32(tb.length); out.push(...tb); }
    return new Uint8Array(out);
  }

  // ---- Serialization / share links -----------------------------------------
  function serializeProject(project) {
    const copy = JSON.parse(JSON.stringify(project));
    for (const t of copy.tracks) {
      if (t.clips) t.clips = t.clips.map((c) => ({ id: c.id, name: c.name, startStep: c.startStep, rate: c.rate, duration: c.duration, blobKey: c.blobKey || null, warpBars: c.warpBars || 0, offset: c.offset || 0 }));
    }
    return copy;
  }
  function shareEncode(project) {
    const json = JSON.stringify(serializeProject(project));
    const b64 = (typeof Buffer !== 'undefined')
      ? Buffer.from(json, 'utf8').toString('base64')
      : btoa(unescape(encodeURIComponent(json)));
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function shareDecode(str) {
    const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
    const json = (typeof Buffer !== 'undefined')
      ? Buffer.from(b64, 'base64').toString('utf8')
      : decodeURIComponent(escape(atob(b64)));
    return JSON.parse(json);
  }

  // ---- Mix analysis (fif-ears style, measured values only) -----------------
  function analyzeSamples(samples, sampleRate) {
    let peak = 0, sumSq = 0;
    for (let i = 0; i < samples.length; i++) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
      sumSq += samples[i] * samples[i];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
    const db = (x) => (x <= 0 ? -Infinity : 20 * Math.log10(x));
    // crude spectral balance via zero-crossing + one-pole band energies
    let low = 0, prevLow = 0, crossings = 0;
    const alpha = 1 - Math.exp(-2 * Math.PI * 250 / sampleRate);
    for (let i = 0; i < samples.length; i++) {
      prevLow += alpha * (samples[i] - prevLow);
      low += prevLow * prevLow;
      if (i > 0 && (samples[i] >= 0) !== (samples[i - 1] >= 0)) crossings++;
    }
    const lowRatio = sumSq > 0 ? low / sumSq : 0;
    const suggestions = [];
    if (db(peak) > -0.3) suggestions.push('Peak is at the ceiling: pull the master down 1 dB before export.');
    if (db(rms) < -20) suggestions.push('Mix is quiet (RMS below -20 dBFS): raise track levels or master gain.');
    if (db(rms) > -8) suggestions.push('Mix is very dense (RMS above -8 dBFS): check for clipping and listener fatigue.');
    if (lowRatio > 0.75) suggestions.push('Low end dominates the energy: consider a gentle low shelf cut or shorter 808 tails.');
    if (lowRatio < 0.15) suggestions.push('Little low-frequency energy: the 808/kick may be underpowered for this genre.');
    if (!suggestions.length) suggestions.push('Levels and balance sit in a healthy range by these measures.');
    return {
      peakDb: Math.round(db(peak) * 10) / 10,
      rmsDb: Math.round(db(rms) * 10) / 10,
      crestDb: Math.round((db(peak) - db(rms)) * 10) / 10,
      lowRatio: Math.round(lowRatio * 100) / 100,
      zeroCrossRate: Math.round(crossings / Math.max(1, samples.length / sampleRate)),
      suggestions,
    };
  }

  // Beatbox onset -> drum pattern: energy onsets classified by band ratio.
  function beatboxToPattern(samples, sampleRate, bpm, bars) {
    const pattern = {};
    for (const v of DRUM_VOICES) pattern[v] = emptySteps(bars);
    const hop = Math.floor(sampleRate * 0.01);
    const energies = [];
    for (let i = 0; i + hop < samples.length; i += hop) {
      let e = 0, low = 0, prev = 0;
      const alpha = 1 - Math.exp(-2 * Math.PI * 300 / sampleRate);
      for (let j = i; j < i + hop; j++) {
        e += samples[j] * samples[j];
        prev += alpha * (samples[j] - prev);
        low += prev * prev;
      }
      energies.push({ e: e / hop, lowRatio: e > 0 ? low / e : 0 });
    }
    const maxE = Math.max(...energies.map((x) => x.e), 1e-9);
    let lastOnset = -10;
    energies.forEach((frame, idx) => {
      const prevE = idx > 0 ? energies[idx - 1].e : 0;
      if (frame.e > maxE * 0.08 && frame.e > prevE * 2.2 && idx - lastOnset > 6) {
        lastOnset = idx;
        const seconds = idx * 0.01;
        const step = quantizeStep(seconds, bpm) % (bars * 16);
        const voice = frame.lowRatio > 0.55 ? 'kick' : frame.lowRatio > 0.25 ? 'snare' : 'hat';
        pattern[voice][step] = clamp(Math.sqrt(frame.e / maxE), 0.3, 1);
      }
    });
    return pattern;
  }

  // ---- Phase 2: history ----------------------------------------------------
  function createHistory(limit) {
    return { past: [], future: [], limit: limit || 80 };
  }
  function historyPush(h, state) {
    h.past.push(JSON.stringify(state));
    if (h.past.length > h.limit) h.past.shift();
    h.future = [];
    return h;
  }
  function historyUndo(h, current) {
    if (!h.past.length) return null;
    h.future.push(JSON.stringify(current));
    return JSON.parse(h.past.pop());
  }
  function historyRedo(h, current) {
    if (!h.future.length) return null;
    h.past.push(JSON.stringify(current));
    return JSON.parse(h.future.pop());
  }

  // ---- Automation ----------------------------------------------------------
  function automationValue(points, step, fallback) {
    if (!points || !points.length) return fallback;
    const pts = points.slice().sort((a, b) => a.step - b.step);
    if (step <= pts[0].step) return pts[0].value;
    if (step >= pts[pts.length - 1].step) return pts[pts.length - 1].value;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if (step >= a.step && step <= b.step) {
        if (b.step === a.step) return b.value;
        const t = (step - a.step) / (b.step - a.step);
        return a.value + (b.value - a.value) * t;
      }
    }
    return fallback;
  }
  function setAutomationPoint(track, param, step, value) {
    if (!track.automation) track.automation = { volume: [], pan: [], saturation: [], reverb: [] };
    if (!track.automation[param]) track.automation[param] = [];
    const pts = track.automation[param];
    const existing = pts.find((p) => p.step === step);
    if (existing) existing.value = value; else pts.push({ step, value });
    pts.sort((a, b) => a.step - b.step);
    return pts;
  }

  // ---- Buses and sends -----------------------------------------------------
  function routeForTrack(project, track) {
    const bus = (project.buses || []).find((b) => b.id === track.busId);
    return {
      destination: bus ? bus.id : 'master',
      busName: bus ? bus.name : 'Master',
      sends: { reverb: (track.sends && track.sends.reverb) || 0, delay: (track.sends && track.sends.delay) || 0 },
    };
  }

  // ---- Takes and comping ---------------------------------------------------
  function compSegments(track) {
    const segments = [];
    for (const take of track.takes || []) {
      for (const region of take.regions || []) {
        if (!region.selected) continue;
        segments.push({
          takeId: take.id, blobKey: take.blobKey, name: take.name,
          startStep: region.startStep, endStep: region.endStep,
          offsetSteps: region.startStep - (take.startStep || 0),
          rate: take.rate || 1,
        });
      }
    }
    return segments.sort((a, b) => a.startStep - b.startStep);
  }
  function selectCompRegion(track, takeId, startStep, endStep) {
    for (const take of track.takes || []) {
      take.regions = (take.regions || []).filter((r) => r.endStep <= startStep || r.startStep >= endStep);
      if (take.id === takeId) take.regions.push({ startStep, endStep, selected: true });
    }
    return compSegments(track);
  }

  // ---- Latency -------------------------------------------------------------
  function latencyReport(ctxLike, manualMs) {
    const outputMs = ((ctxLike && (ctxLike.outputLatency || 0)) * 1000);
    const baseMs = ((ctxLike && (ctxLike.baseLatency || 0)) * 1000);
    const totalMs = outputMs + baseMs + (manualMs || 0);
    return { outputMs, baseMs, manualMs: manualMs || 0, totalMs };
  }
  function latencyOffsetSteps(totalMs, bpm) {
    return Math.round((totalMs / 1000) / stepDuration(bpm));
  }
  function compensatedStartStep(startStep, totalMs, bpm) {
    return Math.max(0, startStep - latencyOffsetSteps(totalMs, bpm));
  }

  // ---- Warp ----------------------------------------------------------------
  function warpRateForBars(clipSeconds, bars, bpm) { return fitRate(clipSeconds, bars, bpm); }
  function warpedDuration(clipSeconds, rate) { return clipSeconds / (rate || 1); }

  // ---- Patterns, playlist, session ----------------------------------------
  function snapshotPattern(project, name) {
    const drums = project.tracks.find((t) => t.type === 'drums');
    const notesByType = {};
    for (const t of project.tracks) if (t.notes) notesByType[t.type] = JSON.parse(JSON.stringify(t.notes));
    return {
      id: uid('pat'), name: name || 'Pattern',
      bars: project.patternBars || project.bars || 4,
      drums: drums ? JSON.parse(JSON.stringify(drums.pattern)) : {},
      notesByType,
    };
  }
  function applyPattern(project, pattern) {
    if (!pattern) return project;
    project.patternBars = pattern.bars;
    project.bars = pattern.bars;
    for (const t of project.tracks) {
      if (t.type === 'drums' && pattern.drums) t.pattern = JSON.parse(JSON.stringify(pattern.drums));
      if (t.notes && pattern.notesByType && pattern.notesByType[t.type]) {
        t.notes = JSON.parse(JSON.stringify(pattern.notesByType[t.type]));
      }
    }
    project.activePatternId = pattern.id;
    return project;
  }
  function resizePatternData(project, bars) {
    const steps = bars * 16;
    project.patternBars = bars; project.bars = bars;
    for (const t of project.tracks) {
      if (t.pattern) for (const v of DRUM_VOICES) {
        const old = t.pattern[v] || [];
        t.pattern[v] = Array.from({ length: steps }, (_, i) => old[i % Math.max(1, old.length)] || 0);
        if (bars < 4) t.pattern[v] = old.slice(0, steps).concat(emptySteps(0)).slice(0, steps);
        while (t.pattern[v].length < steps) t.pattern[v].push(0);
      }
      if (t.notes) t.notes = t.notes.filter((n) => n.step < steps);
    }
    const active = (project.patterns || []).find((p) => p.id === project.activePatternId);
    if (active) Object.assign(active, snapshotPattern(project, active.name), { id: active.id });
    return project;
  }
  function patternAtBar(project, bar) {
    if (project.playMode === 'arrangement') {
      const place = (project.playlist || []).find((pl) => bar >= pl.startBar && bar < pl.startBar + pl.bars);
      if (place) return (project.patterns || []).find((p) => p.id === place.patternId) || null;
      return null;
    }
    return (project.patterns || []).find((p) => p.id === project.activePatternId) || null;
  }
  function patternStepData(project, absoluteStep) {
    const bar = Math.floor(absoluteStep / 16);
    const pattern = patternAtBar(project, bar);
    if (!pattern) return null;
    const localStep = absoluteStep % (pattern.bars * 16);
    return { pattern, localStep };
  }

  // ---- Piano roll tools ----------------------------------------------------
  function ghostNotes(project, track) {
    const ghosts = [];
    for (const t of project.tracks) {
      if (t.id === track.id || !t.notes) continue;
      for (const n of t.notes) ghosts.push({ step: n.step, midi: n.midi, len: n.len, from: t.name });
    }
    return ghosts;
  }
  function chordNotes(key, mode, rootDegree, octave, kind) {
    const scale = SCALES[mode] || SCALES.minor;
    const base = 12 * ((octave == null ? 4 : octave) + 1) + key;
    const deg = (d) => base + scale[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
    const kinds = {
      triad: [0, 2, 4], seventh: [0, 2, 4, 6], ninth: [0, 2, 4, 6, 8],
      sus: [0, 3, 4], power: [0, 4, 7],
    };
    return (kinds[kind] || kinds.triad).map((d) => deg(rootDegree + d));
  }
  function stampChord(track, step, midis, len, vel) {
    for (const midi of midis) {
      if (!track.notes.some((n) => n.step === step && n.midi === midi)) {
        track.notes.push({ step, midi, len: len || 8, vel: vel == null ? 0.8 : vel });
      }
    }
    return track.notes;
  }
  function setNoteVelocity(track, step, midi, vel) {
    const n = track.notes.find((x) => x.step === step && x.midi === midi);
    if (n) n.vel = clamp(vel, 0.05, 1);
    return n || null;
  }
  function addSlideNote(track, step, midi, slideTo, len, vel) {
    const note = { step, midi, slideTo, len: len || 8, vel: vel == null ? 0.85 : vel };
    track.notes.push(note);
    return note;
  }

  // ---- Plugin registry -----------------------------------------------------
  const PLUGIN_TYPES = {
    gain: { label: 'Gain', params: { gain: 1 } },
    eq3: { label: 'Three-Band EQ', params: { low: 0, mid: 0, high: 0 } },
    compressor: { label: 'Compressor', params: { amount: 0.4 } },
    saturation: { label: 'Saturation', params: { drive: 0.3 } },
    filter: { label: 'Filter', params: { cutoff: 8000, resonance: 0.7 } },
    doubler: { label: 'Doubler', params: { amount: 0.3 } },
    delay: { label: 'Delay', params: { amount: 0.25, time: 0.375 } },
    reverb: { label: 'Reverb', params: { amount: 0.3 } },
    freeze: { label: 'Freeze Sustain', params: { amount: 0.35 } },
    flame: { label: 'Flame Saturation', params: { heat: 0.4, model: 0 } },
    spectralFreeze: { label: 'Spectral Freeze', params: { amount: 0.5, freeze: 1 } },
    pitch: { label: 'Pitch Correction + Doubling', params: { amount: 0.6, double: 0.35, target: 60 } },
  };
  function makePlugin(type) {
    const def = PLUGIN_TYPES[type];
    if (!def) throw new Error('Unknown plugin type: ' + type);
    return { id: uid('plug'), type, bypass: false, params: Object.assign({}, def.params) };
  }
  function movePlugin(list, id, dir) {
    const i = list.findIndex((p) => p.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return list;
    const tmp = list[i]; list[i] = list[j]; list[j] = tmp;
    return list;
  }

  // ---- Distribution package ------------------------------------------------
  function distributionPackage(project, splits, provenance) {
    const totalPct = (splits || []).reduce((a, s) => a + s.pct, 0);
    return {
      kind: 'frozen-in-flames-distribution-package',
      version: 1,
      title: project.title,
      author: project.author,
      bpm: project.bpm, key: NOTE_NAMES[project.key], mode: project.mode,
      splits: splits || [], splitsTotalPct: totalPct,
      recoupment: 0, debt: 0,
      provenance: provenance || null,
      project: serializeProject(project),
      createdAt: new Date().toISOString(),
      deliveryNote: 'Package ready for delivery intake. Store delivery itself requires distributor credentials held by the artist.',
    };
  }


  // ---- Flame saturation curves (four models) ------------------------------
  const FLAME_MODELS = ['ember', 'blaze', 'inferno', 'cinder'];
  function flameShape(model, x, bias) {
    const b = bias == null ? 0.12 : bias;
    const name = typeof model === 'number' ? FLAME_MODELS[clamp(model | 0, 0, 3)] : model;
    if (name === 'blaze') { const a = Math.abs(x); return x / Math.cbrt(1 + a * a * a); }
    if (name === 'inferno') return Math.sin(x);
    if (name === 'cinder') { const t = Math.tanh(1.5 * x); return 0.55 * t + 0.75 * Math.abs(t); }
    return Math.tanh(x + b) - Math.tanh(b);
  }
  function flameCurve(model, heat) {
    const curve = new Float32Array(512);
    const drive = 1 + clamp(heat || 0, 0, 1) * 8;
    for (let i = 0; i < 512; i++) {
      const x = i / 256 - 1;
      const shaped = flameShape(model, x * drive);
      curve[i] = clamp(x * (1 - (heat || 0)) + shaped * (heat || 0), -1, 1);
    }
    return curve;
  }

  // ---- Microtonal tunings --------------------------------------------------
  const TUNINGS = {
    edo12: '12-EDO (standard)', edo19: '19-EDO', edo24: '24-EDO (quarter-tone)',
    edo31: '31-EDO', just: 'Just intonation (5-limit)', pythagorean: 'Pythagorean',
  };
  const JUST_RATIOS = [1, 16/15, 9/8, 6/5, 5/4, 4/3, 45/32, 3/2, 8/5, 5/3, 9/5, 15/8];
  const PYTH_RATIOS = [1, 256/243, 9/8, 32/27, 81/64, 4/3, 729/512, 3/2, 128/81, 27/16, 16/9, 243/128];
  const C4_HZ = 440 * Math.pow(2, -9 / 12);
  function freqForNote(midi, system, cents) {
    const m = Math.round(midi);
    let f;
    if (system === 'edo19') f = C4_HZ * Math.pow(2, Math.round((m - 60) * 19 / 12) / 19);
    else if (system === 'edo24') f = C4_HZ * Math.pow(2, (m - 60) * 2 / 24);
    else if (system === 'edo31') f = C4_HZ * Math.pow(2, Math.round((m - 60) * 31 / 12) / 31);
    else if (system === 'just' || system === 'pythagorean') {
      const ratios = system === 'just' ? JUST_RATIOS : PYTH_RATIOS;
      const idx = ((m - 60) % 12 + 12) % 12;
      f = C4_HZ * ratios[idx] * Math.pow(2, Math.floor((m - 60) / 12));
    } else f = midiToFreq(m);
    return cents ? f * Math.pow(2, cents / 1200) : f;
  }
  function tubeCurve(points, drive) {
    const n = points || 1024, k = drive == null ? 2.5 : drive;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; curve[i] = (1 + k) * x / (1 + k * Math.abs(x)); }
    return curve;
  }
  function bounceVelocity(count) { return 0.75 + 0.15 * Math.sin(count * 0.8); }

  // ---- Service-share royalty ledger math (cents, exact) --------------------
  const SERVICE_RATE_BPS = 1500; // 15 percent service share
  function serviceSplitCents(grossCents, rateBps) {
    const rate = rateBps == null ? SERVICE_RATE_BPS : rateBps;
    if (!Number.isInteger(grossCents) || grossCents < 0) throw new Error('gross earnings cannot be negative');
    if (!Number.isInteger(rate) || rate < 1000 || rate > 2000) throw new Error('service rate outside the founding band (10 to 20 percent)');
    const poolCents = Math.floor((grossCents * rate + 5000) / 10000);
    return { grossCents, poolCents, artistCents: grossCents - poolCents, recoupmentCents: 0, debtCents: 0 };
  }
  function ledgerBalance(earnings, withdrawals) {
    const earned = (earnings || []).reduce((a, e) => a + (e.artistCents || e.artist_cents || 0), 0);
    const drawn = (withdrawals || []).reduce((a, w) => a + (w.amountCents || w.amount_cents || 0), 0);
    return Math.max(0, earned - drawn);
  }
  function withdrawalAllowed(balanceCents, amountCents) {
    return Number.isInteger(amountCents) && amountCents > 0 && amountCents <= balanceCents;
  }
  function formatCents(cents) {
    const sign = cents < 0 ? '-' : '';
    const abs = Math.abs(Math.trunc(cents));
    return sign + '$' + Math.floor(abs / 100) + '.' + String(abs % 100).padStart(2, '0');
  }

  // ---- TTS emotion: speaking-speed mapping, labeled honestly ---------------
  const TTS_EMOTIONS = {
    neutral: { label: 'Neutral', speed: 1.0 }, warm: { label: 'Warm', speed: 0.94 },
    firm: { label: 'Firm', speed: 1.04 }, excited: { label: 'Excited', speed: 1.14 },
    whisper: { label: 'Whisper pace', speed: 0.88 }, angry: { label: 'Angry pace', speed: 1.1 },
  };
  function emotionSpeed(emotion, baseSpeed) {
    const e = TTS_EMOTIONS[emotion] || TTS_EMOTIONS.neutral;
    return clamp((baseSpeed || 1) * e.speed, 0.5, 1.8);
  }

  // ---- Feed search / artist filter -----------------------------------------
  function songSearchText(song) {
    return [song.title, song.author, song.handle, song.key, song.mode]
      .filter(Boolean).join(' ').toLowerCase();
  }
  function filterFeed(feed, query, artist) {
    const q = String(query || '').trim().toLowerCase();
    const a = String(artist || '').trim().toLowerCase().replace(/^@/, '');
    return (feed || []).filter((song) => {
      if (a && String(song.handle || song.author || '').toLowerCase().replace(/^@/, '') !== a) return false;
      if (q && !songSearchText(song).includes(q)) return false;
      return true;
    });
  }

  // ---- Migration -----------------------------------------------------------
  function normalizeProject(p) {
    p.version = 2;
    p.patternBars = p.patternBars || p.bars || 4;
    p.bars = p.patternBars;
    p.arrangementBars = p.arrangementBars || 8;
    p.playMode = p.playMode || 'pattern';
    p.buses = p.buses || [];
    p.patterns = p.patterns || [];
    p.playlist = p.playlist || [];
    p.scenes = p.scenes || [];
    p.latencyMs = p.latencyMs || 0;
    for (const t of p.tracks || []) {
      t.busId = t.busId || 'master';
      t.sends = t.sends || { reverb: 0, delay: 0 };
      t.automation = t.automation || { volume: [], pan: [], saturation: [], reverb: [] };
      t.plugins = t.plugins || [];
      t.takes = t.takes || [];
      if (t.type === 'marxophone' || t.notes) { t.tuning = t.tuning || 'edo12'; t.cents = t.cents || 0; }
      t.fx = Object.assign(defaultFx(), t.fx || {});
    }
    if (!p.patterns.length && p.tracks && p.tracks.length) {
      const pat = snapshotPattern(p, 'Pattern A');
      p.patterns = [pat]; p.activePatternId = pat.id;
      p.playlist = [{ id: uid('place'), patternId: pat.id, startBar: 0, bars: p.arrangementBars }];
      p.scenes = [{ id: uid('scene'), name: 'Scene A', patternId: pat.id }];
    }
    return p;
  }


  return {
    NOTE_NAMES, SCALES, DRUM_VOICES, DRUM_MIDI, GENRES, VOCAL_PRESETS,
    midiToFreq, freqToMidi, noteName, clamp, rng, seedFromString, uid,
    emptySteps, makeTrack, defaultFx, starterProject,
    genreFromPrompt, progression, applyGenrePattern,
    stepDuration, quantizeStep, fitRate, trimSilence,
    royaltySplit, canonical, fnv1a, provenancePacket,
    exportMidi, serializeProject, shareEncode, shareDecode,
    analyzeSamples, beatboxToPattern,
    createHistory, historyPush, historyUndo, historyRedo,
    automationValue, setAutomationPoint, routeForTrack,
    compSegments, selectCompRegion,
    latencyReport, latencyOffsetSteps, compensatedStartStep,
    warpRateForBars, warpedDuration,
    snapshotPattern, applyPattern, resizePatternData, patternAtBar, patternStepData,
    ghostNotes, chordNotes, stampChord, setNoteVelocity, addSlideNote,
    PLUGIN_TYPES, makePlugin, movePlugin,
    FLAME_MODELS, flameShape, flameCurve, TUNINGS, freqForNote, tubeCurve, bounceVelocity,
    SERVICE_RATE_BPS, serviceSplitCents, ledgerBalance, withdrawalAllowed, formatCents,
    TTS_EMOTIONS, emotionSpeed, songSearchText, filterFeed,
    distributionPackage, normalizeProject,
  };
});
