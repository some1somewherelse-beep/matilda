import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { StoredBook } from '../lib/types';
import type { Tokenized } from '../lib/rsvp';
import { isSingleWord, searchBook, traceWord, type SearchHit } from '../lib/concord';
import { termsOf } from '../lib/terms';
import { searchNotes } from '../lib/editionNotes';
import { NoteHits } from './EditionNotes';

const PAGE = 100;
const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** The drawer's search tab: full-text search, go to a page, trace a word, and the document's terms. */
export function SearchPanel({
  open,
  request,
  book,
  tk,
  onJumpTo,
}: {
  open: boolean;
  /** Changes each time the reader asks for search (F, /, or "Trace this word" with a word to fill in). */
  request?: { n: number; q?: string };
  book: StoredBook;
  tk: Tokenized;
  onJumpTo: (index: number) => void;
}) {
  const [q, setQ] = useState('');
  const box = useRef<HTMLInputElement>(null);
  // Focus the box each time search is asked for, not just the first time it mounts.
  useEffect(() => {
    if (!request || !open) return;
    if (request.q !== undefined) setQ(request.q);
    const t = window.setTimeout(() => {
      box.current?.focus({ preventScroll: true });
      if (request.q === undefined) box.current?.select();
    }, 30);
    return () => window.clearTimeout(t);
  }, [request, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const query = useDeferredValue(q);
  const term = query.trim();

  // "p. 102", "page 102" or just "102": the printed page, when the book has page numbers.
  const hasPages = useMemo(() => tk.tokens.some((t) => t.page), [tk]);
  const romanPages = useMemo(() => tk.tokens.some((t) => t.page && /^[ivxlc]+$/i.test(t.page)), [tk]);
  const pageHit = useMemo(() => {
    const m = term.match(/^(p\.?|pg\.?|page)?\s*(\d{1,4}|[ivxlc]{1,7})$/i);
    if (!m) return null;
    const prefixed = !!m[1];
    const label = m[2].toLowerCase();
    const index = tk.tokens.findIndex((t) => t.page?.toLowerCase() === label);
    // Without "p." or "page", a word like "ill" or "civil" is a word, not a page: only take it
    // as a roman page number when the book has one by that name.
    if (!prefixed && !/^\d+$/.test(label) && (!romanPages || index < 0)) return null;
    return { label: m[2], index };
  }, [term, tk, romanPages]);

  const found = useMemo(() => (term.length >= 3 ? searchBook(tk, term) : { hits: [], more: false }), [term, tk]);
  const noteHits = useMemo(() => searchNotes(tk, term), [term, tk]);
  const [shown, setShown] = useState(PAGE);
  useEffect(() => setShown(PAGE), [term]);
  const groups = useMemo(() => {
    const out: { chapter: number; hits: SearchHit[]; total: number }[] = [];
    const totals = new Map<number, number>();
    for (const h of found.hits) totals.set(h.chapter, (totals.get(h.chapter) ?? 0) + 1);
    for (const h of found.hits.slice(0, shown)) {
      const last = out[out.length - 1];
      if (last?.chapter === h.chapter) last.hits.push(h);
      else out.push({ chapter: h.chapter, hits: [h], total: totals.get(h.chapter) ?? 0 });
    }
    return out;
  }, [found, shown]);

  const [forms, setForms] = useState(false);
  const traced = useMemo(() => (isSingleWord(term) ? traceWord(tk, term, forms) : null), [term, tk, forms]);
  const terms = termsOf(tk);

  return (
    <div className="search">
      <input
        ref={box}
        type="search"
        className="field"
        aria-label="Search this book"
        placeholder={hasPages ? 'A word, a phrase, or a page number' : 'A word or phrase, at least three letters'}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
      />
      {pageHit && hasPages && (
        <p className="search__page">
          {pageHit.index >= 0 ? (
            <button className="btn btn--sm" onClick={() => onJumpTo(pageHit.index)}>
              Go to page {pageHit.label}
            </button>
          ) : (
            <span className="muted">This edition has no page {pageHit.label}.</span>
          )}
        </p>
      )}

      {traced && traced.hits.length > 0 && <TraceView trace={traced} tk={tk} book={book} forms={forms} setForms={setForms} onJumpTo={onJumpTo} />}

      {term.length >= 3 && found.hits.length === 0 && !noteHits.length && !pageHit && <p className="muted">No matches in this book.</p>}
      {found.hits.length > 0 && (
        <p className="muted search__count">
          {found.more ? `The first ${plural(found.hits.length, 'match', 'matches')}` : plural(found.hits.length, 'match', 'matches')}
          {groups.length > 0 && found.hits.length > shown ? `, showing ${shown.toLocaleString('en-GB')}` : ''}
        </p>
      )}
      {groups.map((g) => (
        <section key={`${g.chapter}-${g.hits[0].index}`} className="search__group">
          <h3 className="search__ch">
            {book.chapters[g.chapter]?.title} <span className="search__n">{plural(g.total, 'match', 'matches')}</span>
          </h3>
          <ul className="search__results">
            {g.hits.map((r) => (
              <li key={`${r.index}-${r.before.length}`}>
                <button onClick={() => onJumpTo(r.index)}>
                  <span className="search__snip">
                    {r.before}
                    <mark>{r.hit}</mark>
                    {r.after}
                  </span>
                  {tk.tokens[r.index]?.page && <span className="search__pg">page {tk.tokens[r.index].page}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {found.hits.length > shown && (
        <button className="btn btn--sm search__more" onClick={() => setShown((n) => n + PAGE * 2)}>
          Show more matches
        </button>
      )}
      <NoteHits hits={noteHits} tk={tk} chapterTitle={(c) => book.chapters[c]?.title ?? ''} onJumpTo={onJumpTo} />

      {!term && terms.length > 0 && (
        <section className="terms" aria-labelledby="terms-h">
          <h3 id="terms-h">Terms in this document</h3>
          <dl className="terms__list">
            {terms.map((t) => (
              <div key={t.term}>
                <dt>
                  <button className="link" onClick={() => onJumpTo(t.index)} title="Go to the definition">
                    {t.term}
                  </button>
                </dt>
                <dd>{t.long}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}

function TraceView({
  trace,
  tk,
  book,
  forms,
  setForms,
  onJumpTo,
}: {
  trace: ReturnType<typeof traceWord>;
  tk: Tokenized;
  book: StoredBook;
  forms: boolean;
  setForms: (v: boolean) => void;
  onJumpTo: (index: number) => void;
}) {
  const total = Math.max(1, tk.tokens.length);
  const n = book.chapters.length;
  const used = trace.perChapter.map((count, chapter) => ({ chapter, count })).filter((x) => x.count > 0);
  const firstIn = (c: number) => trace.hits.find((i) => tk.tokens[i].chapter === c) ?? tk.chapterStart[c];
  const most = [...used].sort((a, b) => b.count - a.count)[0];
  const summary = `${trace.word}: ${plural(trace.hits.length, 'time')} in ${used.length} of ${n} ${n === 1 ? 'chapter' : 'chapters'}`;
  return (
    <section className="trace" aria-label={`Where “${trace.word}” is used`}>
      <p className="trace__sum">
        <strong>{trace.word}</strong>: {plural(trace.hits.length, 'time')} in {used.length} of {plural(n, 'chapter')}
      </p>
      <svg
        className="trace__strip"
        viewBox="0 0 1000 28"
        preserveAspectRatio="none"
        role="img"
        aria-label={`${summary}${most ? `, most in ${book.chapters[most.chapter].title} (${most.count})` : ''}.`}
      >
        <rect x="0" y="9" width="1000" height="10" className="trace__bar" />
        {tk.chapterStart.slice(1).map((s, c) => (
          <line key={`c${c}`} x1={(s / total) * 1000} x2={(s / total) * 1000} y1="4" y2="24" className="trace__ch" />
        ))}
        {trace.hits.map((i) => (
          <line key={i} x1={(i / total) * 1000} x2={(i / total) * 1000} y1="7" y2="21" className="trace__tick" />
        ))}
      </svg>
      <label className="trace__forms">
        <input type="checkbox" checked={forms} onChange={(e) => setForms(e.target.checked)} /> Include other forms
        {forms && trace.forms.length > 1 && <span className="muted"> ({trace.forms.map((f) => f.form).join(', ')})</span>}
      </label>
      <details className="trace__per">
        <summary>Uses in each chapter</summary>
        <ul>
          {used.map((x) => (
            <li key={x.chapter}>
              <button className="link" onClick={() => onJumpTo(firstIn(x.chapter))}>
                {book.chapters[x.chapter].title}
              </button>{' '}
              <span className="muted">{x.count}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
