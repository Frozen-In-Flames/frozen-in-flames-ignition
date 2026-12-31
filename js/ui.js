// Frozen In Flames: Ignition — reactive interface helpers
// The whole interface breathes with the mix: ice and fire ambience
// driven by measured gain. By Aries Drake Hilton (Frozen In Flames).
(function (root) {
  'use strict';

  function createAmbience() {
    const reduced = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let intensity = parseFloat(localStorage.getItem('fif-ambience') || '0.7');
    let enabled = !reduced;
    let smooth = 0;
    return {
      get intensity() { return intensity; },
      setIntensity(v) {
        intensity = Math.max(0, Math.min(1, v));
        localStorage.setItem('fif-ambience', String(intensity));
      },
      setEnabled(v) { enabled = !!v; if (!enabled) this.apply(0, 0, 0); },
      get enabled() { return enabled; },
      get reducedMotion() { return reduced; },
      // peak 0..1, low 0..1, high 0..1 from the analyser.
      apply(peak, low, high) {
        smooth = Math.max(peak, smooth * 0.92);
        const gain = enabled ? smooth * intensity : 0;
        const style = document.documentElement.style;
        style.setProperty('--gain', gain.toFixed(3));
        style.setProperty('--ice-glow', (enabled ? high * intensity : 0).toFixed(3));
        style.setProperty('--flame-glow', (enabled ? low * intensity : 0).toFixed(3));
      },
    };
  }

  root.FIFUI = { createAmbience };
})(typeof self !== 'undefined' ? self : this);
