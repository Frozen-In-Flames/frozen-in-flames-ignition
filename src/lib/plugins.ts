// Frozen In Flames: Ignition — plugin rack modules, typed.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
import { FIFCore } from './core';
const C: Any = FIFCore;
// Frozen In Flames: Ignition — plugin registry and insert chain builder
// By Aries Drake Hilton (Frozen In Flames), Lucid Triangulation Records.

function saturationCurve(amount: any) {
  const curve = new Float32Array(256);
  const k = 1 + amount * 40;
  for (let i = 0; i < 256; i++) {
    const x = i / 128 - 1;
    curve[i] = Math.tanh(k * x) / Math.tanh(k);
  }
  return curve;
}

// Builds one plugin module. Returns {input, output, setParam}.
function buildModule(ctx: any, plugin: any, helpers: any) {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const p = plugin.params || {};
  let setParam: (k: any, v: any) => void = function () {};
  if (plugin.bypass) { input.connect(output); return { input, output, setParam }; }

  switch (plugin.type) {
    case 'gain': {
      const g = ctx.createGain(); g.gain.value = p.gain == null ? 1 : p.gain;
      input.connect(g); g.connect(output);
      setParam = (k: any, v: any) => { if (k === 'gain') g.gain.value = v; };
      break;
    }
    case 'eq3': {
      const lo = ctx.createBiquadFilter(); lo.type = 'lowshelf'; lo.frequency.value = 200; lo.gain.value = p.low || 0;
      const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1200; mid.Q.value = 0.9; mid.gain.value = p.mid || 0;
      const hi = ctx.createBiquadFilter(); hi.type = 'highshelf'; hi.frequency.value = 6000; hi.gain.value = p.high || 0;
      input.connect(lo); lo.connect(mid); mid.connect(hi); hi.connect(output);
      setParam = (k: any, v: any) => { ({ low: lo, mid, high: hi } as Record<string, Any>)[k].gain.value = v; };
      break;
    }
    case 'compressor': {
      const comp = ctx.createDynamicsCompressor();
      const amt = p.amount == null ? 0.4 : p.amount;
      comp.threshold.value = -12 - amt * 22; comp.ratio.value = 1 + amt * 9;
      comp.attack.value = 0.004; comp.release.value = 0.18;
      input.connect(comp); comp.connect(output);
      setParam = (k: any, v: any) => { if (k === 'amount') { comp.threshold.value = -12 - v * 22; comp.ratio.value = 1 + v * 9; } };
      break;
    }
    case 'saturation': {
      const sat = ctx.createWaveShaper(); sat.curve = saturationCurve(p.drive || 0);
      input.connect(sat); sat.connect(output);
      setParam = (k: any, v: any) => { if (k === 'drive') sat.curve = saturationCurve(v); };
      break;
    }
    case 'filter': {
      const f = ctx.createBiquadFilter(); f.type = 'lowpass';
      f.frequency.value = p.cutoff || 8000; f.Q.value = p.resonance || 0.7;
      input.connect(f); f.connect(output);
      setParam = (k: any, v: any) => { if (k === 'cutoff') f.frequency.value = v; if (k === 'resonance') f.Q.value = v; };
      break;
    }
    case 'doubler': {
      const dry = ctx.createGain(); input.connect(dry); dry.connect(output);
      const d = ctx.createDelay(0.1); d.delayTime.value = 0.018;
      const wet = ctx.createGain(); wet.gain.value = (p.amount || 0) * 0.6;
      input.connect(d); d.connect(wet); wet.connect(output);
      setParam = (k: any, v: any) => { if (k === 'amount') wet.gain.value = v * 0.6; };
      break;
    }
    case 'delay': {
      const dry = ctx.createGain(); input.connect(dry); dry.connect(output);
      const d = ctx.createDelay(2); d.delayTime.value = p.time || 0.375;
      const fb = ctx.createGain(); fb.gain.value = 0.35;
      const wet = ctx.createGain(); wet.gain.value = (p.amount || 0) * 0.7;
      input.connect(d); d.connect(fb); fb.connect(d); d.connect(wet); wet.connect(output);
      setParam = (k: any, v: any) => { if (k === 'amount') wet.gain.value = v * 0.7; if (k === 'time') d.delayTime.value = v; };
      break;
    }
    case 'reverb': {
      const dry = ctx.createGain(); input.connect(dry); dry.connect(output);
      const conv = ctx.createConvolver();
      conv.buffer = helpers.impulseResponse(2.4, 2.6);
      const wet = ctx.createGain(); wet.gain.value = (p.amount || 0) * 0.9;
      input.connect(conv); conv.connect(wet); wet.connect(output);
      setParam = (k: any, v: any) => { if (k === 'amount') wet.gain.value = v * 0.9; };
      break;
    }
    case 'freeze': {
      const dry = ctx.createGain(); input.connect(dry); dry.connect(output);
      const d = ctx.createDelay(2); d.delayTime.value = 0.42;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
      const fb = ctx.createGain(); fb.gain.value = 0.82;
      const wet = ctx.createGain(); wet.gain.value = (p.amount || 0) * 0.8;
      input.connect(d); d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(wet); wet.connect(output);
      setParam = (k: any, v: any) => { if (k === 'amount') wet.gain.value = v * 0.8; };
      break;
    }
    case 'flame': {
      const sat = ctx.createWaveShaper();
      sat.curve = C.flameCurve(p.model || 0, p.heat == null ? 0.4 : p.heat);
      sat.oversample = '2x';
      input.connect(sat); sat.connect(output);
      setParam = (k: any, v: any) => {
        if (k === 'heat') p.heat = v;
        if (k === 'model') p.model = v;
        sat.curve = C.flameCurve(p.model || 0, p.heat == null ? 0.4 : p.heat);
      };
      break;
    }
    case 'spectralFreeze': {
      // Held-spectrum sustain: a short looped capture smeared through a
      // feedback comb. It holds the tone of the moment; it is not a full
      // phase-vocoder freeze, and the UI labels it as such.
      const dry = ctx.createGain(); input.connect(dry); dry.connect(output);
      const d = ctx.createDelay(2); d.delayTime.value = 0.093;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1200; bp.Q.value = 0.4;
      const fb = ctx.createGain(); fb.gain.value = p.freeze ? 0.94 : 0.6;
      const wet = ctx.createGain(); wet.gain.value = (p.amount || 0) * 0.85;
      input.connect(d); d.connect(bp); bp.connect(fb); fb.connect(d); bp.connect(wet); wet.connect(output);
      setParam = (k: any, v: any) => {
        if (k === 'amount') wet.gain.value = v * 0.85;
        if (k === 'freeze') fb.gain.value = v ? 0.94 : 0.6;
      };
      break;
    }
    case 'pitch': {
      // Pitch correction + doubling runs in the audio-thread processor
      // when the engine has loaded it; otherwise a doubling delay stands
      // in and the rack labels the fallback.
      if (helpers && helpers.pitchNode) {
        const node = helpers.pitchNode(ctx, p);
        input.connect(node); node.connect(output);
        setParam = (k: any, v: any) => { if (node.port) node.port.postMessage({ type: 'set_config', [k]: v }); };
      } else {
        const dry = ctx.createGain(); input.connect(dry); dry.connect(output);
        const d = ctx.createDelay(0.1); d.delayTime.value = 0.015;
        const wet = ctx.createGain(); wet.gain.value = (p.double || 0) * 0.7;
        input.connect(d); d.connect(wet); wet.connect(output);
        setParam = (k: any, v: any) => { if (k === 'double') wet.gain.value = v * 0.7; };
      }
      break;
    }
    default:
      input.connect(output);
  }
  return { input, output, setParam };
}

// Chain a list of plugin modules in order. Returns {input, output, modules}.
function buildPluginChain(ctx: any, plugins: any, helpers: any) {
  const input = ctx.createGain();
  const output = ctx.createGain();
  let tail = input;
  const modules: Any[] = [];
  for (const plugin of plugins || []) {
    const mod = buildModule(ctx, plugin, helpers);
    tail.connect(mod.input);
    tail = mod.output;
    modules.push({ plugin, mod });
  }
  tail.connect(output);
  return { input, output, modules };
}

export const FIFPlugins = { buildModule, buildPluginChain, saturationCurve, TYPES: C.PLUGIN_TYPES };

