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
