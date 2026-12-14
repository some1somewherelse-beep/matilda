import { useEffect, useMemo, useRef, useState } from 'react';
import type { Settings, StoredBook } from '../lib/types';
import type { Tokenized } from '../lib/rsvp';
import { aiKeys, hasAi } from '../lib/settings';
import { askBudget, renumber, retrieve } from '../lib/retrieve';
import { matchQuote } from '../lib/locate';
import { getAi, saveAi } from '../lib/storage';
import { openAiSettings } from '../lib/openAi';
import { useAiWork } from '../hooks/useAiWork';

interface Ref {
  quote: string;
  index: number;
  chapter: number;
  page?: string;
}
interface Answer {
  question: string;
  answer: string;
  found: boolean;
  refs: Ref[];
  dropped: number;
  passages: number;
  whole: boolean;
}

const recentKey = (id: string) => `matilda:ask:${id}`;
const loadRecent = (id: string): string[] => {
  try {
    return JSON.parse(localStorage.getItem(recentKey(id)) ?? '[]');
  } catch {
    return [];
  }
};
const scopeOf = (q: string) =>
  q
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[?.!]+$/, '');

/** Is this book kept away from cloud AIs? */
export const keptLocal = (book: { confidential?: boolean }, s: Settings) => !!book.confidential && (s.aiProvider === 'gemini' || s.aiProvider === 'claude');

