import { useRef } from 'react';
import { useDialog } from '../hooks/useDialog';

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  useDialog(card);
  const rows: [string, string][] = [
    ['Space', 'Read or pause'],
    ['← →', 'Back or forward a sentence'],
    ['Shift ← →', 'Back or forward a word'],
    ['↑ ↓', 'Faster or slower'],
    ['[ ]', 'Previous or next chapter'],
    ['C', 'Chapters'],
    ['F or /', 'Search the book, or go to a page'],
    ['Q', 'Save the current sentence as a quote'],
    ['D', 'Look up the current word'],
    ['A', 'Ask a question about this document'],
    ['B', 'Bookmark this place, or remove the bookmark'],
    ['L', 'Listen along on or off'],
    ['S', 'Study this passage (when the study page is on)'],
    ['Esc', 'Pause, close, or go back'],
  ];
  return (
    <div className="modal" onClick={onClose}>
      <div ref={card} className="modal__card" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
        <h2>Keyboard shortcuts</h2>
        <dl className="keys">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="muted">On a phone: tap the page to read or pause, swipe right to go back a sentence, swipe left to skip one.</p>
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

/** A dictionary entry for one word picked on the paused page. */
