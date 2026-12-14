import { useEffect, useMemo, useRef, useState } from 'react';
import type { BookMeta, Quote, StoredBook } from '../lib/types';
import { useDialog } from '../hooks/useDialog';
import { addQuote, loadBook, uid } from '../lib/storage';
import { tokenize } from '../lib/rsvp';
import { lineSpan } from '../lib/lines';
import { surname } from '../lib/export';
import {
  addReferences,
  bookWording,
  checkQuotation,
  findQuotations,
  indexBook,
  inTextReference,
  quoteFor,
  sameWords,
  wordingParts,
  type BookIndex,
  type QuoteCheck as Check,
  type Quotation,
  type WordingPart,
} from '../lib/quotecheck';

interface Result {
  quote: Quotation;
  status: Check['status'];
  /** Where it is, for verified quotations. */
  book?: StoredBook;
  parts?: WordingPart[];
  wording?: string;
  saved?: Omit<Quote, 'id' | 'createdAt'>;
}

// Each book is indexed once while the app is open; the essay is kept for the next time the dialog opens.
const indexes = new Map<string, { book: StoredBook; idx: BookIndex }>();
let draft = '';

async function indexed(id: string) {
  let hit = indexes.get(id);
  if (!hit) {
    const book = await loadBook(id);
    if (!book) return null;
    hit = { book, idx: indexBook(tokenize(book.chapters).tokens) };
    indexes.set(id, hit);
  }
  return hit;
}

const RANK: Record<Check['status'], number> = { exact: 2, close: 1, missing: 0 };

