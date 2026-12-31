'use strict';
const assert = require('assert');
const path = require('path');
const C = require('../src/lib/core.ts').FIFCore;

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok -', name); }

test('starter project has drums/bass/keys/marxophone/vocal and a pattern', () => {
  const p = C.starterProject();
  assert.strictEqual(p.tracks.length, 5);
  assert.ok(p.tracks.some((t) => t.type === 'marxophone' && t.notes.length > 0));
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
  assert.strictEqual(decoded.tracks.length, 5);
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

// ---- Phase 2 ----
test('undo and redo history', () => {
  const h = C.createHistory(10);
  C.historyPush(h, { title: 'one' });
  C.historyPush(h, { title: 'two' });
  assert.strictEqual(C.historyUndo(h, { title: 'three' }).title, 'two');
  assert.strictEqual(C.historyUndo(h, { title: 'two' }).title, 'one');
  assert.strictEqual(C.historyRedo(h, { title: 'one' }).title, 'two');
  assert.strictEqual(C.historyRedo(h, { title: 'two' }).title, 'three');
});

test('automation interpolation', () => {
  const track = C.makeTrack('audio', 'Vocal');
  C.setAutomationPoint(track, 'volume', 0, 0.2);
  C.setAutomationPoint(track, 'volume', 16, 1);
  assert.ok(Math.abs(C.automationValue(track.automation.volume, 8, 0.8) - 0.6) < 1e-9);
  assert.strictEqual(C.automationValue(track.automation.volume, 64, 0.8), 1);
  assert.strictEqual(C.automationValue([], 8, 0.8), 0.8);
});

test('bus routing and sends model', () => {
  const p = C.starterProject();
  const vocal = p.tracks.find((t) => t.type === 'audio');
  const route = C.routeForTrack(p, vocal);
  assert.strictEqual(route.busName, 'Vocal Bus');
  assert.ok(route.sends.reverb > 0);
  const keys = p.tracks.find((t) => t.type === 'keys');
  assert.strictEqual(C.routeForTrack(p, keys).destination, 'master');
});

test('takes comp selection', () => {
  const track = C.makeTrack('audio', 'Vocal');
  track.takes = [
    { id: 't1', name: 'Take 1', blobKey: 'a', startStep: 0, rate: 1, regions: [{ startStep: 0, endStep: 32, selected: true }] },
    { id: 't2', name: 'Take 2', blobKey: 'b', startStep: 0, rate: 1, regions: [] },
  ];
  const segs = C.selectCompRegion(track, 't2', 16, 32);
  assert.strictEqual(segs.length, 1);
  assert.strictEqual(segs[0].takeId, 't2');
  assert.strictEqual(segs[0].offsetSteps, 16);
});

test('latency offset math', () => {
  const report = C.latencyReport({ outputLatency: 0.01, baseLatency: 0.005 }, 5);
  assert.ok(Math.abs(report.totalMs - 20) < 1e-9);
  // 20ms at 120bpm: step = 125ms, rounds to 0 steps; 200ms -> 2 steps (250ms grid, nearest)
  assert.strictEqual(C.latencyOffsetSteps(200, 120), 2);
  assert.strictEqual(C.compensatedStartStep(16, 200, 120), 14);
  assert.strictEqual(C.compensatedStartStep(1, 5000, 120), 0);
});

test('warp fit math', () => {
  assert.ok(Math.abs(C.warpRateForBars(8, 2, 120) - 2) < 1e-9);
  assert.strictEqual(C.warpedDuration(8, 2), 4);
});

test('patterns, playlist, session model', () => {
  const p = C.starterProject();
  assert.strictEqual(p.patterns.length, 1);
  assert.strictEqual(C.patternAtBar(p, 0).id, p.activePatternId);
  p.playMode = 'arrangement';
  assert.strictEqual(C.patternAtBar(p, 7).id, p.activePatternId);
  const data = C.patternStepData(p, 16 * 5 + 3);
  assert.strictEqual(data.localStep, 3 + 16 * 1); // wraps inside 4-bar pattern at bar 5 -> local bar 1
  C.resizePatternData(p, 2);
  assert.strictEqual(p.patternBars, 2);
  assert.strictEqual(p.tracks[0].pattern.kick.length, 32);
  C.resizePatternData(p, 8);
  assert.strictEqual(p.tracks[0].pattern.kick.length, 128);
});

test('piano tools: ghost, velocity, slide, chord stamp', () => {
  const p = C.starterProject();
  const keys = p.tracks.find((t) => t.type === 'keys');
  const bass = p.tracks.find((t) => t.type === 'bass');
  assert.ok(C.ghostNotes(p, keys).some((g) => g.from === bass.name));
  const chord = C.chordNotes(p.key, p.mode, 0, 4, 'seventh');
  assert.strictEqual(chord.length, 4);
  C.stampChord(keys, 32, chord, 8, 0.7);
  assert.ok(keys.notes.some((n) => n.step === 32 && n.midi === chord[0]));
  C.setNoteVelocity(keys, 32, chord[0], 0.4);
  assert.strictEqual(keys.notes.find((n) => n.step === 32 && n.midi === chord[0]).vel, 0.4);
  const slide = C.addSlideNote(bass, 0, 38, 41, 8, 0.9);
  assert.strictEqual(slide.slideTo, 41);
});

test('plugin registry order and bypass model', () => {
  const list = [C.makePlugin('eq3'), C.makePlugin('saturation'), C.makePlugin('delay')];
  C.movePlugin(list, list[2].id, -1);
  assert.strictEqual(list[1].type, 'delay');
  list[0].bypass = true;
  assert.ok(list[0].bypass);
  assert.throws(() => C.makePlugin('nope'));
});

test('distribution package carries splits and no debt', () => {
  const p = C.starterProject();
  const pkg = C.distributionPackage(p, [{ name: 'Artist', pct: 80 }, { name: 'Label', pct: 20 }], { hash: 'abc' });
  assert.strictEqual(pkg.splitsTotalPct, 100);
  assert.strictEqual(pkg.recoupment, 0);
  assert.strictEqual(pkg.debt, 0);
  assert.ok(pkg.deliveryNote.includes('credentials'));
});

test('normalize migrates phase 1 projects', () => {
  const old = {
    version: 1, id: 'x', title: 'Old', bpm: 120, key: 0, mode: 'minor', bars: 4,
    author: 'A', createdAt: '', updatedAt: '',
    tracks: [{ id: 't', type: 'audio', name: 'Vocal', volume: 0.8, pan: 0, mute: false, solo: false, fx: {}, clips: [] }],
  };
  const p = C.normalizeProject(old);
  assert.strictEqual(p.version, 2);
  assert.strictEqual(p.tracks[0].busId, 'master');
  assert.ok(Array.isArray(p.tracks[0].automation.volume));
  assert.strictEqual(p.patterns.length, 1);
});


// ---- Phase 3 ----
test('flame saturation curves: four models, bounded', () => {
  for (const model of C.FLAME_MODELS) {
    for (const x of [-2, -0.5, 0, 0.5, 2]) {
      const y = C.flameShape(model, x);
      assert.ok(Number.isFinite(y), model + ' finite');
    }
    assert.ok(Math.abs(C.flameShape(model, 0)) < 0.2, model + ' near zero at zero');
  }
  const curve = C.flameCurve('inferno', 0.6);
  assert.strictEqual(curve.length, 512);
  assert.ok(Math.max(...curve) <= 1 && Math.min(...curve) >= -1);
  const plug = C.makePlugin('flame');
  assert.strictEqual(plug.params.model, 0);
  assert.ok(C.makePlugin('spectralFreeze'));
  assert.ok(C.makePlugin('pitch'));
});

test('microtonal tunings', () => {
  assert.ok(Math.abs(C.freqForNote(69, 'edo12') - 440) < 1e-6);
  assert.ok(Math.abs(C.freqForNote(69, 'edo24') - 440) < 1e-6);
  // Just major third above C4 is 5/4, flatter than equal temperament.
  const justE = C.freqForNote(64, 'just');
  const edoE = C.freqForNote(64, 'edo12');
  assert.ok(justE < edoE);
  assert.ok(Math.abs(C.freqForNote(69, 'edo12', 100) / 440 - Math.pow(2, 1 / 12)) < 1e-9);
  assert.ok(C.TUNINGS.edo31);
  const tube = C.tubeCurve(64, 2.5);
  assert.ok(tube[0] >= -1 && tube[63] <= 1 && tube[32] > tube[31]);
  assert.ok(Math.abs(C.bounceVelocity(0) - 0.75) < 1e-9);
});

test('service-share ledger math: 15 percent, refusal, never negative', () => {
  const split = C.serviceSplitCents(10000);
  assert.strictEqual(split.poolCents, 1500);
  assert.strictEqual(split.artistCents, 8500);
  assert.strictEqual(split.recoupmentCents, 0);
  assert.strictEqual(split.debtCents, 0);
  assert.throws(() => C.serviceSplitCents(-5));
  assert.throws(() => C.serviceSplitCents(1000, 500));
  const balance = C.ledgerBalance([{ artistCents: 8500 }], [{ amountCents: 2000 }]);
  assert.strictEqual(balance, 6500);
  assert.ok(C.withdrawalAllowed(balance, 6500));
  assert.ok(!C.withdrawalAllowed(balance, 6501));
  assert.strictEqual(C.ledgerBalance([], [{ amountCents: 999 }]), 0);
  assert.strictEqual(C.formatCents(12345), '$123.45');
});

test('tts emotion maps to speaking pace only', () => {
  assert.strictEqual(C.emotionSpeed('neutral', 1), 1);
  assert.ok(C.emotionSpeed('excited', 1) > 1);
  assert.ok(C.emotionSpeed('whisper', 1) < 1);
  assert.strictEqual(C.emotionSpeed('unknown', 1), 1);
});

test('feed search and artist filter', () => {
  const feed = [
    { title: 'Gate Open', author: 'Aries Hilton', handle: 'aries', key: 'D', mode: 'minor' },
    { title: 'Frozen River', author: 'Other Artist', handle: 'other', key: 'C', mode: 'major' },
  ];
  assert.strictEqual(C.filterFeed(feed, 'gate', '').length, 1);
  assert.strictEqual(C.filterFeed(feed, '', '@aries').length, 1);
  assert.strictEqual(C.filterFeed(feed, 'frozen', 'aries').length, 0);
  assert.strictEqual(C.filterFeed(feed, '', '').length, 2);
});


test('visual mapping: pitch color, velocity size, gain intensity, flashing limiter', () => {
  const V = require('../src/lib/visuals.ts').FIFVisuals;
  const c = V.pitchColor(60); // middle C sits on the ice side
  assert.strictEqual(c.hue, 195);
  assert.notStrictEqual(V.pitchColor(61).hue, c.hue);
  assert.ok(V.pitchColor(84).light > V.pitchColor(36).light);
  assert.ok(V.velocityRadius(1) > V.velocityRadius(0.5));
  assert.ok(V.velocityRadius(0.5) > V.velocityRadius(0.1));
  assert.strictEqual(V.gainIntensity(0, 0).band, 'calm');
  assert.strictEqual(V.gainIntensity(0.12, 0.3).band, 'vivid');
  assert.strictEqual(V.gainIntensity(0.4, 0.95).band, 'full');
  assert.ok(V.gainIntensity(0.2, 0.5).intensity > V.gainIntensity(0.05, 0.15).intensity);
  // disable-flashing caps rate and ceiling hard
  assert.ok(V.flashingLimiter(0, 1, 0.016, true) <= 0.01);
  assert.ok(V.flashingLimiter(0.9, 1, 1, true) <= 0.62);
  assert.ok(V.flashingLimiter(0, 1, 0.016, false) > V.flashingLimiter(0, 1, 0.016, true));
  assert.strictEqual(V.kaleidoSegments(1), 4);
  assert.ok(V.kaleidoSegments(5) > V.kaleidoSegments(2));
  assert.strictEqual(V.meltHue(350, 10, 0.5), 0);
  const store = { v: null, getItem() { return this.v; }, setItem(k, v) { this.v = v; } };
  assert.strictEqual(V.loadSettings(store, true).reducedMotion, true);
  V.saveSettings(store, { reducedMotion: false, disableFlashing: true });
  assert.deepStrictEqual(V.loadSettings(store, true), { reducedMotion: false, disableFlashing: true });
});

test('layout smoke: browser, timeline, dock, settings, no visual slider on screen', () => {
  const fs = require('fs');
  const html = fs.readFileSync(__dirname + '/../src/App.svelte', 'utf8');
  for (const id of ['bgCanvas', 'burstCanvas', 'browser', 'browserList', 'ruler', 'laneScroll',
    'playheadTrail', 'mixerDock', 'settingsDrawer', 'setReducedMotion', 'setDisableFlashing', 'timeSig']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing #' + id);
  }
  assert.ok(!html.includes('ambienceRange'), 'no on-screen visual intensity control');
  assert.ok(html.includes('initStudio'));
  assert.ok(html.includes('mountReactIslands'));
});


const V = require('../src/lib/visuals.ts').FIFVisuals;
test('flash budget caps full-screen flashes at 3 per second, 1 when disabled', () => {
  const times = [100, 300, 500];
  assert.strictEqual(V.flashBudget(times, 700, false).allowed, false);
  assert.strictEqual(V.flashBudget(times, 1200, false).allowed, true);
  assert.strictEqual(V.flashBudget([100], 400, true).allowed, false);
  assert.strictEqual(V.flashBudget([], 400, true).allowed, true);
});
test('pan places particles left and right', () => {
  assert.ok(V.panX(0.5, -1) < 0.5);
  assert.ok(V.panX(0.5, 1) > 0.5);
  assert.strictEqual(V.panX(0.5, 0), 0.5);
});
test('default cloud endpoint is the live backend, empty means local', () => {
  const fs = require('fs');
  const social = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'social.ts'), 'utf8');
  assert.ok(social.includes('DEFAULT_ENDPOINT'));
  assert.ok(social.includes('cfg.endpoint === undefined'));
});
test('spec layout: three views, drawers, history, cpu, swing', () => {
  const fs = require('fs');
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.svelte'), 'utf8');
  for (const id of ['cpuReadout', 'btnHistory', 'swingRange', 'followAction', 'btnExportStems', 'btnStrum', 'btnArp', 'btnQuantize']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing ' + id);
  }
  assert.ok(html.includes('data-view="session"'));
  assert.ok(html.includes('data-drawer="mixer"'));
});


test('multi-framework architecture: Svelte shell, React islands, typed store', () => {
  const fs = require('fs');
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.svelte'), 'utf8');
  const islands = fs.readFileSync(path.join(__dirname, '..', 'src', 'react', 'islands.tsx'), 'utf8');
  const store = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'store.ts'), 'utf8');
  assert.ok(app.includes("from 'svelte'"));
  assert.ok(islands.includes('MixerIsland') && islands.includes('EffectsIsland') && islands.includes('RackIsland'));
  assert.ok(store.includes('registerActions') && store.includes('mixerChannel'));
  const tsconfig = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'tsconfig.json'), 'utf8'));
  assert.strictEqual(tsconfig.compilerOptions.strict, true);
});

console.log('\n' + passed + ' tests passed');
