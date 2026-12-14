import { useEffect, useMemo, useRef, useState } from 'react';
import type { BookMeta, Quote, Settings } from '../lib/types';
import { useDialog } from '../hooks/useDialog';
import { useAiWork } from '../hooks/useAiWork';
import { loadBook } from '../lib/storage';
import { tokenize, type Tokenized } from '../lib/rsvp';
import { matchQuote } from '../lib/locate';
import { lineSpan } from '../lib/lines';
import { aiKeys, hasAi } from '../lib/settings';
import { openAiSettings } from '../lib/openAi';
import { comparePassages, pieces } from '../lib/compare';
import { quoteReference } from '../lib/essay';
import type { CompareResult } from '../lib/essayAi';

type Source = { mode: 'quote'; quoteId: string } | { mode: 'paste'; text: string; bookId: string };
type Found = Pick<Quote, 'bookTitle' | 'author' | 'chapterTitle' | 'page' | 'lines' | 'text'> | null;

// Books are tokenised once while the app is open, to find pasted passages in them.
const tokenized = new Map<string, Promise<{ tk: Tokenized; chapters: string[] } | null>>();
const bookTokens = (id: string) => {
  let hit = tokenized.get(id);
  if (!hit) {
    hit = loadBook(id).then((b) => (b ? { tk: tokenize(b.chapters), chapters: b.chapters.map((c) => c.title) } : null));
    tokenized.set(id, hit);
  }
  return hit;
};

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

