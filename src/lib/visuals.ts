// Frozen In Flames: Ignition — reactive visual engine, typed.
// Sound drives everything; settings hold reduced-motion and
// disable-flashing only. By Aries Drake Hilton (Frozen In Flames).
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
// Frozen In Flames: Ignition — reactive visual engine
// The room is driven by the sound itself: gain sets intensity, lows burn
// fire, highs freeze ice, hits stir smoke, chords unfold kaleidoscope
// symmetry, key changes melt the palette. No on-screen visual controls;
// reduced-motion and disable-flashing live in settings only.
// By Aries Drake Hilton (Frozen In Flames), Lucid Triangulation Records.

function clamp(v: any, lo: any, hi: any) { return Math.min(hi, Math.max(lo, v)); }

// Pitch -> color: pitch class walks the hue wheel (C = ice cyan,
// rising through violet to flame orange), octave lifts lightness.
function pitchColor(midi: any) {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const octave = clamp(Math.floor(midi / 12) - 1, 0, 9);
  const hue = (195 + pc * 30) % 360; // C ice -> ... -> B flame side
  const sat = 88;
  const light = clamp(46 + (octave - 3) * 5, 34, 72);
  return { hue, sat, light, css: 'hsl(' + hue + ' ' + sat + '% ' + light + '%)' };
}

// Velocity -> burst radius in px (soft tap small, hard hit large).
function velocityRadius(vel: any) {
  const v = clamp(vel == null ? 0.8 : vel, 0.05, 1);
  return 10 + Math.pow(v, 1.35) * 74;
}

// Gain -> intensity. Quiet stays calm; intensity builds smoothly with
// measured level until the whole room is alive. Returns 0..1 plus a
// named band: calm / vivid / full.
function gainIntensity(rms: any, peak: any) {
  const level = clamp(Math.max(rms * 3.2, peak * 0.95), 0, 1);
  const intensity = Math.pow(level, 1.15);
  const band = intensity < 0.22 ? 'calm' : intensity < 0.58 ? 'vivid' : 'full';
  return { level, intensity, band };
}

// Flashing limiter: caps how fast displayed luminance may change.
// With disable-flashing on, the cap is strict and the ceiling is low.
function flashingLimiter(prev: any, target: any, dtSec: any, disableFlashing: any) {
  const dt = clamp(dtSec || 0.016, 0.001, 0.25);
  const maxRate = disableFlashing ? 0.55 : 4.5; // luminance units / sec
  const ceiling = disableFlashing ? 0.62 : 1;
  const goal = clamp(target, 0, ceiling);
  const delta = clamp(goal - prev, -maxRate * dt, maxRate * dt);
  return clamp(prev + delta, 0, ceiling);
}

// Palette anchor per key: key changes melt hue from one anchor to next.
function keyHue(key: any, mode: any) {
  const base = (195 + ((key % 12) + 12) % 12 * 30) % 360;
  return mode === 'major' || mode === 'mixolydian' ? (base + 36) % 360 : base;
}
function meltHue(a: any, b: any, t: any) {
  let d = ((b - a + 540) % 360) - 180;
  return (a + d * clamp(t, 0, 1) + 360) % 360;
}

// Chord density -> kaleidoscope segments (single note calm, chords bloom).
function kaleidoSegments(activeNotes: any) {
  return clamp(2 + Math.round(activeNotes * 1.6), 2, 12);
}

// Photosensitive safety: full-screen flash budget, max 3 per second.
function flashBudget(times: any, nowMs: any, disableFlashing: any) {
  const windowMs = 1000;
  const recent = times.filter((t: any) => nowMs - t < windowMs);
  const cap = disableFlashing ? 1 : 3;
  return { allowed: recent.length < cap, recent };
}
// Stereo pan -> particle placement across the room.
function panX(baseX: any, pan: any) { return clamp(baseX + clamp(pan || 0, -1, 1) * 0.32, 0.02, 0.98); }

const SETTINGS_KEY = 'fif-visual-settings';
function loadSettings(storage: any, prefersReduced: any) {
  let saved: Record<string, Any> = {};
  try { saved = JSON.parse((storage && storage.getItem(SETTINGS_KEY)) || '{}'); } catch (e: any) { saved = {}; }
  return {
    reducedMotion: saved.reducedMotion != null ? !!saved.reducedMotion : !!prefersReduced,
    disableFlashing: !!saved.disableFlashing,
  };
}
function saveSettings(storage: any, settings: any) {
  try { storage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e: any) { /* private mode */ }
}

