'use strict';
const assert = require('assert');
const C = require('../js/core.js');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

test('starter project has drums/bass/keys/vocal and a pattern', () => {
  const p = C.starterProject();
  assert.strictEqual(p.tracks.length, 4);
  assert.ok(p.tracks[0].pattern.kick.some((v) => v > 0));
  assert.ok(p.tracks[1].notes.length > 0);
});

test('genre prompt routing', () => {
  assert.strictEqual(C.genreFromPrompt('dark rage trap 808s'), 'rage trap');
  assert.strictEqual(C.genreFromPrompt('90s boom bap loop'), 'boom bap');
  assert.strictEqual(C.genreFromPrompt('sad emo guitar rap'), 'emo rap');
});

test('progression stays in scale', () => {
  const prog = C.progression(2, 'minor', 5);
  assert.strictEqual(prog.length, 4);
  const scalePcs = C.SCALES.minor.map((s) => (2 + s) % 12);
  for (const chord of prog) for (const n of chord.notes) assert.ok(scalePcs.includes(n % 12), 'note in scale');
});

test('quantize and fit-rate math', () => {
  assert.strictEqual(C.stepDuration(120), 0.125);
  assert.strictEqual(C.quantizeStep(0.51, 120), 4);
  // 4 seconds into 2 bars at 120bpm (target 4s) -> rate 1
  assert.ok(Math.abs(C.fitRate(4, 2, 120) - 1) < 1e-9);
  // 8 second clip into 2 bars at 120 -> rate 2 (play twice as fast)
  assert.ok(Math.abs(C.fitRate(8, 2, 120) - 2) < 1e-9);
});

test('trim silence finds bounds', () => {
  const s = new Float32Array([0, 0, 0.5, -0.5, 0, 0]);
  assert.deepStrictEqual(C.trimSilence(s, 0.01), { start: 2, end: 4 });
});

test('royalty split: percentage, zero recoupment, zero debt', () => {
  const out = C.royaltySplit(1000, [{ name: 'Artist', pct: 80 }, { name: 'Label', pct: 20 }]);
  assert.strictEqual(out[0].amount, 800);
  assert.strictEqual(out[1].amount, 200);
  assert.strictEqual(out[0].recoupment, 0);
  assert.strictEqual(out[0].debt, 0);
  assert.throws(() => C.royaltySplit(100, [{ name: 'A', pct: 70 }, { name: 'B', pct: 40 }]));
});

test('provenance hash is stable and chained', () => {
  const p = C.starterProject();
  const a = C.provenancePacket(p, 'genesis');
  const b = C.provenancePacket(p, a.hash);
  assert.strictEqual(b.previousHash, a.hash);
  assert.ok(/^[0-9a-f]{8}$/.test(a.hash));
});

test('MIDI export has header, tempo, and drum notes', () => {
  const p = C.starterProject();
  const bytes = C.exportMidi(p);
  assert.strictEqual(String.fromCharCode(...bytes.slice(0, 4)), 'MThd');
  assert.ok(bytes.length > 200);
  assert.ok(bytes.includes(36), 'kick note present');
});

test('share link round-trips project', () => {
  const p = C.starterProject();
  p.title = 'Frozen Test — Ünïcode';
  const decoded = C.shareDecode(C.shareEncode(p));
  assert.strictEqual(decoded.title, p.title);
  assert.strictEqual(decoded.tracks.length, 4);
});

test('analysis measures peak/RMS and suggests from values', () => {
  const sr = 44100;
  const s = new Float32Array(sr);
  for (let i = 0; i < sr; i++) s[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / sr);
  const a = C.analyzeSamples(s, sr);
  assert.ok(Math.abs(a.peakDb - -6) < 0.2);
  assert.ok(Math.abs(a.rmsDb - -9) < 0.2);
  assert.ok(a.suggestions.length >= 1);
});

test('beatbox onsets become a drum pattern', () => {
  const sr = 44100, bpm = 120;
  const s = new Float32Array(sr * 2);
  // low thump at 0s, noise burst at 0.5s, thump at 1s
  for (let i = 0; i < 4000; i++) s[i] = 0.9 * Math.sin(2 * Math.PI * 80 * i / sr) * (1 - i / 4000);
  const rand = C.rng(9);
  for (let i = 0; i < 3000; i++) s[Math.floor(sr * 0.5) + i] = (rand() * 2 - 1) * 0.7 * (1 - i / 3000);
  for (let i = 0; i < 4000; i++) s[sr + i] = 0.9 * Math.sin(2 * Math.PI * 80 * i / sr) * (1 - i / 4000);
  const pat = C.beatboxToPattern(s, sr, bpm, 4);
  const hits = Object.values(pat).flat().filter((v) => v > 0).length;
  assert.ok(hits >= 2, 'at least two onsets mapped, got ' + hits);
});

console.log('\n' + passed + ' tests passed');