/** Two passages side by side: their shared and contrasting words, and an optional AI comparison. */
export function ComparePassages({
  books,
  quotes,
  settings,
  quoteId,
  onClose,
}: {
  books: BookMeta[];
  quotes: Quote[];
  settings: Settings;
  /** Start with this saved quote as the first passage ("Compare with…"). */
  quoteId?: string;
  onClose: () => void;
}) {
  const firstBook = books[0]?.id ?? '';
  const [a, setA] = useState<Source>(() => {
    const q = quotes.find((x) => x.id === quoteId) ?? quotes[0];
    return q ? { mode: 'quote', quoteId: q.id } : { mode: 'paste', text: '', bookId: firstBook };
  });
  const [b, setB] = useState<Source>(() => {
    const first = quotes.find((x) => x.id === quoteId) ?? quotes[0];
    // Another quote, from the same book if there is one.
    const q = quotes.find((x) => x.id !== first?.id && x.bookId === first?.bookId) ?? quotes.find((x) => x.id !== first?.id);
    return q ? { mode: 'quote', quoteId: q.id } : { mode: 'paste', text: '', bookId: first?.bookId ?? firstBook };
  });
  const [ai, setAi] = useState<{ busy?: boolean; error?: string; result?: CompareResult; for?: string }>({});
  const work = useAiWork(settings.aiProvider);
  const card = useRef<HTMLDivElement>(null);
  useDialog(card, true, quoteId ? '#cmp-b-source' : undefined);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const foundA = useFound(a);
  const foundB = useFound(b);
  const sideA = describe(a, quotes, books, foundA);
  const sideB = describe(b, quotes, books, foundB);
  const ready = !!sideA.text.trim() && !!sideB.text.trim();
  const cmp = useMemo(() => comparePassages(sideA.text, sideB.text), [sideA.text, sideB.text]);
  const key = `${sideA.text}\u0000${sideB.text}`;
  const result = ai.for === key ? ai : {};

  const runAi = async () => {
    setAi({ busy: true, for: key });
    try {
      const { comparePassagesAi } = await import('../lib/essayAi');
      const r = await comparePassagesAi(
        aiKeys(settings),
        { ref: sideA.ref, text: sideA.text },
        { ref: sideB.ref, text: sideB.text },
        sideA.confidential || sideB.confidential,
      );
      setAi({ result: r, for: key });
    } catch (e) {
      setAi({ error: (e as Error).message, for: key });
    }
  };

  return (
    <div className="modal" onClick={onClose}>
      <div
        className="modal__card modal__card--wide cmp"
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cmp-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row row--between">
          <h2 id="cmp-title">Compare two passages</h2>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="cmp__cols">
          <SourcePicker id="cmp-a" label="First passage" source={a} onChange={setA} quotes={quotes} books={books} found={foundA} />
          <SourcePicker id="cmp-b" label="Second passage" source={b} onChange={setB} quotes={quotes} books={books} found={foundB} />
        </div>
        <button
          type="button"
          className="link cmp__swap"
          onClick={() => {
            setA(b);
            setB(a);
          }}
        >
          Swap the passages
        </button>

        {ready ? (
          <>
            <div className="cmp__cols" aria-label="The passages side by side">
              {[sideA, sideB].map((s, i) => (
                <figure key={i} className="cmp__passage">
                  <blockquote className="cmp__text">
                    {pieces(s.text).map((p, k) =>
                      p.key && cmp.shared.has(p.key) ? (
                        <mark key={k} className="cmp__shared">
                          {p.text}
                        </mark>
                      ) : (
                        p.text
                      ),
                    )}
                  </blockquote>
                  <figcaption className="small muted">{s.ref}</figcaption>
                </figure>
              ))}
            </div>
            <p className="small muted cmp__key">
              <mark className="cmp__shared">Marked</mark>: words both passages use (small words like “the” and “and” left out).
            </p>
            <dl className="cmp__words">
              <div>
                <dt>Words they share</dt>
                <dd>{cmp.sharedWords.length ? cmp.sharedWords.join(', ') : 'None'}</dd>
              </div>
              <div>
                <dt>Only in the first</dt>
                <dd>{cmp.onlyFirst.join(', ') || 'None'}</dd>
              </div>
              <div>
                <dt>Only in the second</dt>
                <dd>{cmp.onlySecond.join(', ') || 'None'}</dd>
              </div>
            </dl>

            {hasAi(settings) ? (
              <button type="button" className="btn btn--sm" onClick={runAi} disabled={ai.busy}>
                {ai.busy ? (work ?? 'Comparing…') : 'Compare these'}
              </button>
            ) : (
              <p className="muted small">
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    onClose();
                    openAiSettings();
                  }}
                >
                  Add a free AI key in Settings
                </button>{' '}
                to have AI compare theme, language and form.
              </p>
            )}
            {result.error && <p className="hint hint--error">{result.error}</p>}
            {result.result && (
              <section className="cmp__ai" aria-label="AI comparison">
                {result.result.points.length ? (
                  <ul className="cmp__points">
                    {result.result.points.map((pt, i) => (
                      <li key={i} className="cmp__point">
                        <p>
                          <span className="cmp__badge">
                            {pt.aspect === 'theme' ? 'Theme' : pt.aspect === 'language' ? 'Language' : 'Form'}, {pt.kind === 'alike' ? 'alike' : 'different'}
                          </span>{' '}
                          {pt.point}
                        </p>
                        {(pt.first || pt.second) && (
                          <p className="cmp__anchors small">
                            {pt.first && <span>First: “{pt.first}”</span>}
                            {pt.first && pt.second && ' · '}
                            {pt.second && <span>Second: “{pt.second}”</span>}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">The AI had nothing to say about these two. Try again.</p>
                )}
                <p className="hint">
                  Quoted words are checked against each passage word for word.
                  {result.result.dropped
                    ? ` ${result.result.dropped === 1 ? 'One quotation was' : `${result.result.dropped} quotations were`} left out because ${result.result.dropped === 1 ? 'it' : 'they'} didn’t match exactly.`
                    : ''}
                </p>
              </section>
            )}
          </>
        ) : (
          <p className="muted">Choose or paste both passages to see them side by side.</p>
        )}
      </div>
    </div>
  );
}

/** The text and reference of one side. */
function describe(s: Source, quotes: Quote[], books: BookMeta[], found: Found) {
  if (s.mode === 'quote') {
    const q = quotes.find((x) => x.id === s.quoteId);
    if (!q) return { text: '', ref: '', confidential: false };
    return { text: q.text, ref: quoteReference(q), confidential: !!books.find((x) => x.id === q.bookId)?.confidential };
  }
  const book = books.find((x) => x.id === s.bookId);
  const ref =
    found && book
      ? quoteReference({ ...found, bookTitle: book.title, author: book.author, id: '', bookId: s.bookId, createdAt: 0 })
      : book
        ? [book.author, book.title].filter(Boolean).join(', ')
        : 'Your own passage';
  return { text: s.text, ref, confidential: !!book?.confidential };
}

/** Where a pasted passage is in the chosen book, found word for word, or null. */
function useFound(s: Source): Found {
  const [found, setFound] = useState<{ for: string; at: Found }>({ for: '', at: null });
  const text = s.mode === 'paste' ? s.text.trim() : '';
  const bookId = s.mode === 'paste' ? s.bookId : '';
  const want = `${bookId}\u0000${text}`;
  useEffect(() => {
    if (!text || !bookId) return;
    let live = true;
    const t = window.setTimeout(async () => {
      const hit = await bookTokens(bookId);
      if (!live) return;
      const m = hit ? matchQuote(hit.tk, text) : null;
      if (!hit || !m) return setFound({ for: want, at: null });
      const tok = hit.tk.tokens[m.start];
      setFound({
        for: want,
        at: { bookTitle: '', chapterTitle: hit.chapters[tok.chapter] ?? '', page: tok.page, lines: lineSpan(hit.tk.tokens, m.start, m.end), text: m.text },
      });
    }, 300);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [want]); // eslint-disable-line react-hooks/exhaustive-deps
  return found.for === want ? found.at : null;
}

function SourcePicker({
  id,
  label,
  source,
  onChange,
  quotes,
  books,
  found,
}: {
  id: string;
  label: string;
  source: Source;
  onChange: (s: Source) => void;
  quotes: Quote[];
  books: BookMeta[];
  found: Found;
}) {
  const groups = [...new Map(quotes.map((q) => [q.bookId, q.bookTitle])).entries()];
  const book = source.mode === 'paste' ? books.find((b) => b.id === source.bookId) : undefined;
  return (
    <fieldset className="cmp__source">
      <legend>{label}</legend>
      <div className="row cmp__modes" role="group" aria-label={`${label}: where from`}>
        <button
          type="button"
          className={`tag ${source.mode === 'quote' ? 'is-on' : ''}`}
          aria-pressed={source.mode === 'quote'}
          disabled={!quotes.length}
          onClick={() => source.mode !== 'quote' && quotes[0] && onChange({ mode: 'quote', quoteId: quotes[0].id })}
        >
          A saved quote
        </button>
        <button
          type="button"
          className={`tag ${source.mode === 'paste' ? 'is-on' : ''}`}
          aria-pressed={source.mode === 'paste'}
          onClick={() => {
            if (source.mode === 'paste') return;
            const q = quotes.find((x) => x.id === source.quoteId);
            onChange({ mode: 'paste', text: '', bookId: q?.bookId ?? books[0]?.id ?? '' });
          }}
        >
          Paste a passage
        </button>
      </div>
      {source.mode === 'quote' ? (
        <label>
          <span className="sr-only">{label}: </span>Saved quote
          <select id={`${id}-source`} className="field" value={source.quoteId} onChange={(e) => onChange({ mode: 'quote', quoteId: e.target.value })}>
            {groups.map(([bid, title]) => (
              <optgroup key={bid} label={title}>
                {quotes
                  .filter((q) => q.bookId === bid)
                  .map((q) => (
                    <option key={q.id} value={q.id}>
                      {clip(q.text, 70)} ({q.chapterTitle})
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
      ) : (
        <>
          <label>
            <span className="sr-only">{label}: </span>Passage
            <textarea
              id={`${id}-source`}
              className="field cmp__paste"
              rows={5}
              value={source.text}
              onChange={(e) => onChange({ ...source, text: e.target.value })}
              placeholder="Paste or type the passage"
            />
          </label>
          {books.length > 0 && (
            <label>
              <span className="sr-only">{label}: </span>From
              <select className="field" value={source.bookId} onChange={(e) => onChange({ ...source, bookId: e.target.value })}>
                <option value="">Not one of my books</option>
                {books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {book && source.text.trim().split(/\s+/).length >= 3 && (
            <p className="small muted" aria-live="polite">
              {found
                ? `Found in your copy: ${[found.chapterTitle, found.page ? `p. ${found.page}` : '', found.lines ? `lines ${found.lines}` : ''].filter(Boolean).join(', ')}.`
                : 'Not found word for word in this book yet.'}
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}
