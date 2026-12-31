// Frozen In Flames: Ignition — shared typed model.
// One project shape across Svelte shell, React islands, audio engine,
// visual engine, and the cloud client. Project JSON stays compatible
// with every earlier phase.

export type TrackType = 'drums' | 'bass' | 'keys' | 'marxophone' | 'audio' | 'tts';

export interface NoteEvent {
  step: number;
  midi: number;
  len: number;
  vel: number;
  slideTo?: number;
}

export interface Clip {
  id: string;
  name: string;
  startStep: number;
  offset?: number;
  rate?: number;
  duration?: number;
  blobKey?: string;
  fadeIn?: number;
  fadeOut?: number;
  [key: string]: unknown;
}

export interface FxState {
  preset: string;
  gate: number;
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  comp: number;
  deess: number;
  saturation: number;
  doubler: number;
  reverb: number;
  delay: number;
  freeze: number;
  [key: string]: unknown;
}

export interface PluginInsert {
  id: string;
  type: string;
  bypass: boolean;
  params: Record<string, number>;
}

export interface Track {
  id: string;
  type: TrackType;
  name: string;
  color?: string;
  volume: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  arm?: boolean;
  busId: string;
  sends: { reverb: number; delay: number };
  pattern: Record<string, number[]>;
  notes: NoteEvent[];
  clips: Clip[];
  takes: Clip[];
  fx: FxState;
  plugins: PluginInsert[];
  automation: Record<string, { step: number; value: number }[]>;
  [key: string]: unknown;
}

export interface Bus {
  id: string;
  name: string;
  volume: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  fx: FxState;
  plugins: PluginInsert[];
  [key: string]: unknown;
}

export interface Pattern {
  id: string;
  name: string;
  bars: number;
  [key: string]: unknown;
}

export interface Project {
  title: string;
  bpm: number;
  key: number;
  mode: string;
  timeSignature: string;
  swing: number;
  followAction: string;
  patternBars: number;
  arrangementBars: number;
  playMode: string;
  activePatternId: string;
  tracks: Track[];
  buses: Bus[];
  patterns: Pattern[];
  playlist: { id: string; patternId: string; startBar: number; bars: number }[];
  scenes: { id: string; name: string; patternId: string }[];
  [key: string]: unknown;
}

export interface VisualSettings {
  reducedMotion: boolean;
  disableFlashing: boolean;
}

export type IntensityBand = 'calm' | 'vivid' | 'full';
