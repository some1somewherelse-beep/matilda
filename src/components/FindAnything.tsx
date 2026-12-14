import { useEffect, useMemo, useRef, useState } from 'react';
import type { BookMeta, Chapter, Progress, Quote } from '../lib/types';
import { loadBook } from '../lib/storage';
import { findInBook, matchBooks, matchChapters, matchQuotes, type TextHit } from '../lib/search';
import { Icon } from './Icon';

interface Props {
  books: BookMeta[];
  progress: Record<string, Progress>;
  quotes: Quote[];
  onOpen: (id: string, chapter?: number, at?: number) => void;
  onQuote: (q: Quote) => void;
  onClose: () => void;
}

const PER_BOOK = 5;
const MAX_LISTED = 150;
// Chapter titles, kept for the session: small, and slow to gather from a big shelf.
const titleCache = new Map<string, string[]>();
const cacheKey = (b: BookMeta) => `${b.id}:${b.wordCount}:${b.chapterCount}`;

type Option = { id: string; run: () => void };
interface TextGroup {
  book: BookMeta;
  titles: string[];
  hits: TextHit[];
  total: number;
}

/** The magnifying glass for the Find button. */
export function FindButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="btn btn--ghost" onClick={onClick} title="Find in your books (/ or Ctrl+K)">
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        aria-hidden="true"
        className="icon"
      >
        <circle cx="10.5" cy="10.5" r="5.5" />
        <path d="M15 15l4.5 4.5" />
      </svg>{' '}
      Find
    </button>
  );
}

