// Frozen In Flames: Ignition — React 19 islands inside the Svelte shell.
// Mixer channel strips and the effects rack render here, reading the
// shared typed store and writing back through studio actions.
// One project state; no duplicated copies between frameworks.
import { useEffect, useState } from 'react';
import { Knob } from './Knob';
import {
  mixerChannel,
  fxChannel,
  studioActions,
  type MixerSnapshot,
} from '../lib/store';
import { FIFCore } from '../lib/core';
import type { Bus, Track } from '../lib/types';

function useSnapshot(channel: typeof mixerChannel): MixerSnapshot | null {
  const [snap, setSnap] = useState<MixerSnapshot | null>(channel.current());
  useEffect(() => channel.subscribe(setSnap), [channel]);
  return snap;
}

function dbLabel(v: number): string {
  return v <= 0.001 ? '-∞' : (20 * Math.log10(v)).toFixed(1) + ' dB';
}

function Fader(props: {
  label: string;
  value: number;
  onInput: (v: number) => void;
  onCommit: (v: number) => void;
}): React.JSX.Element {
  return (
    <div className="fader-wrap">
      <span className="fader-label">{props.label}</span>
      <input
        type="range"
        className="fader"
        min={0}
        max={1.25}
        step={0.01}
        value={props.value}
        aria-label={props.label}
        onChange={(e) => props.onInput(parseFloat(e.target.value))}
        onPointerUp={(e) => props.onCommit(parseFloat((e.target as HTMLInputElement).value))}
        onKeyUp={(e) => props.onCommit(parseFloat((e.target as HTMLInputElement).value))}
      />
      <span className="knob-value">{dbLabel(props.value)}</span>
    </div>
  );
}

function TrackStrip(props: { track: Track; snap: MixerSnapshot }): React.JSX.Element {
  const t = props.track;
  const a = studioActions();
  const level = props.snap.levels[t.id] ?? 0;
  return (
    <div
      className={'strip' + (props.snap.selectedTrackId === t.id ? ' selected' : '')}
      style={{ borderTop: `4px solid ${t.color ?? '#47c2ff'}` }}
      onClick={() => a.selectTrack(t.id)}
    >
      <h4>{t.name}</h4>
      <div className="strip-meter">
        <i style={{ width: `${Math.round(level * 100)}%` }} />
      </div>
      <select
        aria-label={`${t.name} bus routing`}
        value={t.busId}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => a.setTrackBus(t.id, e.target.value)}
      >
        <option value="master">Master</option>
        {(props.snap.project.buses ?? []).map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      <div className="strip-knobs">
        <Knob
          label="Pan"
          min={-1}
          max={1}
          step={0.01}
          value={t.pan}
          reset={0}
          format={(v) => (Math.abs(v) < 0.01 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`)}
          onInput={(v) => a.setTrackPan(t.id, v, false)}
          onCommit={(v) => a.setTrackPan(t.id, v, true)}
        />
        <Knob
          label="Verb send"
          min={0}
          max={1}
          step={0.01}
          value={t.sends.reverb}
          reset={0}
          format={(v) => `${Math.round(v * 100)}%`}
          onInput={(v) => a.setTrackSend(t.id, 'reverb', v, false)}
          onCommit={(v) => a.setTrackSend(t.id, 'reverb', v, true)}
        />
        <Knob
          label="Dly send"
          min={0}
          max={1}
          step={0.01}
          value={t.sends.delay}
          reset={0}
          format={(v) => `${Math.round(v * 100)}%`}
          onInput={(v) => a.setTrackSend(t.id, 'delay', v, false)}
          onCommit={(v) => a.setTrackSend(t.id, 'delay', v, true)}
        />
      </div>
      <Fader
        label={`${t.name} volume`}
        value={t.volume}
        onInput={(v) => a.setTrackVolume(t.id, v, false)}
        onCommit={(v) => a.setTrackVolume(t.id, v, true)}
      />
      <div className="strip-btns">
        <button
          className={'btn small' + (t.mute ? ' primary' : ' ghost')}
          onClick={(e) => {
            e.stopPropagation();
            a.toggleTrackMute(t.id);
          }}
        >
          M
        </button>
        <button
          className={'btn small' + (t.solo ? ' primary' : ' ghost')}
          onClick={(e) => {
            e.stopPropagation();
            a.toggleTrackSolo(t.id);
          }}
        >
          S
        </button>
      </div>
    </div>
  );
}

function BusStrip(props: { bus: Bus }): React.JSX.Element {
  const b = props.bus;
  const a = studioActions();
  return (
    <div className="strip bus-strip" style={{ borderTop: '4px solid #ffd27a' }}>
      <h4>{b.name}</h4>
      <div className="strip-meter">
        <i />
      </div>
      <div className="strip-knobs">
        <Knob
          label="Pan"
          min={-1}
          max={1}
          step={0.01}
          value={b.pan ?? 0}
          reset={0}
          format={(v) => (Math.abs(v) < 0.01 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`)}
          onInput={(v) => a.setBusPan(b.id, v, false)}
          onCommit={(v) => a.setBusPan(b.id, v, true)}
        />
      </div>
      <Fader
        label={`${b.name} volume`}
        value={b.volume ?? 0.8}
        onInput={(v) => a.setBusVolume(b.id, v, false)}
        onCommit={(v) => a.setBusVolume(b.id, v, true)}
      />
      <div className="strip-btns">
        <button className={'btn small' + (b.mute ? ' primary' : ' ghost')} onClick={() => a.toggleBusMute(b.id)}>
          M
        </button>
        <button className={'btn small' + (b.solo ? ' primary' : ' ghost')} onClick={() => a.toggleBusSolo(b.id)}>
          S
        </button>
      </div>
    </div>
  );
}