// ---------- Browser engine (not exercised in Node tests) ----------
function createEngine(bgCanvas: any, burstCanvas: any) {
  const settings: Any = loadSettings(
    typeof localStorage !== 'undefined' ? localStorage : null,
    typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const state: Any = {
    intensity: 0, luminance: 0, low: 0, high: 0, rms: 0, peak: 0,
    hue: 215, hueTarget: 215, segments: 4, playhead: 0, playing: false,
    hits: [], bursts: [], flashTimes: [], lastT: performance.now(), raf: 0, gl: null, mode: '2d',
  };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    for (const c of [bgCanvas, burstCanvas]) {
      c.width = Math.floor(innerWidth * dpr);
      c.height = Math.floor(innerHeight * dpr);
    }
    if (state.gl) state.gl.viewport(0, 0, bgCanvas.width, bgCanvas.height);
    makeTargets();
  }

  // --- WebGL shader background with feedback echo trails ---
  let prog: Any = null, targets: Any = null, quad: Any = null, uni: Record<string, Any> = {};
  function compile(gl: any, type: any, src: any) {
    const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
    return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null;
  }
  function initGL() {
    const gl2 = bgCanvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: false });
    const gl: Any = gl2 || bgCanvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: false });
    if (!gl) return false;
    const vs = gl2
      ? '#version 300 es\nin vec2 p;out vec2 v;void main(){v=p*0.5+0.5;gl_Position=vec4(p,0.,1.);}'
      : 'attribute vec2 p;varying vec2 v;void main(){v=p*0.5+0.5;gl_Position=vec4(p,0.,1.);}';
    const fs = [
      'precision highp float;varying vec2 v;',
      'uniform sampler2D prev;uniform float t,inten,low,high,hue,segs,playX,lum;',
      'uniform vec2 res;uniform vec4 hits[8];',
      'float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}',
      'float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);',
      'return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}',
      'float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*noise(p);p=p*2.03+vec2(11.3,7.7);a*=.55;}return s;}',
      'vec3 hsl(float h,float s,float l){vec3 rgb=clamp(abs(mod(h*6.+vec3(0.,4.,2.),6.)-3.)-1.,0.,1.);',
      'return l+s*(rgb-.5)*(1.-abs(2.*l-1.));}',
      'void main(){',
      'vec2 uv=v;vec2 c=uv-.5;c.x*=res.x/res.y;',
      // kaleidoscope fold, segment count from chord density
      'float ang=atan(c.y,c.x);float rad=length(c);',
      'float seg=6.28318/max(segs,2.);ang=abs(mod(ang,seg)-seg*.5);',
      'vec2 k=vec2(cos(ang),sin(ang))*rad;',
      // smoke flow stirred by hits
      'vec2 flow=vec2(fbm(k*3.+t*.05),fbm(k*3.-t*.04+5.));',
      'for(int i=0;i<8;i++){vec4 h=hits[i];float age=t-h.z;',
      'if(h.w>0.&&age<2.5){vec2 d=uv-h.xy;float g=exp(-dot(d,d)*14.)*exp(-age*1.6)*h.w;',
      'flow+=normalize(d+vec2(.001))*g*.9;}}',
      'float smoke=fbm(k*4.2+flow*(1.2+inten*2.6)+vec2(t*.03,-t*.05));',
      'float smoke2=fbm(k*9.-flow*2.+t*.06);',
      // fire lows, ice highs, palette melts with key hue
      'vec3 ice=hsl(mod(hue,360.)/360.,.92,.58);',
      'vec3 fire=hsl(mod(hue+150.,360.)/360.,.96,.55);',
      'vec3 col=vec3(.008,.014,.03);',
      'col+=ice*pow(smoke,2.2)*(.25+high*2.4+inten*.8);',
      'col+=fire*pow(smoke2,2.6)*(.18+low*2.8+inten*.7);',
      'col+=mix(ice,fire,low/(low+high+.001))*pow(smoke*smoke2,3.)*inten*2.2;',
      // playhead glow column
      'float px=exp(-abs(uv.x-playX)*46.);col+=vec3(1.,.82,.4)*px*(.05+inten*.5);',
      // echo trails: previous frame, slightly zoomed and decayed
      'vec3 echo=texture2D(prev,(uv-.5)*.992+.5).rgb;',
      'col=max(col,echo*(.86+inten*.1));',
      'col*=0.22+lum*0.82;',
      'gl_FragColor=vec4(col,1.);}',
    ].join('\n');
    const fsFinal = gl2
      ? '#version 300 es\n' + fs
          .replace('varying vec2 v;', 'in vec2 v;out vec4 fragColor;')
          .replace(/texture2D\(/g, 'texture(')
          .replace('gl_FragColor=', 'fragColor=')
      : fs;
    const vsh = compile(gl, gl.VERTEX_SHADER, vs);
    const fsh = compile(gl, gl.FRAGMENT_SHADER, fsFinal);
    if (!vsh || !fsh) return false;
    prog = gl.createProgram();
    gl.attachShader(prog, vsh); gl.attachShader(prog, fsh); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return false;
    quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    for (const name of ['prev', 't', 'inten', 'low', 'high', 'hue', 'segs', 'playX', 'lum', 'res', 'hits']) {
      uni[name] = gl.getUniformLocation(prog, name);
    }
    state.gl = gl; state.mode = gl2 ? 'webgl2' : 'webgl';
    return true;
  }
  function makeTargets() {
    const gl = state.gl; if (!gl) return;
    if (targets) for (const tg of targets) { gl.deleteTexture(tg.tex); gl.deleteFramebuffer(tg.fb); }
    targets = [0, 1].map(() => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, bgCanvas.width, bgCanvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fb };
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) { /* direct render fallback handled per-frame */ }
  }
  let flip = 0;
  function drawGL(t: any) {
    const gl = state.gl;
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const read = targets[flip], write = targets[1 - flip];
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, read.tex);
    gl.uniform1i(uni.prev, 0);
    gl.uniform1f(uni.t, t);
    gl.uniform1f(uni.inten, state.intensity);
    gl.uniform1f(uni.low, state.low);
    gl.uniform1f(uni.high, state.high);
    gl.uniform1f(uni.hue, state.hue);
    gl.uniform1f(uni.segs, state.segments);
    gl.uniform1f(uni.playX, state.playhead);
    gl.uniform1f(uni.lum, state.luminance);
    gl.uniform2f(uni.res, bgCanvas.width, bgCanvas.height);
    const hitData = new Float32Array(32);
    state.hits.slice(-8).forEach((h: any, i: any) => {
      hitData[i * 4] = h.x; hitData[i * 4 + 1] = 1 - h.y;
      hitData[i * 4 + 2] = h.t; hitData[i * 4 + 3] = h.vel;
    });
    gl.uniform4fv(uni.hits, hitData);
    gl.bindFramebuffer(gl.FRAMEBUFFER, write.fb);
    gl.viewport(0, 0, bgCanvas.width, bgCanvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, write.tex);
    // present: draw write target to screen with same program at zero intensity would recurse;
    // instead blit via a second pass sampling prev with lum passthrough is complex, so
    // render once more to screen reading the just-written frame as echo source.
    gl.uniform1f(uni.inten, state.intensity);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    flip = 1 - flip;
  }

  // --- 2D fallback + burst overlay ---
  const bctx = burstCanvas.getContext('2d');
  const bg2d = () => bgCanvas.getContext('2d');
  function draw2D(t: any) {
    const x = bg2d(); if (!x) return;
    const W = bgCanvas.width, H = bgCanvas.height;
    x.fillStyle = 'rgba(5,8,16,' + (0.34 - state.intensity * 0.16) + ')';
    x.fillRect(0, 0, W, H); // echo trails
    const cx = W / 2, cy = H / 2;
    const segs = state.segments;
    for (let s = 0; s < segs; s++) {
      x.save(); x.translate(cx, cy); x.rotate((s / segs) * Math.PI * 2);
      if (s % 2) x.scale(1, -1);
      for (let i = 0; i < 26; i++) {
        const a = i / 26 * Math.PI + t * 0.12;
        const r = (60 + i * 14) * (0.7 + state.intensity * 0.8);
        const px = Math.cos(a) * r, py = Math.sin(a) * r * 0.55;
        const fire = i % 2 === 0;
        x.fillStyle = fire
          ? 'hsla(' + ((state.hue + 150) % 360) + ' 96% 58% / ' + (0.05 + state.low * 0.5) + ')'
          : 'hsla(' + state.hue + ' 92% 62% / ' + (0.05 + state.high * 0.5) + ')';
        x.beginPath(); x.arc(px, py, 8 + state.intensity * 42, 0, Math.PI * 2); x.fill();
      }
      x.restore();
    }
  }
  function drawBursts(now: any) {
    const W = burstCanvas.width, H = burstCanvas.height;
    bctx.clearRect(0, 0, W, H);
    state.bursts = state.bursts.filter((b: any) => now - b.born < 900);
    for (const b of state.bursts) {
      const age = (now - b.born) / 900;
      const r = b.radius * (0.35 + age * 1.15) * (W / Math.max(innerWidth, 1));
      const alpha = (1 - age) * (settings.disableFlashing ? 0.55 : 0.95);
      const g = bctx.createRadialGradient(b.x * W, b.y * H, 0, b.x * W, b.y * H, r);
      g.addColorStop(0, 'hsla(' + b.hue + ' 95% 72% / ' + alpha + ')');
      g.addColorStop(0.55, 'hsla(' + b.hue + ' 92% 58% / ' + alpha * 0.55 + ')');
      g.addColorStop(1, 'hsla(' + b.hue + ' 92% 55% / 0)');
      bctx.fillStyle = g;
      bctx.beginPath(); bctx.arc(b.x * W, b.y * H, r, 0, Math.PI * 2); bctx.fill();
      bctx.strokeStyle = 'hsla(' + b.hue + ' 95% 78% / ' + alpha * 0.8 + ')';
      bctx.lineWidth = 2;
      bctx.beginPath(); bctx.arc(b.x * W, b.y * H, r * 0.82, 0, Math.PI * 2); bctx.stroke();
    }
  }

  function frame(nowMs: any) {
    state.raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    const dt = clamp((nowMs - state.lastT) / 1000, 0.001, 0.1);
    state.lastT = nowMs;
    const t = nowMs / 1000;
    // Gain drives intensity: smooth attack, slower release.
    const target = settings.reducedMotion ? Math.min(state.intensity, 0.12)
      : gainIntensity(state.rms, state.peak).intensity;
    const rate = target > state.intensity ? 5.5 : 1.6;
    state.intensity += (target - state.intensity) * Math.min(1, dt * rate);
    state.luminance = flashingLimiter(state.luminance, 0.18 + state.intensity * 0.82, dt, settings.disableFlashing);
    state.hue = meltHue(state.hue, state.hueTarget, Math.min(1, dt * 0.9));
    state.hits = state.hits.filter((h: any) => t - h.t < 2.6);
    if (state.gl) { try { drawGL(t); } catch (e: any) { state.gl = null; state.mode = '2d'; } }
    if (!state.gl) draw2D(t);
    drawBursts(nowMs);
    const style = document.documentElement.style;
    style.setProperty('--gain', state.intensity.toFixed(3));
    style.setProperty('--ice-glow', clamp(state.high * (0.3 + state.intensity), 0, 1).toFixed(3));
    style.setProperty('--flame-glow', clamp(state.low * (0.3 + state.intensity), 0, 1).toFixed(3));
  }

  initGL();
  resize();
  addEventListener('resize', resize);
  state.raf = requestAnimationFrame(frame);

  return {
    settings,
    get mode() { return state.mode; },
    get intensity() { return state.intensity; },
    setLevels(rms: any, peak: any, low: any, high: any) {
      state.rms = rms; state.peak = peak; state.low = low; state.high = high;
    },
    setKey(key: any, mode: any) { state.hueTarget = keyHue(key, mode); },
    setChordDensity(n: any) { state.segments = kaleidoSegments(n); },
    setPlayhead(frac: any, playing: any) { state.playhead = clamp(frac, 0, 1); state.playing = !!playing; },
    // A note/hit: burst colored by pitch, sized by velocity, stirs smoke.
    hit(xFrac: any, yFrac: any, midi: any, vel: any) {
      const c = pitchColor(midi == null ? 60 : midi);
      const now = performance.now();
      if (!settings.reducedMotion) {
        const budget = flashBudget(state.flashTimes, now, settings.disableFlashing);
        state.flashTimes = budget.recent;
        const big = (vel || 0.8) > 0.85;
        if (big && budget.allowed) state.flashTimes.push(now);
        const radius = velocityRadius(vel) * (big && !budget.allowed ? 0.45 : 1);
        state.bursts.push({ x: clamp(xFrac, 0, 1), y: clamp(yFrac, 0, 1), hue: c.hue, radius, born: now });
        state.hits.push({ x: clamp(xFrac, 0, 1), y: clamp(yFrac, 0, 1), t: now / 1000, vel: clamp(vel == null ? 0.8 : vel, 0.1, 1) });
      }
    },
    updateSettings(next: any) {
      Object.assign(settings, next);
      saveSettings(typeof localStorage !== 'undefined' ? localStorage : null, settings);
    },
  };
}

export const FIFVisuals = {
  clamp, pitchColor, velocityRadius, gainIntensity, flashingLimiter, flashBudget, panX,
  keyHue, meltHue, kaleidoSegments, loadSettings, saveSettings, createEngine,
};
