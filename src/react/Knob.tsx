// Frozen In Flames: Ignition — rotary knob, React island primitive.
// Drag vertically, wheel, arrow keys, double-click reset, glow ring.
import { useRef, useState } from 'react';

export interface KnobProps {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  reset?: number;
  format?: (v: number) => string;
  onInput: (v: number) => void;
  onCommit: (v: number) => void;
}

export function Knob(props: KnobProps): React.JSX.Element {
  const step = props.step ?? (props.max - props.min) / 100;
  const [glow, setGlow] = useState(false);
  const drag = useRef<{ y: number; value: number } | null>(null);
  const frac = (props.value - props.min) / (props.max - props.min);
  const clampStep = (v: number): number =>
    Math.min(props.max, Math.max(props.min, Math.round(v / step) * step));
  const fmt = props.format ?? ((v: number) => String(Math.round(v * 100) / 100));

  return (
    <div className="knob-wrap">
      <div
        className={'knob' + (glow ? ' glow' : '')}
        tabIndex={0}
        role="slider"
        aria-label={props.label}
        aria-valuemin={props.min}
        aria-valuemax={props.max}
        aria-valuenow={Math.round(props.value * 1000) / 1000}
        aria-valuetext={fmt(props.value)}
        style={{ ['--knob-frac' as string]: frac.toFixed(3) }}
        onPointerDown={(e) => {
          drag.current = { y: e.clientY, value: props.value };
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          setGlow(true);
          e.preventDefault();
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          props.onInput(clampStep(drag.current.value + ((drag.current.y - e.clientY) / 140) * (props.max - props.min)));
        }}
        onPointerUp={() => {
          drag.current = null;
          setGlow(false);
          props.onCommit(props.value);
        }}
        onWheel={(e) => {
          const v = clampStep(props.value + (e.deltaY < 0 ? 1 : -1) * step * 2);
          props.onInput(v);
          props.onCommit(v);
        }}
        onKeyDown={(e) => {
          let v: number | null = null;
          if (e.key === 'ArrowUp' || e.key === 'ArrowRight') v = clampStep(props.value + step);
          if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') v = clampStep(props.value - step);
          if (v !== null) {
            e.preventDefault();
            props.onInput(v);
            props.onCommit(v);
          }
        }}
        onDoubleClick={() => {
          if (props.reset !== undefined) {
            props.onInput(props.reset);
            props.onCommit(props.reset);
          }
        }}
      >
        <span
          className="knob-pointer"
          style={{ transform: `rotate(${-135 + frac * 270}deg)` }}
        />
      </div>
      <span className="knob-label">{props.label}</span>
      <span className="knob-value">{fmt(props.value)}</span>
    </div>
  );
}
