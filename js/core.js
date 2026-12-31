// Frozen In Flames Studio One — core logic (pure, testable in Node and browser)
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
      color: { drums: '#ff7847', bass: '#47c2ff', keys: '#b78bff', audio: '#5ee0a0', tts: '#ffd166' }[type] || '#cccccc',
      fx: defaultFx(),
    };
    if (type === 'drums') {
      t.pattern = {};
      for (const v of DRUM_VOICES) t.pattern[v] = emptySteps(4);
    }
    if (type === 'bass' || type === 'keys') t.notes = []; // {step, midi, len, vel}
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
    };
    const drums = makeTrack('drums', '808 Drums');
    const bass = makeTrack('bass', '808 Bass');
    const keys = makeTrack('keys', 'Keys');
    const vocal = makeTrack('audio', 'Vocal');
    applyGenrePattern(p, drums, bass, keys, 'rage trap', 7);
    p.tracks = [drums, bass, keys, vocal];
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
      if (t.clips) t.clips = t.clips.map((c) => ({ id: c.id, name: c.name, startStep: c.startStep, rate: c.rate, duration: c.duration, blobKey: c.blobKey || null }));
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

  return {
    NOTE_NAMES, SCALES, DRUM_VOICES, DRUM_MIDI, GENRES, VOCAL_PRESETS,
    midiToFreq, freqToMidi, noteName, clamp, rng, seedFromString, uid,
    emptySteps, makeTrack, defaultFx, starterProject,
    genreFromPrompt, progression, applyGenrePattern,
    stepDuration, quantizeStep, fitRate, trimSilence,
    royaltySplit, canonical, fnv1a, provenancePacket,
    exportMidi, serializeProject, shareEncode, shareDecode,
    analyzeSamples, beatboxToPattern,
  };
});