/** Ask a question and get an answer from the document itself, with each point quoted and checked word for word. */
export function AskPanel({
  book,
  tk,
  settings,
  onClose,
  onJumpTo,
}: {
  book: StoredBook;
  tk: Tokenized;
  settings: Settings;
  onClose: () => void;
  onJumpTo: (index: number) => void;
}) {
  const work = useAiWork(settings.aiProvider);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [res, setRes] = useState<Answer | null>(null);
  const [recent, setRecent] = useState<string[]>(() => loadRecent(book.id));
  const abort = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    input.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      abort.current?.abort();
      back?.focus?.();
    };
  }, [onClose]);

  const remember = (question: string) => {
    const next = [question, ...recent.filter((x) => scopeOf(x) !== scopeOf(question))].slice(0, 6);
    setRecent(next);
    localStorage.setItem(recentKey(book.id), JSON.stringify(next));
  };

  const ask = async (question: string, fresh = false) => {
    question = question.trim();
    if (!question) return;
    setQ(question);
    setError('');
    remember(question);
    if (!fresh) {
      const saved = await getAi<Answer>('ask', book.id, scopeOf(question));
      if (saved) return setRes(saved);
    }
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setBusy(true);
    setRes(null);
    try {
      const { chunks, whole } = retrieve(tk, question, askBudget(settings.aiProvider));
      if (!chunks.length) {
        setRes({ question, answer: '', found: false, refs: [], dropped: 0, passages: 0, whole });
        return;
      }
      const { askDocument } = await import('../lib/ai');
      const r = await askDocument(
        aiKeys(settings),
        book,
        question,
        chunks.map((c) => ({ id: c.id, chapter: book.chapters[c.chapter].title, page: c.page, text: c.text })),
        ctl.signal,
      );
      if (ctl.signal.aborted) return;
      // Check every quotation against the book, first in the passage it was cited from, then anywhere sent.
      const byId = new Map(chunks.map((c) => [c.id, c]));
      const checked = r.cites.map((c) => {
        const ch = byId.get(c.id);
        const m =
          (ch && matchQuote(tk, c.quote, ch.start, ch.end + 1)) ||
          chunks.reduce<ReturnType<typeof matchQuote>>((hit, x) => hit ?? matchQuote(tk, c.quote, x.start, x.end + 1), null);
        return m ? { quote: m.text, index: m.start, chapter: tk.tokens[m.start].chapter, page: tk.tokens[m.start].page } : null;
      });
      const fixed = renumber(r.answer, checked, (c) => c !== null);
      const out: Answer = { question, answer: fixed.answer, found: r.found, refs: fixed.refs as Ref[], dropped: fixed.dropped, passages: chunks.length, whole };
      await saveAi('ask', book.id, scopeOf(question), out);
      setRes(out);
    } catch (e) {
      if (ctl.signal.aborted || (e as Error).name === 'AbortError') return;
      setError((e as Error).name === 'AiError' ? (e as Error).message : `Something went wrong: ${(e as Error).message}`);
    } finally {
      if (!ctl.signal.aborted) setBusy(false);
    }
  };

  const confirmed = res && res.found && res.refs.length > 0;
  const answerParts = useMemo(() => (res?.answer ?? '').split(/(\[\d+(?:, \d+)*\])/), [res]);

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal__card modal__card--wide ask" role="dialog" aria-modal="true" aria-labelledby="ask-title" onClick={(e) => e.stopPropagation()}>
        <p className="pause-card__kicker">Ask this document</p>
        <h2 id="ask-title">{book.title}</h2>
        {!hasAi(settings) ? (
          <>
            <p>Answers are written by AI from the document’s own words. Add a free Gemini key, or choose another AI, in Settings to use this.</p>
            <button className="btn btn--primary" onClick={openAiSettings}>
              Open Settings
            </button>
          </>
        ) : keptLocal(book, settings) ? (
          <p>
            This document is kept on this device only, so it isn’t sent to Gemini or Claude. Choose the model on this device or Ollama in Settings to ask about
            it.
          </p>
        ) : (
          <>
            <form
              className="ask__form"
              onSubmit={(e) => {
                e.preventDefault();
                void ask(q);
              }}
            >
              <input
                ref={input}
                className="field"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="For example: what are the main risks?"
                aria-label="Your question"
                enterKeyHint="search"
              />
              <button className="btn btn--primary" type="submit" disabled={busy || !q.trim()}>
                {busy ? (work ?? 'Reading…') : 'Ask'}
              </button>
            </form>
            <p className="muted ask__how">Answers come only from this document, and every quotation is checked against it word for word.</p>
            {busy && (
              <p className="muted" role="status">
                {work ?? 'Finding the passages that answer it…'}
              </p>
            )}
            {error && <p className="error">{error}</p>}
            {res && !busy && (
              <section className="ask__result" aria-live="polite">
                {confirmed ? (
                  <>
                    <p className="ask__answer">
                      {answerParts.map((part, i) =>
                        /^\[[\d, ]+\]$/.test(part) ? (
                          <sup key={i} className="ask__n">
                            {part}
                          </sup>
                        ) : // The marker sits right after the word it supports.
                        /^\[/.test(answerParts[i + 1] ?? '') ? (
                          part.trimEnd()
                        ) : (
                          part
                        ),
                      )}
                    </p>
                    <ol className="ask__refs">
                      {res.refs.map((r, i) => (
                        <li key={i}>
                          <blockquote>{r.quote}</blockquote>
                          <p className="ask__where">
                            {book.chapters[r.chapter]?.title}
                            {r.page ? `, p. ${r.page}` : ''}{' '}
                            <button
                              className="link"
                              onClick={() => {
                                onJumpTo(r.index);
                                onClose();
                              }}
                            >
                              Go there
                            </button>
                          </p>
                        </li>
                      ))}
                    </ol>
                  </>
                ) : (
                  <p className="ask__answer">
                    <strong>Not found in this document.</strong>{' '}
                    {res.found && res.dropped
                      ? 'The answer’s quotations couldn’t be matched to the text, so it isn’t shown.'
                      : 'Try asking it another way, or with words the document is likely to use.'}
                  </p>
                )}
                <p className="muted ask__note">
                  {confirmed && res.dropped
                    ? `${res.dropped === 1 ? '1 reference' : `${res.dropped} references`} couldn’t be confirmed, so ${res.dropped === 1 ? 'it’s' : 'they’re'} left out. `
                    : ''}
                  {res.whole ? 'Read from the whole document.' : `Read from the ${res.passages} passages that best match the question.`}{' '}
                  <button className="link" onClick={() => void ask(res.question, true)}>
                    Ask again
                  </button>
                </p>
              </section>
            )}
            {recent.length > 0 && (
              <div className="ask__recent">
                <h3>Recent questions</h3>
                <ul>
                  {recent.map((x) => (
                    <li key={x}>
                      <button className="link" onClick={() => void ask(x)} disabled={busy}>
                        {x}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
