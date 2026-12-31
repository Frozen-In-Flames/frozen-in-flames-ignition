// Frozen In Flames: Ignition — interface primitives, typed.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
// Frozen In Flames: Ignition — reactive interface helpers
// The whole interface breathes with the mix: ice and fire ambience
// driven by measured gain. By Aries Drake Hilton (Frozen In Flames).

function createAmbience() {
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let intensity = parseFloat(localStorage.getItem('fif-ambience') || '0.7');
  let enabled = !reduced;
  let smooth = 0;
  return {
    get intensity() { return intensity; },
    setIntensity(v: any) {
      intensity = Math.max(0, Math.min(1, v));
      localStorage.setItem('fif-ambience', String(intensity));
    },
    setEnabled(v: any) { enabled = !!v; if (!enabled) this.apply(0, 0, 0); },
    get enabled() { return enabled; },
    get reducedMotion() { return reduced; },
    // peak 0..1, low 0..1, high 0..1 from the analyser.
    apply(peak: any, low: any, high: any) {
      smooth = Math.max(peak, smooth * 0.92);
      const gain = enabled ? smooth * intensity : 0;
      const style = document.documentElement.style;
      style.setProperty('--gain', gain.toFixed(3));
      style.setProperty('--ice-glow', (enabled ? high * intensity : 0).toFixed(3));
      style.setProperty('--flame-glow', (enabled ? low * intensity : 0).toFixed(3));
    },
  };
}

// Rotary knob: drag vertically, wheel, arrow keys. Value readout beside it.
function createKnob(opts: any) {
  const min = opts.min, max = opts.max, step = opts.step || (max - min) / 100;
  let value = opts.value;
  const wrap = document.createElement('div'); wrap.className = 'knob-wrap';
  const knob = document.createElement('div');
  knob.className = 'knob'; knob.tabIndex = 0; knob.setAttribute('role', 'slider');
  knob.setAttribute('aria-label', opts.label);
  knob.setAttribute('aria-valuemin', min); knob.setAttribute('aria-valuemax', max);
  const pointer = document.createElement('span'); pointer.className = 'knob-pointer';
  knob.appendChild(pointer);
  const lab = document.createElement('span'); lab.className = 'knob-label'; lab.textContent = opts.label;
  const read = document.createElement('span'); read.className = 'knob-value';
  function fmt(v: any) { return opts.format ? opts.format(v) : String(Math.round(v * 100) / 100); }
  function paint() {
    const frac = (value - min) / (max - min);
    pointer.style.transform = 'rotate(' + (-135 + frac * 270) + 'deg)';
    knob.style.setProperty('--knob-frac', frac.toFixed(3));
    knob.setAttribute('aria-valuenow', value);
    knob.setAttribute('aria-valuetext', fmt(value) + (opts.unit || ''));
    read.textContent = fmt(value) + (opts.unit || '');
  }
  function set(v: any, fire?: any) {
    value = Math.min(max, Math.max(min, Math.round(v / step) * step));
    paint();
    if (fire !== false && opts.onInput) opts.onInput(value);
  }
  let dragY: Any = null, dragVal = 0;
  knob.addEventListener('pointerdown', (e: any) => { dragY = e.clientY; dragVal = value; knob.setPointerCapture(e.pointerId); e.preventDefault(); });
  knob.addEventListener('pointermove', (e: any) => {
    if (dragY == null) return;
    set(dragVal + (dragY - e.clientY) / 140 * (max - min));
  });
  knob.addEventListener('pointerup', () => { dragY = null; if (opts.onChange) opts.onChange(value); });
  knob.addEventListener('wheel', (e: any) => { e.preventDefault(); set(value + (e.deltaY < 0 ? 1 : -1) * step * 2); if (opts.onChange) opts.onChange(value); }, { passive: false });
  knob.addEventListener('keydown', (e: any) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { set(value + step); e.preventDefault(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { set(value - step); e.preventDefault(); }
    else return;
    if (opts.onChange) opts.onChange(value);
  });
  knob.addEventListener('dblclick', () => { if (opts.reset != null) { set(opts.reset); if (opts.onChange) opts.onChange(value); } });
  wrap.append(knob, lab, read);
  paint();
  (wrap as Any).setValue = (v: any) => set(v, false);
  (wrap as Any).getValue = () => value;
  return wrap;
}

export const FIFUI = { createAmbience, createKnob };

