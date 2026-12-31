// Frozen In Flames: Ignition — shared typed store and event bus.
// The Svelte shell, React islands, audio engine, and visual engine all
// read and write through here. One state, no duplicated copies.
import type { Project } from './types';

export interface MixerSnapshot {
  project: Project;
  selectedTrackId: string;
  levels: Record<string, number>;
  rackTargetId?: string;
}

export interface StudioActions {
  setTrackVolume(id: string, value: number, commit: boolean): void;
  setTrackPan(id: string, value: number, commit: boolean): void;
  setTrackSend(id: string, kind: 'reverb' | 'delay', value: number, commit: boolean): void;
  setTrackBus(id: string, busId: string): void;
  toggleTrackMute(id: string): void;
  toggleTrackSolo(id: string): void;
  selectTrack(id: string): void;
  setBusVolume(id: string, value: number, commit: boolean): void;
  setBusPan(id: string, value: number, commit: boolean): void;
  toggleBusMute(id: string): void;
  toggleBusSolo(id: string): void;
  setFxParam(trackId: string, key: string, value: number, commit: boolean): void;
  setPluginParam(ownerId: string, pluginId: string, key: string, value: number, commit: boolean): void;
  togglePluginBypass(ownerId: string, pluginId: string): void;
  movePlugin(ownerId: string, pluginId: string, dir: number): void;
  removePlugin(ownerId: string, pluginId: string): void;
  setMacro(value: number, commit: boolean): void;
}

type Listener<T> = (value: T) => void;

class Channel<T> {
  private value: T | null = null;
  private listeners = new Set<Listener<T>>();
  publish(value: T): void {
    this.value = value;
    for (const fn of this.listeners) fn(value);
  }
  subscribe(fn: Listener<T>): () => void {
    this.listeners.add(fn);
    if (this.value !== null) fn(this.value);
    return () => this.listeners.delete(fn);
  }
  current(): T | null { return this.value; }
}

export const mixerChannel = new Channel<MixerSnapshot>();
export const fxChannel = new Channel<MixerSnapshot>();

let actions: StudioActions | null = null;
export function registerActions(next: StudioActions): void { actions = next; }
export function studioActions(): StudioActions {
  if (!actions) throw new Error('Studio actions not registered yet');
  return actions;
}
