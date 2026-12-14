import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useDialog } from '../hooks/useDialog';
import { OnDeviceToggle } from './OnDevice';
import { TidyEmailOption } from './TidyEmail';
import { detectThread } from '../lib/email';

const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

/**
 * `title` is what the reader typed (perhaps nothing); `html` is the formatting the text was pasted with, while the text is unchanged;
 * `tidy` is false when the text is an email thread the reader chose to keep as it is.
 */
export function PasteDialog({
  onClose,
  onSave,
}: {
  onClose: () => void;
  onSave: (title: string, text: string, html?: string, onDevice?: boolean, tidy?: boolean) => void;
}) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [onDevice, setOnDevice] = useState(false);
  const [tidy, setTidy] = useState(true);
  const later = useDeferredValue(text);
  const messages = useMemo(() => detectThread(later), [later]);
  const words = text.split(/\s+/).filter(Boolean).length;
  const card = useRef<HTMLFormElement>(null);
  // The formatted copy of the last paste, used only while the box still holds exactly what was pasted.
  const pasted = useRef<{ html: string; text: string } | null>(null);
  useDialog(card, true, 'textarea');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal" onClick={onClose}>
      <form
        className="modal__card modal__card--wide"
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-label="Paste text"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (words)
            onSave(
              title.trim(),
              text,
              pasted.current && same(pasted.current.text, text) ? pasted.current.html : undefined,
              onDevice,
              (later === text ? messages : detectThread(text)) > 0 && tidy,
            );
        }}
      >
        <h2>Paste text</h2>
        <label>
          Title
          <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Optional" />
        </label>
        <label>
          Text
          <textarea
            className="field field--area"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const html = e.clipboardData.getData('text/html');
              pasted.current = html ? { html, text: e.clipboardData.getData('text/plain') } : null;
            }}
            autoFocus
            placeholder="An article, an email thread, a chapter…"
          />
        </label>
        {messages > 0 && <TidyEmailOption messages={messages} checked={tidy} onChange={setTidy} />}
        <OnDeviceToggle checked={onDevice} onChange={setOnDevice} />
        <div className="row row--between">
          <span className="muted">{words.toLocaleString()} words</span>
          <div className="row">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn--primary" disabled={!words}>
              Add to shelf
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