/** Check every quotation in an essay against a book on the shelf, offline. */
export function QuoteCheck({
  books,
  quotes,
  onClose,
  onQuotesChanged,
}: {
  books: BookMeta[];
  quotes: Quote[];
  onClose: () => void;
  onQuotesChanged: () => void;
}) {
  const recent = useMemo(() => [...books].sort((a, b) => (b.lastOpened ?? b.addedAt) - (a.lastOpened ?? a.addedAt)), [books]);
  const [essay, setEssay] = useState(draft);
  const [bookId, setBookId] = useState(recent[0]?.id ?? 'all');
  const [style, setStyle] = useState<'mla' | 'harvard'>(() => (localStorage.getItem('matilda:citeStyle') === 'harvard' ? 'harvard' : 'mla'));
  const [results, setResults] = useState<Result[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const card = useRef<HTMLFormElement>(null);
  const resultsHead = useRef<HTMLHeadingElement>(null);
  const focusResults = useRef(false);
  useDialog(card, true, 'textarea');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => {
    draft = essay;
  }, [essay]);
  const found = useMemo(() => findQuotations(essay), [essay]);
  const all = bookId === 'all';

  const run = async () => {
    setBusy(true);
    setNote('');
    // Let "Checking…" show before the work starts.
    await new Promise((r) => setTimeout(r, 20));
    const ids = all ? recent.map((b) => b.id) : [bookId];
    const shelf = (await Promise.all(ids.map(indexed))).filter((x) => !!x);
    const out: Result[] = found.map((quote) => {
      let best: Result = { quote, status: 'missing' };
      let bestScore = -1;
      for (const { book: stored, idx } of shelf) {
        // Title, author and edition as they are now, even if they changed since the book was indexed.
        const book = { ...stored, ...books.find((b) => b.id === stored.id) };
        const c = checkQuotation(idx, quote.text);
        if (c.status === 'missing') continue;
        const score = RANK[c.status] * 10 + c.score;
        if (score <= bestScore) continue;
        bestScore = score;
        const parts = wordingParts(idx, c, quote.text);
        const wording = bookWording(parts, quote.mark);
        const lines = lineSpan(idx.tokens, c.start!, c.end!);
        best = { quote, status: c.status, book, parts, wording, saved: quoteFor(idx, c, book, wording, lines) };
        if (c.status === 'exact') break;
      }
      return best;
    });
    setResults(out);
    setBusy(false);
    focusResults.current = true;
  };
  // After a check, move to the results so a keyboard or screen reader user hears the outcome.
  useEffect(() => {
    if (results && focusResults.current) resultsHead.current?.focus();
    focusResults.current = false;
  }, [results]);

  const verified = results?.filter((r) => r.status !== 'missing' && r.saved) ?? [];
  const counts = results ? (['exact', 'close', 'missing'] as const).map((s) => results.filter((r) => r.status === s).length) : [0, 0, 0];

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNote(done);
    } catch {
      setNote('Couldn’t copy. Your browser didn’t allow it.');
    }
  };

  const withReferences = () =>
    addReferences(
      essay,
      verified.map((r) => ({
        quote: r.quote,
        ref: inTextReference(r.saved!, style, r.book?.edition),
        who: surname(r.saved!.author) || undefined,
      })),
    );

  const save = async () => {
    const have = [...quotes];
    let added = 0;
    for (const r of verified) {
      const q = r.saved!;
      if (have.some((h) => h.bookId === q.bookId && sameWords(h.text, q.text))) continue;
      const full: Quote = { ...q, id: uid(), createdAt: Date.now() + added };
      await addQuote(full);
      have.push(full);
      added++;
    }
    if (added) onQuotesChanged();
    setNote(added ? `Saved ${added === 1 ? 'one quotation' : `${added} quotations`} to your notebook.` : 'These quotations are already in your notebook.');
  };

  const where = (r: Result) => {
    const s = r.saved!;
    return [all ? r.book?.title : '', s.chapterTitle, s.page ? `p. ${s.page}` : '', s.lines ? `${/[–-]/.test(s.lines) ? 'lines' : 'line'} ${s.lines}` : '']
      .filter(Boolean)
      .join(', ');
  };

  return (
    <div className="modal" onClick={onClose}>
      <form
        className="modal__card modal__card--wide qc"
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="qc-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (found.length && !busy) run();
        }}
      >
        <h2 id="qc-title">Check an essay’s quotes</h2>
        <p className="muted small qc__intro">
          Paste a paragraph or a whole essay. Matilda finds each quotation and looks for it in your copy of the book. Your essay stays on this device.
        </p>
        <label>
          Your essay
          <textarea
            className="field field--area qc__essay"
            value={essay}
            onChange={(e) => {
              setEssay(e.target.value);
              setResults(null);
              setNote('');
            }}
            autoFocus
            placeholder="Austen opens with “a truth universally acknowledged”…"
          />
        </label>
        <div className="row row--between qc__controls">
          <label className="qc__pick">
            Check against
            <select className="field field--inline" value={bookId} onChange={(e) => (setBookId(e.target.value), setResults(null))}>
              {recent.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
              {recent.length > 1 && <option value="all">All my books</option>}
            </select>
          </label>
          <div className="row">
            <span className="muted small" aria-live="polite">
              {essay.trim() ? (found.length === 1 ? 'One quotation' : `${found.length || 'No'} quotations`) : ''}
            </span>
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Close
            </button>
            <button type="submit" className="btn btn--primary" disabled={!found.length || busy}>
              {busy ? 'Checking…' : 'Check'}
            </button>
          </div>
        </div>
        {essay.trim() && !found.length && (
          <p className="muted small">No quotations of three words or more yet. Put quotations in quote marks: “…”, "…" or ‘…’.</p>
        )}

        {results && (
          <section className="qc__results" aria-labelledby="qc-results">
            <h3 id="qc-results" ref={resultsHead} tabIndex={-1}>
              {results.length === 1 ? 'One quotation' : `${results.length} quotations`}: {counts[0]} exact, {counts[1]} close, {counts[2]}{' '}
              {all ? 'not in your books' : 'not in this book'}
            </h3>
            <ol className="qc__list">
              {results.map((r, i) => (
                <li key={i} className={`qc__item qc__item--${r.status}`}>
                  <blockquote className="qc__quote">{r.quote.text}</blockquote>
                  {r.status === 'exact' && (
                    <p className="qc__verdict">
                      <span className="qc__badge">Exact</span> {where(r)}
                    </p>
                  )}
                  {r.status === 'close' && (
                    <>
                      <p className="qc__verdict">
                        <span className="qc__badge">Close</span> Differs from your copy. {where(r)}
                      </p>
                      <p className="qc__book">
                        <span className="qc__label">Your copy: </span>
                        {r
                          .parts!.map((p, k) =>
                            p.kind === 'differs' ? (
                              <ins key={k} className="qc__differs">
                                {p.text}
                              </ins>
                            ) : p.kind === 'essay' ? (
                              <del key={k} className="qc__essayword" title="Your essay’s wording">
                                {p.text}
                              </del>
                            ) : (
                              <span key={k}>{p.text}</span>
                            ),
                          )
                          .flatMap((el, k) => (k ? [' ', el] : [el]))}
                      </p>
                      <p className="qc__key muted small">Underlined: your copy’s wording. Struck through: your essay’s.</p>
                      <button type="button" className="link" onClick={() => copy(r.wording!, 'Copied the book’s wording.')}>
                        Copy the book’s wording
                      </button>
                    </>
                  )}
                  {r.status === 'missing' && (
                    <p className="qc__verdict">
                      <span className="qc__badge">{all ? 'Not in your books' : 'Not in this book'}</span> It may be from criticism or another text.
                    </p>
                  )}
                </li>
              ))}
            </ol>
            <div className="row qc__actions">
              <select
                className="field field--inline"
                value={style}
                aria-label="Reference style"
                onChange={(e) => setStyle(e.target.value as 'mla' | 'harvard')}
              >
                <option value="mla">MLA</option>
                <option value="harvard">Harvard</option>
              </select>
              <button
                type="button"
                className="btn"
                disabled={!verified.length}
                onClick={() => copy(withReferences(), 'Copied your essay with page references.')}
              >
                Copy with page references
              </button>
              <button type="button" className="btn" disabled={!verified.length} onClick={save}>
                Save to notebook
              </button>
            </div>
          </section>
        )}
        <p className="qc__note small" role="status">
          {note}
        </p>
      </form>
    </div>
  );
}
