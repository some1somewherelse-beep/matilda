import { useEffect, useRef } from 'react';
import { useAi } from '../hooks/useAi';
import { useAiWork } from '../hooks/useAiWork';
import { getAi } from '../lib/storage';
import { aiKeys, hasAi } from '../lib/settings';
import { openAiSettings } from '../lib/openAi';
import { sentenceEndAfter, type Tokenized } from '../lib/rsvp';
import type { Settings, StoredBook } from '../lib/types';

const text = (tk: Tokenized, a: number, b: number) =>
  tk.tokens
    .slice(a, b)
    .map((t) => t.text)
    .join(' ');

/** "Say it plainly": the sentence at `start` in plain modern English, under the paused page. */
export function Plainly({ book, tk, start, settings, onClose }: { book: StoredBook; tk: Tokenized; start: number; settings: Settings; onClose: () => void }) {
  const work = useAiWork(settings.aiProvider);
  const end = sentenceEndAfter(tk.tokens, start) + 1;
  // About 150 words before, within the chapter, so "he" and "she" can be worked out.
  const from = Math.max(tk.chapterStart[tk.tokens[start]?.chapter ?? 0] ?? 0, start - 150);
  const ai = useAi<string>('plainly', book.id, start, async (signal) =>
    (await import('../lib/ai')).plainly(aiKeys(settings), book, text(tk, start, end), text(tk, from, start), signal),
  );
  const ready = hasAi(settings);
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void getAi<string>('plainly', book.id, start).then((v) => live && v === undefined && void ai.start());
    return () => {
      live = false;
    };
  }, [book.id, start, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [ai.data, ai.busy]);

  return (
    <aside className="plainly" aria-live="polite" ref={box}>
      <header className="plainly__head">
        <h2>Said plainly</h2>
        <button className="btn btn--ghost btn--sm" aria-label="Close the paraphrase" onClick={onClose}>
          ×
        </button>
      </header>
      {!ready ? (
        <p className="hint">
          <button className="link" onClick={openAiSettings}>
            Add a free AI key in Settings to have hard sentences said plainly
          </button>
        </p>
      ) : ai.data ? (
        <>
          <p className="plainly__text">{ai.data}</p>
          <p className="plainly__note">A paraphrase to help you follow, not one to quote</p>
        </>
      ) : ai.error ? (
        <p className="hint hint--error">
          {ai.error}{' '}
          {!/kept on this device only/.test(ai.error) && (
            <button className="link" onClick={() => void ai.start()}>
              Try again
            </button>
          )}
        </p>
      ) : (
        <p className="hint">{work ?? 'Putting it plainly…'}</p>
      )}
    </aside>
  );
}
