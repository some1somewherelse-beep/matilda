import { useId } from 'react';

/** The paste dialog's “Tidy this email thread” tick box, shown when the pasted text is an email thread. */
export function TidyEmailOption({ messages, checked, onChange }: { messages: number; checked: boolean; onChange: (on: boolean) => void }) {
  const hint = useId();
  return (
    <div className="tidy-email">
      <label className="tidy-email__label">
        <input type="checkbox" checked={checked} aria-describedby={hint} onChange={(e) => onChange(e.target.checked)} />
        <span>Tidy this email thread ({messages} messages, oldest first)</span>
      </label>
      <small className="hint" id={hint}>
        Each message gets its own section with the sender and time. Repeated quotes, signatures, disclaimers and “Sent from my…” lines are taken out.
      </small>
    </div>
  );
}
