import { useEffect, useRef } from 'react';
import type { ParaNote } from '../lib/types';
import type { Tokenized } from '../lib/rsvp';
import type { NoteHit } from '../lib/editionNotes';

/** Space and Enter on a note's buttons belong to the button, not to the reader's play key. */
const keepKeys = (e: React.KeyboardEvent) => {
  if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
};

/** The small superscript marker after a word that carries one of the edition's notes. */
export function NoteMarker({ note, id, open, onToggle }: { note: ParaNote; id: string; open: boolean; onToggle: () => void }) {
  return (
    <sup className="note-ref">
      <button
        type="button"
        className={`note-ref__btn ${open ? 'is-open' : ''}`}
        data-note={id}
        aria-label={`Note ${note.label}`}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        onKeyDown={keepKeys}
      >
        {note.label}
      </button>
    </sup>
  );
}

/** One of the edition's notes, shown below its paragraph on the paused page. */
export function NoteCard({ note, onClose }: { note: ParaNote; onClose: () => void }) {
  const box = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const frame = requestAnimationFrame(() => showWhole(box.current));
    // Esc closes the note rather than leaving the book.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKey, true);
    };
  }, []);
  return (
    <aside className="define note-card" aria-label={`Note ${note.label}`} aria-live="polite" ref={box} onKeyDown={keepKeys}>
      <header className="define__head">
        <h2>Note {note.label}</h2>
        <button type="button" className="btn btn--ghost btn--sm" aria-label="Close the note" onClick={onClose}>
          Close
        </button>
      </header>
      <p className="note-card__text">{note.text}</p>
    </aside>
  );
}

/** Scroll the paused page just enough to show the whole card, clear of the faded edges, but never past its top. */
function showWhole(card: HTMLElement | null) {
  const box = card?.closest('.sheet__paused');
  if (!card || !box) return;
  const c = card.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const edge = 24;
  const down = Math.min(c.bottom + edge - b.bottom, c.top - edge - b.top);
  if (down > 0) box.scrollTop += down;
}

/** Search results from the edition's notes, for the drawer's search tab. */
export function NoteHits({
  hits,
  tk,
  chapterTitle,
  onJumpTo,
}: {
  hits: NoteHit[];
  tk: Tokenized;
  chapterTitle: (c: number) => string;
  onJumpTo: (index: number) => void;
}) {
  if (!hits.length) return null;
  return (
    <section className="search__group note-hits">
      <h3 className="search__ch">
        In the edition’s notes{' '}
        <span className="search__n">
          {hits.length} {hits.length === 1 ? 'match' : 'matches'}
        </span>
      </h3>
      <ul className="search__results">
        {hits.map((h, k) => (
          <li key={`${h.index}-${k}`}>
            <button onClick={() => onJumpTo(h.index)}>
              <span className="search__snip">
                <span className="note-hits__label">
                  {chapterTitle(h.chapter)}, note {h.label}:
                </span>{' '}
                {h.before}
                <mark>{h.hit}</mark>
                {h.after}
              </span>
              {tk.tokens[h.index]?.page && <span className="search__pg">page {tk.tokens[h.index].page}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