export function MixerIsland(): React.JSX.Element {
  const snap = useSnapshot(mixerChannel);
  if (!snap) return <p className="hint">Mixer loading…</p>;
  return (
    <div className="mixer-strips">
      {snap.project.tracks.map((t) => (
        <TrackStrip key={t.id} track={t} snap={snap} />
      ))}
      {(snap.project.buses ?? []).map((b) => (
        <BusStrip key={b.id} bus={b} />
      ))}
    </div>
  );
}

const FX_DEFS: [string, string, number, number, number][] = [
  ['gate', 'Gate threshold', -60, 0, 1],
  ['eqLow', 'EQ low', -12, 12, 0.5],
  ['eqMid', 'EQ mid', -12, 12, 0.5],
  ['eqHigh', 'EQ high', -12, 12, 0.5],
  ['comp', 'Compression', 0, 1, 0.01],
  ['deess', 'De-ess', 0, 1, 0.01],
  ['saturation', 'Saturation', 0, 1, 0.01],
  ['doubler', 'Doubler', 0, 1, 0.01],
  ['reverb', 'Reverb', 0, 1, 0.01],
  ['delay', 'Delay', 0, 1, 0.01],
  ['freeze', 'Freeze sustain', 0, 1, 0.01],
];

export function EffectsIsland(): React.JSX.Element {
  const snap = useSnapshot(fxChannel);
  const [macro, setMacro] = useState(0.3);
  if (!snap) return <p className="hint">Effects loading…</p>;
  const a = studioActions();
  const track =
    snap.project.tracks.find((t) => t.id === snap.selectedTrackId) ?? snap.project.tracks[0];
  if (!track) return <p className="hint">No track selected.</p>;
  const defaults = (FIFCore as { defaultFx: () => Record<string, number | string> }).defaultFx();
  return (
    <div>
      <div className="row wrap" style={{ marginBottom: '0.8rem' }}>
        <Knob
          label="Macro · Heat"
          min={0}
          max={1}
          step={0.01}
          value={macro}
          reset={0.3}
          format={(v) => `${Math.round(v * 100)}%`}
          onInput={(v) => {
            setMacro(v);
            a.setMacro(v, false);
          }}
          onCommit={(v) => a.setMacro(v, true)}
        />
        <span className="status">
          Macro drives saturation, reverb, delay, and compression on {track.name}.
        </span>
      </div>
      <div className="fx-grid">
        {FX_DEFS.map(([key, label, min, max, step]) => (
          <div className="fx" key={key}>
            <Knob
              label={label}
              min={min}
              max={max}
              step={step}
              value={Number(track.fx[key] ?? 0)}
              reset={Number(defaults[key])}
              onInput={(v) => a.setFxParam(track.id, key, v, false)}
              onCommit={(v) => a.setFxParam(track.id, key, v, true)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

const PARAM_RANGES: Record<string, [number, number]> = {
  gain: [0, 2],
  low: [-12, 12],
  mid: [-12, 12],
  high: [-12, 12],
  cutoff: [200, 16000],
  resonance: [0.1, 8],
  time: [0.05, 1.5],
};

export function RackIsland(): React.JSX.Element {
  const snap = useSnapshot(fxChannel);
  if (!snap) return <p className="hint">Rack loading…</p>;
  const a = studioActions();
  const owner =
    [...snap.project.tracks, ...(snap.project.buses ?? [])].find(
      (x) => x.id === (snap.rackTargetId ?? snap.selectedTrackId),
    ) ?? snap.project.tracks[0];
  if (!owner) return <p className="hint">No rack target.</p>;
  const plugins = owner.plugins ?? [];
  const types = (FIFCore as { PLUGIN_TYPES: Record<string, { label: string }> }).PLUGIN_TYPES;
  if (!plugins.length) {
    return (
      <p className="hint">
        Empty rack on {owner.name}. Add a module and it inserts after the Vocal Nine chain, in
        order.
      </p>
    );
  }
  return (
    <div>
      {plugins.map((plugin, idx) => (
        <div key={plugin.id} className={'plugin-item' + (plugin.bypass ? ' bypassed' : '')}>
          <h4>
            {idx + 1}. {types[plugin.type]?.label ?? plugin.type}
          </h4>
          <div className="plugin-params">
            {Object.entries(plugin.params).map(([key, value]) => {
              const [lo, hi] = PARAM_RANGES[key] ?? [0, 1];
              return (
                <Knob
                  key={key}
                  label={key}
                  min={lo}
                  max={hi}
                  step={(hi - lo) / 100}
                  value={value}
                  onInput={(v) => a.setPluginParam(owner.id, plugin.id, key, v, false)}
                  onCommit={(v) => a.setPluginParam(owner.id, plugin.id, key, v, true)}
                />
              );
            })}
          </div>
          <div className="row wrap">
            <button className="btn small ghost" onClick={() => a.togglePluginBypass(owner.id, plugin.id)}>
              {plugin.bypass ? 'Enable' : 'Bypass'}
            </button>
            <button className="btn small ghost" onClick={() => a.movePlugin(owner.id, plugin.id, -1)}>
              ↑ Move
            </button>
            <button className="btn small ghost" onClick={() => a.movePlugin(owner.id, plugin.id, 1)}>
              ↓ Move
            </button>
            <button className="btn small ghost" onClick={() => a.removePlugin(owner.id, plugin.id)}>
              Remove
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
