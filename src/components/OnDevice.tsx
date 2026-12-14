import { useId, useState } from 'react';
import { setConfidential } from '../lib/storage';
import type { BookMeta } from '../lib/types';

const EXPLAIN = 'Never synced to your other devices, and never sent to Gemini or Claude. The on-device model, Ollama and dictionary look-ups still work.';

/** The “Keep on this device only” switch, with what it does beside it. Controlled, for the paste dialog. */
export function OnDeviceToggle({ checked, onChange, busy }: { checked: boolean; onChange: (on: boolean) => void; busy?: boolean }) {
  const hint = useId();
  return (
    <div className="ondevice">
      <label className="toggle">
        <span>
          <LockIcon /> Keep on this device only
        </span>
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          aria-busy={busy || undefined}
          aria-describedby={hint}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="toggle__ui" aria-hidden="true" />
      </label>
      <small className="hint" id={hint}>
        {EXPLAIN}
      </small>
    </div>
  );
}

/** The switch on a book's spread: saves at once, and removes any copy already on the sync server. */
export function OnDeviceSwitch({ meta, onChanged }: { meta: BookMeta; onChanged?: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <OnDeviceToggle
      checked={!!meta.confidential}
      busy={busy}
      onChange={async (on) => {
        // Not disabled while saving, so keyboard focus stays on the switch.
        if (busy) return;
        setBusy(true);
        try {
          await setConfidential(meta.id, on);
        } finally {
          setBusy(false);
          onChanged?.();
        }
      }}
    />
  );
}

/** A small padlock for a book kept on this device only (on its spine and in the reader bar). */
export function OnDeviceLock({ className = '' }: { className?: string }) {
  return (
    <span className={`ondevice-lock ${className}`} title="Kept on this device only">
      <LockIcon />
      <span className="sr-only">Kept on this device only</span>
    </span>
  );
}

function LockIcon() {
  return (
    <svg
      className="ondevice__icon"
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="5" y="11" width="14" height="9" rx="1.5" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}
