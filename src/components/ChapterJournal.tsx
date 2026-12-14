import { useEffect, useRef, useState } from 'react';
import { getJournal, saveJournal } from '../lib/storage';

/** "Your thoughts on this chapter": a small note that saves as you type. */
export function ChapterJournal({ bookId, chapter, initial, onSaved }: { bookId: string; chapter: number; initial?: string; onSaved?: (text: string) => void }) {
  const [text, setText] = useState(initial ?? '');
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');
  const loaded = useRef(initial !== undefined);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<string | null>(null);
  useEffect(() => {
    if (loaded.current) return;
    let live = true;
    void getJournal(bookId).then((j) => {
      if (!live) return;
      loaded.current = true;
      setText((t) => t || (j.entries[chapter] ?? ''));
    });
    return () => {
      live = false;
    };
  }, [bookId, chapter]);
  const flush = () => {
    window.clearTimeout(timer.current);
    const v = pending.current;
    if (v === null) return;
    pending.current = null;
    void saveJournal(bookId, chapter, v).then(() => {
      setState('saved');
      onSaved?.(v);
    });
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  // Save anything still waiting when the card closes.
  useEffect(() => () => flushRef.current(), []);
  const id = `journal-${bookId}-${chapter}`;
  return (
    <div className="journal">
      <label htmlFor={id}>Your thoughts on this chapter</label>
      <textarea
        id={id}
        className="field"
        rows={3}
        value={text}
        placeholder="What happened, what struck you, what to come back to"
        onChange={(e) => {
          setText(e.target.value);
          setState('saving');
          pending.current = e.target.value;
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => flushRef.current(), 500);
        }}
        onBlur={() => flushRef.current()}
        // Keys typed here are for the note, not the reader (Esc still closes the drawer).
        onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
      />
      <p className="journal__saved" aria-live="polite">
        {state === 'saved' ? 'Saved' : ''}
      </p>
    </div>
  );
}
