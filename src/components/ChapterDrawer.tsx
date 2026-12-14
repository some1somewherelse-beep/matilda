import { openAiSettings } from '../lib/openAi';
import { useAiWork } from '../hooks/useAiWork';
import { useEffect, useMemo, useRef, useState } from 'react';
import { hasAi } from '../lib/settings';
import type { Settings, StoredBook } from '../lib/types';
import { formatDuration, spanMs, type Tokenized } from '../lib/rsvp';
import { Icon } from './Icon';
import { TrackerPanel } from './TrackerPanel';
import { ThemeFinder } from './ThemeFinder';
import { firstRealChapter } from '../lib/study';
import { download, summariesDocx, summariesMarkdown } from '../lib/export';

const fileBase = (t: string) => t.replace(/[^\w ]+/g, '').trim() || 'Book';
import { getJournal, getQuizScores, type Bookmark, type QuizScores } from '../lib/storage';
import { ChapterJournal } from './ChapterJournal';

interface Props {
  open: boolean;
  /** Ask the drawer to show a tab (changes each time it's asked). */
  tabRequest?: { tab: 'chapters' | 'search'; n: number };
  onClose: () => void;
  book: StoredBook;
  tk: Tokenized;
  prefix: Float64Array;
  current: number;
  settings: Settings;
  onJump: (chapter: number) => void;
  onJumpTo: (index: number) => void;
  onSummarise: (chapter: number | number[]) => void;
  summaryFor: (chapter: number) => string | undefined;
  summaryBusy: number | null;
  summaryError: { chapter: number; message: string } | null;
  onOpenSettings: () => void;
  onQuiz: (chapter: number) => void;
  onRecap?: () => void;
  bookmarks: Bookmark[];
  onRemoveBookmark: (b: Bookmark) => void;
}

