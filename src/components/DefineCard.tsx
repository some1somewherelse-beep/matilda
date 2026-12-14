import { useAiWork } from '../hooks/useAiWork';
import { define, headword, type Definition } from '../lib/define';
import { useEffect, useRef, useState } from 'react';
import type { Settings, StoredBook } from '../lib/types';
import { aiKeys, hasAi } from '../lib/settings';

export function DefineCard({
  word,
  sentence,
  book,
  settings,
  onClose,
}: {
  word: string;
  sentence: string;
  book: StoredBook;
  settings: Settings;
  onClose: () => void;
}) {
  const [st, setSt] = useState<{ def?: Definition | null; error?: string }>({});
  const [ctx, setCtx] = useState<{
    busy?: boolean;
    text?: string;
    error?: string;
  }>({});
  const work = useAiWork(settings.aiProvider);
  const w = headword(word);
  useEffect(() => setCtx({}), [word, sentence]);
  const explain = async () => {
    setCtx({ busy: true });
    try {
      const { explainWord } = await import('../lib/ai');
      setCtx({ text: await explainWord(aiKeys(settings), book, w, sentence) });
    } catch (e) {
      setCtx({ error: (e as Error).message });
    }
  };
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({
      block: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, [st]);
  useEffect(() => {
    const ac = new AbortController();
    setSt({});
    define(word, ac.signal).then(
      (def) => setSt({ def }),
      (e: Error) =>
        e.name !== 'AbortError' &&
        setSt({
          error: navigator.onLine ? e.message : 'You’re offline, so the dictionary can’t be reached.',
        }),
    );
    return () => ac.abort();
  }, [word]);
  return (
    <aside className="define" aria-live="polite" ref={box}>
      <header className="define__head">
        <h2>
          {st.def?.word ?? w} {st.def?.phonetic && <span className="define__ph">{st.def.phonetic}</span>}
        </h2>
        <button className="btn btn--ghost btn--sm" aria-label="Close the definition" onClick={onClose}>
          ×
        </button>
      </header>
      {st.error ? (
        <p className="hint hint--error">{st.error}</p>
      ) : st.def === undefined ? (
        <p className="hint">Looking it up…</p>
      ) : st.def === null ? (
        <p className="hint">No entry in the everyday dictionary. Names and older words are often missing.</p>
      ) : (
        <ol className="define__senses">
          {st.def.senses.map((x, i) => (
            <li key={i}>
              <em>{x.pos}</em> {x.text}
              {x.example && <span className="define__ex"> “{x.example}”</span>}
            </li>
          ))}
        </ol>
      )}
      {ctx.text ? (
        <p className="define__ctx">
          <em>In this sentence:</em> {ctx.text}
        </p>
      ) : ctx.error ? (
        <p className="hint hint--error">{ctx.error}</p>
      ) : (
        hasAi(settings) && (
          <p className="hint">
            <button className="link" disabled={ctx.busy} onClick={() => void explain()}>
              {ctx.busy ? (work ?? 'Thinking…') : 'Explain it in this sentence'}
            </button>
          </p>
        )
      )}
      <p className="hint">
        <a href={`https://en.wiktionary.org/wiki/${encodeURIComponent(w)}`} target="_blank" rel="noreferrer">
          More on Wiktionary, including older senses
        </a>
      </p>
    </aside>
  );
}
