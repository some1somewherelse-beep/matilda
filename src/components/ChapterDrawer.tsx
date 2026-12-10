import { useEffect, useMemo, useRef, useState } from 'react';
import type { Settings, StoredBook } from '../lib/types';
import { estimateMs, formatDuration, type Tokenized } from '../lib/rsvp';
import { Icon } from './Icon';

interface Props {
  open: boolean;
  onClose: () => void;
  book: StoredBook;
  tk: Tokenized;
  current: number;
  settings: Settings;
  onJump: (chapter: number) => void;
  onJumpTo: (index: number) => void;
  onSummarise: (chapter: number) => void;
  summaryFor: (chapter: number) => string | undefined;
  summaryBusy: number | null;
  summaryError: { chapter: number; message: string } | null;
  onOpenSettings: () => void;
}

export function ChapterDrawer(p: Props) {
  const [tab, setTab] = useState<'chapters' | 'search'>('chapters');
  const [q, setQ] = useState('');
  const list = useRef<HTMLOListElement>(null);

  const durations = useMemo(
    () =>
      p.tk.chapterStart.map((s, c) => {
        const e = p.tk.chapterStart[c + 1] ?? p.tk.tokens.length;
        return { words: e - s, ms: estimateMs(p.tk.tokens, s, e, p.settings) };
      }),
    // Only the speed and pause settings affect timing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.tk, p.settings.wpm, p.settings.pauseStrength],
  );

  useEffect(() => {
    if (p.open && tab === 'chapters') {
      list.current?.querySelector('.is-current')?.scrollIntoView({ block: 'center' });
    }
  }, [p.open, tab]);

  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (term.length < 3) return [];
    const out: { para: number; word: number; before: string; hit: string; after: string }[] = [];
    p.tk.paras.forEach((para, i) => {
      if (out.length >= 60) return;
      const low = para.text.toLowerCase();
      const at = low.indexOf(term);
      if (at < 0) return;
      out.push({
        para: i,
        // Which word of the paragraph the match is in.
        word: para.text.slice(0, at).split(/\s+/).filter(Boolean).length - (/\S$/.test(para.text.slice(0, at)) ? 1 : 0),
        before: (at > 60 ? '…' : '') + para.text.slice(Math.max(0, at - 60), at),
        hit: para.text.slice(at, at + term.length),
        after: para.text.slice(at + term.length, at + term.length + 80) + '…',
      });
    });
    return out;
  }, [q, p.tk]);

  return (
    <>
      <div className={`scrim ${p.open ? 'is-open' : ''}`} onClick={p.onClose} aria-hidden="true" />
      <aside className={`drawer ${p.open ? 'is-open' : ''}`} aria-label="Chapters" aria-hidden={!p.open} inert={!p.open}>
        <div className="drawer__head">
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'chapters'} className={tab === 'chapters' ? 'is-on' : ''} onClick={() => setTab('chapters')}>
              Chapters
            </button>
            <button role="tab" aria-selected={tab === 'search'} className={tab === 'search' ? 'is-on' : ''} onClick={() => setTab('search')}>
              Search the text
            </button>
          </div>
          <button className="btn btn--ghost" onClick={p.onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>

        {tab === 'chapters' ? (
          <ol className="toc" ref={list}>
            {p.book.chapters.map((c, i) => {
              const summary = p.summaryFor(i);
              const busy = p.summaryBusy === i;
              const err = p.summaryError?.chapter === i ? p.summaryError.message : null;
              return (
                <li key={i} className={`toc__item ${i === p.current ? 'is-current' : ''} ${i < p.current ? 'is-read' : ''}`}>
                  <button className="toc__jump" onClick={() => p.onJump(i)}>
                    <span className="toc__n">{i + 1}</span>
                    <span className="toc__title">{c.title}</span>
                    <span className="toc__time">{formatDuration(durations[i].ms)}</span>
                  </button>
                  {summary ? (
                    <p className="toc__summary">{summary}</p>
                  ) : (
                    <div className="toc__actions">
                      {busy ? (
                        <span className="muted">Summarising…</span>
                      ) : p.settings.apiKey ? (
                        <button className="link" onClick={() => p.onSummarise(i)}>
                          Summarise in five sentences
                        </button>
                      ) : i === p.current ? (
                        <button className="link" onClick={p.onOpenSettings}>
                          Add your Claude API key to get chapter summaries
                        </button>
                      ) : null}
                      {err && <span className="error">{err}</span>}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <div className="search">
            <input
              type="search"
              className="field"
              placeholder="A word or phrase, at least three letters"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoFocus
            />
            {q.trim().length >= 3 && results.length === 0 && <p className="muted">No matches in this book.</p>}
            <ul className="search__results">
              {results.map((r) => (
                <li key={r.para}>
                  <button onClick={() => p.onJumpTo(p.tk.paraStart[r.para] + Math.max(0, r.word))}>
                    <span className="search__ch">{p.book.chapters[p.tk.paras[r.para].chapter].title}</span>
                    <span className="search__snip">
                      {r.before}
                      <mark>{r.hit}</mark>
                      {r.after}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </aside>
    </>
  );
}