export function ChapterDrawer(p: Props) {
  const work = useAiWork(p.settings.aiProvider);
  const [scores, setScores] = useState<QuizScores>({});
  useEffect(() => {
    const load = () => void getQuizScores(p.book.id).then(setScores);
    load();
    window.addEventListener('matilda:quiz-scored', load);
    return () => window.removeEventListener('matilda:quiz-scored', load);
  }, [p.book.id]);
  // The reader's own thoughts on each chapter, reloaded whenever the drawer opens.
  const [journal, setJournal] = useState<Record<number, string>>({});
  const [writing, setWriting] = useState<number | null>(null);
  useEffect(() => {
    if (p.open) void getJournal(p.book.id).then((j) => setJournal(j.entries));
    else setWriting(null);
  }, [p.open, p.book.id]);
  const journalFor = (c: number) => journal[c];
  const [tab, setTab] = useState<'chapters' | 'search' | 'tracker'>('chapters');
  const [q, setQ] = useState('');
  useEffect(() => {
    if (p.tabRequest) setTab(p.tabRequest.tab);
  }, [p.tabRequest]);
  const list = useRef<HTMLOListElement>(null);

  // Chapters read so far (up to and including this one) with no summary yet, skipping front matter and near-empty title pages.
  const first = firstRealChapter(p.book.chapters);
  const words = (i: number) => (p.tk.chapterStart[i + 1] ?? p.tk.tokens.length) - p.tk.chapterStart[i];
  const missing = p.book.chapters.map((_, i) => i).filter((i) => i >= first && i <= p.current && words(i) >= 150 && !p.summaryFor(i));
  const durations = p.tk.chapterStart.map((s, c) => {
    const e = p.tk.chapterStart[c + 1] ?? p.tk.tokens.length;
    return { words: e - s, ms: spanMs(p.prefix, s, e, p.settings.wpm) };
  });

  useEffect(() => {
    if (p.open && tab === 'chapters') {
      list.current?.querySelector('.is-current')?.scrollIntoView({ block: 'center' });
    }
  }, [p.open, tab]);

  // "p. 102", "page 102" or just "102": the printed page, when the book has page numbers.
  const pageHit = useMemo(() => {
    const m = q.trim().match(/^(?:p\.?|pg\.?|page)?\s*(\d{1,4}|[ivxlc]{1,7})$/i);
    if (!m) return null;
    const label = m[1].toLowerCase();
    const i = p.tk.tokens.findIndex((t) => t.page?.toLowerCase() === label);
    return i >= 0 ? { label: m[1], index: i } : { label: m[1], index: -1 };
  }, [q, p.tk]);
  const hasPages = useMemo(() => p.tk.tokens.some((t) => t.page), [p.tk]);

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
              Search
            </button>
            <button role="tab" aria-selected={tab === 'tracker'} className={tab === 'tracker' ? 'is-on' : ''} onClick={() => setTab('tracker')}>
              People and themes
            </button>
          </div>
          <button className="btn btn--ghost" onClick={p.onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>

        {tab === 'chapters' && p.onRecap && (
          <p className="toc__recap">
            <button className="link" onClick={p.onRecap}>
              Remind me of the story so far
            </button>
          </p>
        )}
        {tab === 'chapters' && hasAi(p.settings) && missing.length > 1 && (
          <p className="toc__recap">
            {p.summaryBusy !== null ? (
              <>
                <span className="muted">Summarising chapter {p.summaryBusy + 1}{work ? `: ${work}` : '…'}</span>{' '}
                <button className="link" onClick={() => p.onSummarise([])}>
                  Stop
                </button>
              </>
            ) : (
              <button className="link" onClick={() => p.onSummarise(missing)}>
                Summarise the {missing.length} chapters you’ve read so far
              </button>
            )}
          </p>
        )}
        {tab === 'chapters' && p.book.chapters.some((_, i) => p.summaryFor(i) || journal[i]) && (
          <p className="toc__recap">
            {p.book.chapters.some((_, i) => p.summaryFor(i)) ? 'Summaries' : 'Your chapter notes'} as revision notes:{' '}
            <button
              className="link"
              onClick={async () => download(await summariesDocx(p.book, p.summaryFor, journalFor), `${fileBase(p.book.title)} summaries.docx`)}
            >
              Word
            </button>{' '}
            <button
              className="link"
              onClick={() =>
                download(new Blob([summariesMarkdown(p.book, p.summaryFor, journalFor)], { type: 'text/markdown' }), `${fileBase(p.book.title)} summaries.md`)
              }
            >
              Markdown
            </button>
          </p>
        )}
        {tab === 'chapters' && p.bookmarks.length > 0 && (
          <div className="marks">
            <h3>Bookmarks</h3>
            <ul>
              {p.bookmarks.map((m) => (
                <li key={m.index}>
                  <button className="marks__jump" onClick={() => p.onJumpTo(m.index)}>
                    <span className="marks__ch">{p.book.chapters[p.tk.tokens[m.index]?.chapter ?? 0]?.title}</span>
                    <span className="marks__text">{m.label}…</span>
                  </button>
                  <button className="btn btn--ghost btn--sm" onClick={() => p.onRemoveBookmark(m)} aria-label={`Remove bookmark: ${m.label}`}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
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
                  {summary && <p className="toc__summary">{summary}</p>}
                  {(journal[i] || writing === i || i <= p.current) && (
                    <div className="toc__journal">
                      {writing === i ? (
                        <>
                          <ChapterJournal bookId={p.book.id} chapter={i} initial={journal[i] ?? ''} onSaved={(t) => setJournal((j) => ({ ...j, [i]: t }))} />
                          <button className="link" onClick={() => setWriting(null)}>
                            Done
                          </button>
                        </>
                      ) : journal[i] ? (
                        <>
                          <p className="toc__journal-text">
                            <span className="muted">Your thoughts: </span>
                            {journal[i]}
                          </p>
                          <button className="link" onClick={() => setWriting(i)}>
                            Edit your thoughts
                          </button>
                        </>
                      ) : (
                        <button className="link" onClick={() => setWriting(i)}>
                          Add your thoughts
                        </button>
                      )}
                    </div>
                  )}
                  {(hasAi(p.settings) || i === p.current) && (
                    <div className="toc__actions">
                      {busy ? (
                        <span className="muted">{work ?? 'Summarising…'}</span>
                      ) : !hasAi(p.settings) ? (
                        !summary && (
                          <button className="link" onClick={openAiSettings}>
                            Add a free AI key in Settings to get chapter summaries
                          </button>
                        )
                      ) : p.summaryBusy !== null ? null : (
                        <button className="link" onClick={() => p.onSummarise(i)}>
                          {summary ? 'Write it again' : 'Summarise in five sentences'}
                        </button>
                      )}
                      {hasAi(p.settings) && i <= p.current && (
                        <button className="link" onClick={() => p.onQuiz(i)}>
                          {scores[i] ? `Quiz again (last time ${scores[i].score} of ${scores[i].total})` : 'Quiz me'}
                        </button>
                      )}
                      {err && <span className="error">{err}</span>}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        ) : tab === 'tracker' ? (
          <>
            <ThemeFinder book={p.book} tk={p.tk} current={p.current} settings={p.settings} onJumpTo={p.onJumpTo} />
            <TrackerPanel book={p.book} current={p.current} settings={p.settings} onOpenSettings={p.onOpenSettings} />
          </>
        ) : (
          <div className="search">
            <input
              type="search"
              className="field"
              placeholder={hasPages ? "A word, a phrase, or a page number" : "A word or phrase, at least three letters"}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoFocus
            />
            {pageHit && hasPages && (
              <p className="search__page">
                {pageHit.index >= 0 ? (
                  <button className="btn btn--sm" onClick={() => p.onJumpTo(pageHit.index)}>
                    Go to page {pageHit.label}
                  </button>
                ) : (
                  <span className="muted">This edition has no page {pageHit.label}.</span>
                )}
              </p>
            )}
            {q.trim().length >= 3 && results.length === 0 && !pageHit && <p className="muted">No matches in this book.</p>}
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
