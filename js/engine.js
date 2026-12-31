// Frozen In Flames: Ignition — audio engine
// Graph with group buses, reverb/delay sends, plugin inserts, automation
// application, instruments, clip warp rendering, audio-thread metering.
// By Aries Drake Hilton (Frozen In Flames), Lucid Triangulation Records.
(function (root) {
  'use strict';
  const C = root.FIFCore;
  const P = root.FIFPlugins;

  function impulseResponse(ctx, seconds, decay) {
    const rate = ctx.sampleRate, len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  // Vocal Nine base chain for one track or bus. Returns nodes with
  // automatable params exposed.
  function buildVocalNine(ctx, fx, helpers) {
    const input = ctx.createGain();
    const gate = ctx.createGain();
    const eqLow = ctx.createBiquadFilter(); eqLow.type = 'lowshelf'; eqLow.frequency.value = 200; eqLow.gain.value = fx.eqLow;
    const eqMid = ctx.createBiquadFilter(); eqMid.type = 'peaking'; eqMid.frequency.value = 1200; eqMid.Q.value = 0.9; eqMid.gain.value = fx.eqMid;
    const eqHigh = ctx.createBiquadFilter(); eqHigh.type = 'highshelf'; eqHigh.frequency.value = 6000; eqHigh.gain.value = fx.eqHigh - fx.deess * 6;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12 - fx.comp * 22; comp.ratio.value = 1 + fx.comp * 9;
    comp.attack.value = 0.004; comp.release.value = 0.18;
    const sat = ctx.createWaveShaper(); sat.curve = P.saturationCurve(fx.saturation);
    const dry = ctx.createGain();
    const doubler = ctx.createDelay(0.1); doubler.delayTime.value = 0.018;
    const doublerGain = ctx.createGain(); doublerGain.gain.value = fx.doubler * 0.6;
    const delay = ctx.createDelay(2); delay.delayTime.value = fx.delayTime || 0.375;
    const delayFb = ctx.createGain(); delayFb.gain.value = 0.35;
    const delayGain = ctx.createGain(); delayGain.gain.value = fx.delay * 0.7;
    const reverb = ctx.createConvolver(); reverb.buffer = helpers.reverbIR;
    const reverbGain = ctx.createGain(); reverbGain.gain.value = fx.reverb * 0.9;
    const freezeDelay = ctx.createDelay(2); freezeDelay.delayTime.value = 0.42;
    const freezeLp = ctx.createBiquadFilter(); freezeLp.type = 'lowpass'; freezeLp.frequency.value = 2400;
    const freezeFb = ctx.createGain(); freezeFb.gain.value = 0.82;
    const freezeGain = ctx.createGain(); freezeGain.gain.value = fx.freeze * 0.8;
    const output = ctx.createGain();

    input.connect(gate); gate.connect(eqLow); eqLow.connect(eqMid); eqMid.connect(eqHigh);
    eqHigh.connect(comp); comp.connect(sat); sat.connect(dry);
    sat.connect(doubler); doubler.connect(doublerGain);
    sat.connect(delay); delay.connect(delayFb); delayFb.connect(delay); delay.connect(delayGain);
    sat.connect(reverb); reverb.connect(reverbGain);
    sat.connect(freezeDelay); freezeDelay.connect(freezeLp); freezeLp.connect(freezeFb);
    freezeFb.connect(freezeDelay); freezeLp.connect(freezeGain);
    for (const n of [dry, doublerGain, delayGain, reverbGain, freezeGain]) n.connect(output);
    return {
      input, output, gate,
      setSaturation(v) { sat.curve = P.saturationCurve(v); },
      setReverb(v) { reverbGain.gain.value = v * 0.9; },
    };
  }

  // Full graph: tracks -> Vocal Nine -> plugin inserts -> fader/pan ->
  // group bus (own chain) or master; post-fader sends to shared
  // reverb and delay return buses.
  function buildGraph(ctx, project, masterInput, helpers) {
    const reverbReturn = ctx.createGain();
    const reverbConv = ctx.createConvolver(); reverbConv.buffer = helpers.reverbIR;
    const reverbOut = ctx.createGain(); reverbOut.gain.value = 0.9;
    reverbReturn.connect(reverbConv); reverbConv.connect(reverbOut); reverbOut.connect(masterInput);

    const delayReturn = ctx.createGain();
    const delayNode = ctx.createDelay(2); delayNode.delayTime.value = 60 / project.bpm * 0.75;
    const delayFb = ctx.createGain(); delayFb.gain.value = 0.38;
    const delayOut = ctx.createGain(); delayOut.gain.value = 0.7;
    delayReturn.connect(delayNode); delayNode.connect(delayFb); delayFb.connect(delayNode);
    delayNode.connect(delayOut); delayOut.connect(masterInput);

    const busNodes = new Map();
    for (const bus of project.buses || []) {
      const chain = buildVocalNine(ctx, Object.assign(C.defaultFx(), bus.fx || {}), helpers);
      const plugins = P.buildPluginChain(ctx, bus.plugins || [], helpers);
      const gain = ctx.createGain(); gain.gain.value = bus.mute ? 0 : bus.volume;
      const pan = ctx.createStereoPanner(); pan.pan.value = bus.pan || 0;
      chain.output.connect(plugins.input); plugins.output.connect(gain);
      gain.connect(pan); pan.connect(masterInput);
      busNodes.set(bus.id, { input: chain.input, gain, pan, chain, plugins });
    }

    const anySolo = project.tracks.some((t) => t.solo);
    const trackNodes = new Map();
    for (const track of project.tracks) {
      const chain = buildVocalNine(ctx, track.fx, helpers);
      const plugins = P.buildPluginChain(ctx, track.plugins || [], helpers);
      const gain = ctx.createGain();
      gain.gain.value = (track.mute || (anySolo && !track.solo)) ? 0 : track.volume;
      const pan = ctx.createStereoPanner(); pan.pan.value = track.pan;
      chain.output.connect(plugins.input); plugins.output.connect(gain); gain.connect(pan);
      const bus = busNodes.get(track.busId);
      pan.connect(bus ? bus.input : masterInput);
      const sendReverb = ctx.createGain(); sendReverb.gain.value = (track.sends && track.sends.reverb) || 0;
      const sendDelay = ctx.createGain(); sendDelay.gain.value = (track.sends && track.sends.delay) || 0;
      pan.connect(sendReverb); sendReverb.connect(reverbReturn);
      pan.connect(sendDelay); sendDelay.connect(delayReturn);
      trackNodes.set(track.id, { input: chain.input, gain, pan, chain, plugins, sendReverb, sendDelay });
    }
    return { trackNodes, busNodes, reverbReturn, delayReturn };
  }

  // Apply automation for one step to live nodes.
  function applyAutomation(project, graph, step, time) {
    for (const track of project.tracks) {
      const nodes = graph.trackNodes.get(track.id);
      if (!nodes || !track.automation) continue;
      const anySolo = project.tracks.some((t) => t.solo);
      const muted = track.mute || (anySolo && !track.solo);
      const vol = C.automationValue(track.automation.volume, step, track.volume);
      nodes.gain.gain.setValueAtTime(muted ? 0 : vol, time);
      nodes.pan.pan.setValueAtTime(C.automationValue(track.automation.pan, step, track.pan), time);
      if (track.automation.saturation && track.automation.saturation.length) {
        nodes.chain.setSaturation(C.automationValue(track.automation.saturation, step, track.fx.saturation));
      }
      if (track.automation.reverb && track.automation.reverb.length) {
        nodes.chain.setReverb(C.automationValue(track.automation.reverb, step, track.fx.reverb));
      }
    }
  }

  // ---- Instruments ---------------------------------------------------------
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
    const freq = C.freqForNote(note.midi, track.tuning || 'edo12', track.cents || 0);
    const dur = Math.max(0.08, note.len * stepDur);
    const g = ctx.createGain();
    const peak = (note.vel || 0.8) * (track.type === 'bass' ? 0.9 : 0.4);
    g.gain.setValueAtTime(0, time);
    g.gain.linearRampToValueAtTime(peak, time + 0.008);
    g.gain.setTargetAtTime(peak * 0.55, time + 0.01, dur / 3);
    g.gain.setTargetAtTime(0, time + dur - 0.03, 0.03);
    g.connect(dest);
    const slide = note.slideTo != null ? C.freqForNote(note.slideTo, track.tuning || 'edo12', track.cents || 0) : null;
    if (track.type === 'bass') {
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(freq * 1.6, time);
      o.frequency.exponentialRampToValueAtTime(freq, time + 0.05);
      if (slide) o.frequency.exponentialRampToValueAtTime(slide, time + dur);
      const sat = ctx.createWaveShaper(); sat.curve = P.saturationCurve(0.12);
      o.connect(sat); sat.connect(g); o.start(time); o.stop(time + dur + 0.2);
    } else if (track.type === 'marxophone') {
      // Hammer-strike additive voice: saw at f, triangle shimmer at
      // 2.001f, sine chime at 3.98f, bandpassed noise hammer transient,
      // body lowpass sweeping down over the decay, tube waveshaper.
      const body = ctx.createBiquadFilter(); body.type = 'lowpass';
      body.frequency.setValueAtTime(Math.min(12000, 6 * freq), time);
      body.frequency.exponentialRampToValueAtTime(Math.max(300, 1.5 * freq), time + Math.max(dur, 0.7));
      const tube = ctx.createWaveShaper(); tube.curve = C.tubeCurve(1024, 2.5);
      body.connect(tube); tube.connect(g);
      const partials = [['sawtooth', 1, 0.7], ['triangle', 2.001, 0.35], ['sine', 3.98, 0.22]];
      for (const [type, mult, amp] of partials) {
        const o = ctx.createOscillator(); o.type = type;
        o.frequency.setValueAtTime(freq * mult, time);
        if (slide) o.frequency.exponentialRampToValueAtTime(slide * mult, time + dur);
        const og = ctx.createGain(); og.gain.value = amp;
        o.connect(og); og.connect(body); o.start(time); o.stop(time + dur + 0.4);
      }
      const nLen = Math.floor(ctx.sampleRate * 0.015);
      const nBuf = ctx.createBuffer(1, nLen, ctx.sampleRate);
      const nd = nBuf.getChannelData(0);
      for (let i = 0; i < nLen; i++) nd[i] = (Math.random() * 2 - 1) * (1 - i / nLen);
      const noise = ctx.createBufferSource(); noise.buffer = nBuf;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 3200; bp.Q.value = 3;
      const ng = ctx.createGain(); ng.gain.value = 0.5;
      noise.connect(bp); bp.connect(ng); ng.connect(body); noise.start(time);
    } else {
      for (const detune of [-6, 0, 6]) {
        const o = ctx.createOscillator(); o.type = 'triangle';
        o.frequency.setValueAtTime(freq, time); o.detune.value = detune;
        if (slide) o.frequency.exponentialRampToValueAtTime(slide, time + dur);
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200;
        o.connect(lp); lp.connect(g); o.start(time); o.stop(time + dur + 0.2);
      }
    }
  }

  // ---- Clip warp: granular time-stretch, pitch preserved ------------------
  function warpBuffer(ctx, buffer, rate) {
    if (Math.abs(rate - 1) < 0.01) return buffer;
    const channels = buffer.numberOfChannels;
    const outLen = Math.floor(buffer.length / rate);
    const out = ctx.createBuffer(channels, outLen, buffer.sampleRate);
    const grain = 2048, hopOut = 512;
    const hopIn = hopOut * rate;
    for (let ch = 0; ch < channels; ch++) {
      const src = buffer.getChannelData(ch);
      const dst = out.getChannelData(ch);
      const norm = new Float32Array(outLen);
      let inPos = 0, outPos = 0;
      while (outPos + grain < outLen && inPos + grain < src.length) {
        for (let i = 0; i < grain; i++) {
          const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / grain);
          dst[outPos + i] += src[Math.floor(inPos) + i] * w;
          norm[outPos + i] += w;
        }
        inPos += hopIn; outPos += hopOut;
      }
      for (let i = 0; i < outLen; i++) if (norm[i] > 0.001) dst[i] /= norm[i];
    }
    return out;
  }

  let workletReady = false;
  // ---- Audio-thread metering with honest fallback --------------------------
  async function initWorklet(ctx, onMeter) {
    if (!ctx.audioWorklet) return { ok: false, reason: 'audio thread processors unavailable in this browser' };
    try {
      await ctx.audioWorklet.addModule('js/worklet.js');
      const node = new AudioWorkletNode(ctx, 'fif-meter-saturator');
      workletReady = true;
      node.port.onmessage = (e) => { if (e.data.type === 'meter') onMeter(e.data); };
      return { ok: true, node };
    } catch (e) {
      return { ok: false, reason: e.message };
    }
  }

  // Pitch correction + doubling node factory (audio thread). Returns null
  // when the processor module has not loaded; callers label the fallback.
  function pitchNode(ctx, params) {
    if (!workletReady || typeof AudioWorkletNode === 'undefined') return null;
    try {
      const node = new AudioWorkletNode(ctx, 'fif-pitch-doubler', { numberOfOutputs: 1, outputChannelCount: [2] });
      node.port.postMessage({ type: 'set_config', amount: params.amount, double: params.double, target: params.target });
      return node;
    } catch (e) { return null; }
  }

  root.FIFEngine = {
    impulseResponse, buildVocalNine, buildGraph, applyAutomation,
    playDrum, playNote, warpBuffer, initWorklet, pitchNode,
    markWorkletReady() { workletReady = true; },
  };
})(typeof self !== 'undefined' ? self : this);
