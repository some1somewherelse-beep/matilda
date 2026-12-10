import { useId, useRef } from 'react';
import { SPEED_PRESETS } from '../lib/settings';

const MIN = 200;
const MAX = 1000;
const SNAP = 30;

/** 200–1000 wpm, moves smoothly, and settles on the 200-step presets when close. */
export function SpeedSlider({ value, onChange, compact = false }: { value: number; onChange: (v: number) => void; compact?: boolean }) {
  const id = useId();
  const last = useRef(value);
  const dragging = useRef(false);
  const pct = ((value - MIN) / (MAX - MIN)) * 100;

  const handle = (raw: number) => {
    // Snap to presets while dragging; arrow keys move in plain steps of 10.
    const near = dragging.current ? SPEED_PRESETS.find((p) => Math.abs(p - raw) <= SNAP) : undefined;
    const v = near ?? Math.round(raw / 10) * 10;
    if (near && last.current !== near) navigator.vibrate?.(4);
    last.current = v;
    onChange(v);
  };

  return (
    <div className={`speed ${compact ? 'speed--compact' : ''}`}>
      <label htmlFor={id} className="speed__label">
        <span className="speed__value">{value}</span> words a minute
      </label>
      <div className="speed__track" style={{ ['--pct' as string]: `${pct}%` }}>
        <input
          id={id}
          type="range"
          min={MIN}
          max={MAX}
          step={10}
          value={value}
          onPointerDown={() => (dragging.current = true)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
          onChange={(e) => handle(Number(e.target.value))}
          aria-valuetext={`${value} words per minute`}
        />
        <div className="speed__ticks" aria-hidden="true">
          {SPEED_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              tabIndex={-1}
              className={`speed__tick ${p === value ? 'is-on' : ''}`}
              style={{ left: `${((p - MIN) / (MAX - MIN)) * 100}%` }}
              onClick={() => onChange(p)}
            >
              <span>{p}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