export function FindAnything(p: Props) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [titles, setTitles] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(p.books.flatMap((b) => (titleCache.has(cacheKey(b)) ? [[b.id, titleCache.get(cacheKey(b))!]] : []))),
  );
  const [groups, setGroups] = useState<TextGroup[]>([]);
  const [scan, setScan] = useState<{ done: number; total: number; finished: boolean; capped: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLDivElement>(null);
  // Books loaded during this search session, so the next keystroke doesn't read them again (up to a sensible size).
  const loaded = useRef(new Map<string, Chapter[]>());
  const loadedWords = useRef(0);

  // Most recently read first, so the likeliest book is searched first.
  const order = useMemo(() => [...p.books].sort((a, b) => (b.lastOpened ?? b.addedAt) - (a.lastOpened ?? a.addedAt)), [p.books]);

  const chaptersOf = async (b: BookMeta): Promise<Chapter[] | null> => {
    const have = loaded.current.get(b.id);
    if (have) return have;
    const book = await loadBook(b.id);
    if (!book) return null;
    titleCache.set(
      cacheKey(b),
      book.chapters.map((c) => c.title),
    );
    if (loadedWords.current + b.wordCount < 1_500_000) {
      loaded.current.set(b.id, book.chapters);
      loadedWords.current += b.wordCount;
    }
    return book.chapters;
  };

  // Focus returns to whatever opened the search.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  // Gather chapter titles in the background.
  useEffect(() => {
    let live = true;
    void (async () => {
      for (const b of order) {
        if (!live) return;
        if (titleCache.has(cacheKey(b))) continue;
        const book = await loadBook(b.id);
        if (!book || !live) continue;
        const list = book.chapters.map((c) => c.title);
        titleCache.set(cacheKey(b), list);
        setTitles((t) => ({ ...t, [b.id]: list }));
        await new Promise((r) => window.setTimeout(r, 0));
      }
    })();
    return () => {
      live = false;
    };
  }, [order]);

  // Search inside the text, one book at a time, starting again on every keystroke.
  useEffect(() => {
    const term = q.trim();
    setGroups([]);
    if (term.length < 3) {
      setScan(null);
      return;
    }
    setScan({ done: 0, total: order.length, finished: false, capped: false });
    let live = true;
    void (async () => {
      await new Promise((r) => window.setTimeout(r, 120));
      if (!live) return;
      const found: TextGroup[] = [];
      let listed = 0;
      for (let i = 0; i < order.length; i++) {
        if (!live) return;
        setScan({ done: i, total: order.length, finished: false, capped: false });
        const chapters = await chaptersOf(order[i]);
        if (!live) return;
        if (chapters) {
          const r = findInBook(chapters, term, Math.min(PER_BOOK, MAX_LISTED - listed));
          if (r.total) {
            found.push({ book: order[i], titles: chapters.map((c) => c.title), hits: r.hits, total: r.total });
            listed += r.hits.length;
            setGroups([...found]);
          }
        }
        if (listed >= MAX_LISTED) {
          setScan({ done: i + 1, total: order.length, finished: true, capped: i + 1 < order.length });
          return;
        }
        await new Promise((r) => window.setTimeout(r, 0));
      }
      if (live) setScan({ done: order.length, total: order.length, finished: true, capped: false });
    })();
    return () => {
      live = false;
    };
    // chaptersOf reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, order]);

  const bookHits = useMemo(() => matchBooks(p.books, p.progress, q).slice(0, 8), [p.books, p.progress, q]);
  const chapterHits = useMemo(() => matchChapters(order, titles, q), [order, titles, q]);
  const quoteHits = useMemo(() => matchQuotes(p.quotes, q), [p.quotes, q]);

  const options: Option[] = [];
  const opt = (id: string, run: () => void) => {
    options.push({ id, run });
    return options.length - 1;
  };
  const open = (id: string, chapter?: number, at?: number) => p.onOpen(id, chapter, at);

  useEffect(() => setActive(0), [q]);
  const activeId = options[active]?.id;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  const term = q.trim();
  const totalText = groups.reduce((n, g) => n + g.total, 0);
  const row = (i: number, children: React.ReactNode, label?: string) => (
    <li
      key={options[i].id}
      id={options[i].id}
      role="option"
      aria-selected={i === active}
      aria-label={label}
      className={`find__opt ${i === active ? 'is-active' : ''}`}
      onMouseMove={() => i !== active && setActive(i)}
      onClick={options[i].run}
    >
      {children}
    </li>
  );

  // Build the option list first (so indexes are known), then render.
  const bookRows = bookHits.map((h) => opt(`find-b-${h.book.id}`, () => open(h.book.id)));
  const chapterRows = chapterHits.map((h) => opt(`find-c-${h.book.id}-${h.chapter}`, () => open(h.book.id, h.chapter)));
  const quoteRows = quoteHits.map((x) => opt(`find-q-${x.id}`, () => p.onQuote(x)));
  const textRows = groups.map((g) => g.hits.map((h, j) => opt(`find-t-${g.book.id}-${j}`, () => open(g.book.id, undefined, h.at))));

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!options.length) return;
      setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      options[active]?.run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      p.onClose();
    } else if (e.key === 'Tab') {
      // Keep focus inside the dialog.
      const f = Array.from(card.current?.querySelectorAll<HTMLElement>('input, button') ?? []);
      const i = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey ? i <= 0 : i === f.length - 1) {
        e.preventDefault();
        f[e.shiftKey ? f.length - 1 : 0]?.focus();
      }
    }
  };

  const nothing = term && !options.length && (term.length < 3 || scan?.finished);

  return (
    <div className="modal find" onClick={p.onClose}>
      <div
        className="modal__card find__card"
        role="dialog"
        aria-modal="true"
        aria-label="Find in your books"
        ref={card}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKey}
      >
        <div className="find__bar">
          <input
            ref={input}
            className="field find__input"
            type="search"
            role="combobox"
            aria-expanded={options.length > 0}
            aria-controls="find-results"
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            aria-label="Find a book, chapter, quote or words in the text"
            placeholder="A book, a chapter, a quote, or words in the text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <button className="btn btn--ghost find__close" onClick={p.onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>

        <div className="find__results" id="find-results" role="listbox" aria-label="Results">
          {bookHits.length > 0 && (
            <ul role="group" aria-labelledby="find-h-books" className="find__group">
              <li role="presentation" id="find-h-books" className="find__head">
                Books
              </li>
              {bookHits.map((h, k) =>
                row(
                  bookRows[k],
                  <>
                    <span className="find__title">{h.book.title}</span>
                    <span className="find__meta">
                      {h.book.author ? `${h.book.author}, ` : ''}
                      {h.pct}% read
                    </span>
                  </>,
                ),
              )}
            </ul>
          )}
          {chapterHits.length > 0 && (
            <ul role="group" aria-labelledby="find-h-chapters" className="find__group">
              <li role="presentation" id="find-h-chapters" className="find__head">
                Chapters
              </li>
              {chapterHits.map((h, k) =>
                row(
                  chapterRows[k],
                  <>
                    <span className="find__title">{h.title}</span>
                    <span className="find__meta">in {h.book.title}</span>
                  </>,
                ),
              )}
            </ul>
          )}
          {quoteHits.length > 0 && (
            <ul role="group" aria-labelledby="find-h-quotes" className="find__group">
              <li role="presentation" id="find-h-quotes" className="find__head">
                In your notebook
              </li>
              {quoteHits.map((x, k) =>
                row(
                  quoteRows[k],
                  <>
                    <span className="find__snip">“{x.text.length > 160 ? x.text.slice(0, 160).replace(/\s\S*$/, '') + '…' : x.text}”</span>
                    <span className="find__meta">
                      {x.bookTitle}, {x.chapterTitle}
                      {x.note ? ` · ${x.note.length > 80 ? x.note.slice(0, 80) + '…' : x.note}` : ''}
                    </span>
                  </>,
                ),
              )}
            </ul>
          )}
          {groups.map((g, gi) => (
            <ul key={g.book.id} role="group" aria-labelledby={`find-h-t-${g.book.id}`} className="find__group">
              <li role="presentation" id={`find-h-t-${g.book.id}`} className="find__head find__head--book">
                In <em>{g.book.title}</em>
                <span className="find__count">
                  {g.total === 1 ? '1 match' : `${g.total.toLocaleString()} matches`}
                  {g.total > g.hits.length ? `, first ${g.hits.length} shown` : ''}
                </span>
              </li>
              {g.hits.map((h, j) =>
                row(
                  textRows[gi][j],
                  <>
                    <span className="find__meta">{g.titles[h.chapter]}</span>
                    <span className="find__snip">
                      {h.before}
                      <mark>{h.hit}</mark>
                      {h.after}
                    </span>
                  </>,
                ),
              )}
            </ul>
          ))}
        </div>

        <p className="find__status muted small" aria-live="polite">
          {!term
            ? 'Type to find a book or chapter. From three letters on, Matilda looks inside every book too.'
            : scan && !scan.finished
              ? `Searching ${scan.done + 1} of ${scan.total} book${scan.total === 1 ? '' : 's'}…`
              : nothing
                ? term.length < 3
                  ? 'Nothing matches yet. Type three letters to look inside the books.'
                  : `Nothing matches “${term}”.`
                : scan?.finished && term.length >= 3
                  ? totalText
                    ? `${totalText.toLocaleString()} match${totalText === 1 ? '' : 'es'} in the text of ${groups.length} book${groups.length === 1 ? '' : 's'}${scan.capped ? '. Showing the first books only: add a word to narrow it down.' : ''}`
                    : 'No matches inside the text.'
                  : ''}
        </p>
      </div>
    </div>
  );
}
