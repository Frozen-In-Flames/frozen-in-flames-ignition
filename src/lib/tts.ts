// Frozen In Flames: Ignition — Aries TTS voice synthesis, typed.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
// Aries TTS integration: loads Aries Hilton's own voice model from his
// aries-voice-tts publication and synthesizes entirely in the browser.
// Phonemization runs on this thread; synthesis runs in a worker whose
// assets resolve against the voice publication origin.
const BASE = 'https://frozen-in-flames.github.io/aries-voice-tts/';
let loadPromise: Any = null;
let worker: Any = null;
let pending: Any = null;

function loadScript(src: any) {
  return new Promise((resolve: any, reject: any) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Failed to load ' + src));
    document.head.appendChild(s);
  });
}

function load(onStatus: any) {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    onStatus && onStatus('Loading Aries voice model (first render downloads about 95 MB, then cached)…');
    // Phonemizer (espeak-ng WebAssembly) on this thread.
    let resolvePhon: Any;
    const phonReady = new Promise((res: any) => { resolvePhon = res; });
    (window as Any).Module = {
      locateFile: function (path: any) { return BASE + 'tts/piper-phonemize/' + path; },
      onRuntimeInitialized: function () {
        try { (window as Any).piperPhonemizeInitialize(); resolvePhon(true); }
        catch (e: any) { resolvePhon(false); }
      },
    };
    await loadScript(BASE + 'tts/piper-phonemize/piper-phonemize.js');
    await loadScript(BASE + 'tts/piper-phonemize/piper-phonemize-wasm-main.js');

    // Synthesis worker built from a blob so its assets can resolve
    // against the voice publication while running on this origin.
    const workerCode = `
      const BASE = ${JSON.stringify(BASE)};
      let tts: Any = null;
      self.Module = {
        locateFile: function (path: any) { return BASE + 'tts/' + path; },
        setStatus: function (status: any) { self.postMessage({ type: 'progress', status }); },
        onRuntimeInitialized: function () {
          try {
            tts = createOfflineTts(self.Module);
            self.postMessage({ type: 'ready', lang: tts.lang, sampleRate: tts.sampleRate });
          } catch (e: any) { self.postMessage({ type: 'error', message: e.message }); }
        },
      };
      importScripts(BASE + 'tts/sherpa-onnx-wasm-main-tts.js');
      importScripts(BASE + 'tts/sherpa-onnx-tts.js');
      self.onmessage = function (e: any) {
        const d = e.data;
        if (d.type !== 'generate' || !tts) return;
        try {
          const audio = tts.generateWithConfig('', {
            phonemeCodepoints: d.phonemeCodepoints, sid: 0, speed: d.speed || 1.0,
          });
          const samples = audio.samples;
          self.postMessage({ type: 'result', samples: samples, sampleRate: tts.sampleRate }, [samples.buffer]);
        } catch (err: any) {
          self.postMessage({ type: 'error', message: String(err && err.message || err) });
        }
      };`;
    worker = new Worker(URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' })));
    const ready = new Promise((resolve: any, reject: any) => {
      worker.onmessage = (e: any) => {
        const d = e.data;
        if (d.type === 'progress' && d.status) onStatus && onStatus('Voice model: ' + d.status);
        if (d.type === 'ready') resolve(d);
        if (d.type === 'error') {
          if (pending) { pending.reject(new Error(d.message)); pending = null; }
          else reject(new Error(d.message));
        }
        if (d.type === 'result' && pending) { pending.resolve(d); pending = null; }
      };
      worker.onerror = () => reject(new Error('Voice worker failed to load.'));
    });
    const info = await ready;
    const phonOk = await phonReady;
    if (!phonOk) throw new Error('Phonemizer failed to start.');
    onStatus && onStatus('Aries voice ready. Synthesis runs locally on your device.');
    return info;
  })();
  loadPromise.catch(() => { loadPromise = null; });
  return loadPromise;
}

async function synthesize(text: any, speed: any, onStatus: any) {
  const info = await load(onStatus);
  const sentences = (window as Any).piperPhonemize(text, info.lang || 'en-us');
  if (!sentences) throw new Error('Phonemization failed.');
  const phonemeCodepoints = sentences.filter((s: any) => s.length > 0);
  if (!phonemeCodepoints.length) throw new Error('Nothing to say.');
  onStatus && onStatus('Rendering in Aries voice…');
  return new Promise((resolve: any, reject: any) => {
    pending = { resolve, reject };
    worker.postMessage({ type: 'generate', phonemeCodepoints, speed: speed || 1 });
  });
}

export const AriesTTS = { synthesize, load };
