// Frozen In Flames: Ignition — audio thread processor
// Metering and saturation run on the audio rendering thread so the
// interface stays smooth under load. By Aries Drake Hilton.
class FifMeterSaturator extends AudioWorkletProcessor {
  constructor() {
    super();
    this.drive = 0;
    this.frames = 0;
    this.peak = 0;
    this.sumSq = 0;
    this.port.onmessage = (e) => {
      if (e.data && typeof e.data.drive === 'number') this.drive = e.data.drive;
    };
  }
  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !input.length) return true;
    const k = 1 + this.drive * 24;
    const norm = Math.tanh(k);
    for (let ch = 0; ch < input.length; ch++) {
      const inCh = input[ch];
      const outCh = output[ch] || output[0];
      for (let i = 0; i < inCh.length; i++) {
        let s = inCh[i];
        if (this.drive > 0.001) s = Math.tanh(k * s) / norm;
        outCh[i] = s;
        const a = Math.abs(s);
        if (a > this.peak) this.peak = a;
        this.sumSq += s * s;
      }
    }
    this.frames += input[0].length;
    if (this.frames >= sampleRate / 20) {
      const rms = Math.sqrt(this.sumSq / Math.max(1, this.frames));
      this.port.postMessage({ type: 'meter', peak: this.peak, rms });
      this.frames = 0; this.peak = 0; this.sumSq = 0;
    }
    return true;
  }
}
registerProcessor('fif-meter-saturator', FifMeterSaturator);

// Pitch correction and voice doubling on the audio thread: autocorrelation
// pitch detection, granular retune toward the target note, and a delayed
// double. Ported from the vocal trainer worklet in the estate.
class FifPitchDoubler extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufferSize = 16384;
    this.inputBuffer = new Float32Array(this.bufferSize);
    this.writeIndex = 0;
    this.grainSize = 1024;
    this.phase0 = 0;
    this.currentRatio = 1;
    this.targetRatio = 1;
    this.doublerSize = 4096;
    this.doublerBuffer = new Float32Array(this.doublerSize);
    this.doublerWrite = 0;
    this.detectedFreq = 220;
    this.isVoiced = false;
    this.blockCounter = 0;
    this.targetMidi = 60;
    this.targetFreq = 261.63;
    this.amount = 0.6;
    this.doubleGain = 0.35;
    this.enabled = true;
    this.port.onmessage = (e) => {
      const d = e.data || {};
      if (d.type === 'set_midi_note' && d.midi > 0) {
        this.targetMidi = d.midi;
        this.targetFreq = 440 * Math.pow(2, (d.midi - 69) / 12);
      }
      if (d.type === 'set_config') {
        if (typeof d.amount === 'number') this.amount = d.amount;
        if (typeof d.double === 'number') this.doubleGain = d.double;
        if (typeof d.target === 'number' && d.target > 0) {
          this.targetMidi = d.target;
          this.targetFreq = 440 * Math.pow(2, (d.target - 69) / 12);
        }
        if (d.enabled !== undefined) this.enabled = !!d.enabled;
      }
    };
  }
  detectPitch() {
    const N = 1024;
    const minPeriod = Math.floor(sampleRate / 800);
    const maxPeriod = Math.floor(sampleRate / 70);
    let energy = 0;
    for (let i = 0; i < N; i++) {
      const s = this.inputBuffer[(this.writeIndex - N + i + this.bufferSize) % this.bufferSize];
      energy += s * s;
    }
    if (energy < 0.005) { this.isVoiced = false; return; }
    let bestR = 0, bestPeriod = -1;
    for (let tau = minPeriod; tau <= maxPeriod; tau += 2) {
      let sum = 0, n1 = 0, n2 = 0;
      for (let i = 0; i < N - tau; i += 2) {
        const a = this.inputBuffer[(this.writeIndex - N + i + this.bufferSize) % this.bufferSize];
        const b = this.inputBuffer[(this.writeIndex - N + i + tau + this.bufferSize) % this.bufferSize];
        sum += a * b; n1 += a * a; n2 += b * b;
      }
      const r = sum / (Math.sqrt(n1 * n2) + 1e-5);
      if (r > bestR && r > 0.42) { bestR = r; bestPeriod = tau; }
    }
    if (bestPeriod > 0) {
      this.isVoiced = true;
      this.detectedFreq = this.detectedFreq * 0.7 + (sampleRate / bestPeriod) * 0.3;
    } else this.isVoiced = false;
  }
  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!output || !output[0]) return true;
    const outL = output[0];
    const outR = output[1] || output[0];
    const inChan = input && input[0] ? input[0] : null;
    for (let i = 0; i < outL.length; i++) {
      const s = inChan ? inChan[i] : 0;
      this.inputBuffer[this.writeIndex] = s;
      this.doublerBuffer[this.doublerWrite] = s;
      if (!this.enabled || this.amount <= 0.001) {
        outL[i] = s; outR[i] = s;
      } else {
        if (this.isVoiced && this.detectedFreq > 40) {
          const full = Math.min(2.2, Math.max(0.45, this.targetFreq / this.detectedFreq));
          this.targetRatio = 1 + (full - 1) * this.amount;
        } else this.targetRatio = 1;
        this.currentRatio += (this.targetRatio - this.currentRatio) * 0.4;
        const ph0 = this.phase0;
        const ph1 = (ph0 + 0.5) % 1;
        const w0 = 0.5 * (1 - Math.cos(2 * Math.PI * ph0));
        const w1 = 0.5 * (1 - Math.cos(2 * Math.PI * ph1));
        const idx0 = (this.writeIndex - Math.floor(ph0 * this.grainSize) + this.bufferSize) % this.bufferSize;
        const idx1 = (this.writeIndex - Math.floor(ph1 * this.grainSize) + this.bufferSize) % this.bufferSize;
        const tuned = this.inputBuffer[idx0] * w0 + this.inputBuffer[idx1] * w1;
        this.phase0 += (1 - this.currentRatio) / this.grainSize;
        if (this.phase0 >= 1) this.phase0 -= 1;
        else if (this.phase0 < 0) this.phase0 += 1;
        const dL = this.doublerBuffer[(this.doublerWrite - 660 + this.doublerSize) % this.doublerSize];
        const dR = this.doublerBuffer[(this.doublerWrite - 1010 + this.doublerSize) % this.doublerSize];
        outL[i] = Math.max(-1, Math.min(1, tuned * 0.85 + dL * this.doubleGain));
        outR[i] = Math.max(-1, Math.min(1, tuned * 0.85 + dR * this.doubleGain));
      }
      this.writeIndex = (this.writeIndex + 1) % this.bufferSize;
      this.doublerWrite = (this.doublerWrite + 1) % this.doublerSize;
    }
    this.blockCounter++;
    if (this.blockCounter % 4 === 0) this.detectPitch();
    return true;
  }
}
registerProcessor('fif-pitch-doubler', FifPitchDoubler);
