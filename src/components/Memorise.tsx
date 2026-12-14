import { useEffect, useMemo, useRef, useState } from 'react';
import type { Quote, StoredBook } from '../lib/types';
import { cue, markAttempt, recallScore, STEPS, type Mark } from '../lib/memorise';
import { schedule } from '../lib/study';
import { getAi, saveAi, updateQuote } from '../lib/storage';
import { citation } from '../lib/export';

/** Learn a saved quotation by heart in four steps, then type it from memory and see it marked word by word. */
export function Memorise({ book, quotes, onChanged }: { book: StoredBook; quotes: Quote[]; onChanged: () => void }) {
  const pool = quotes.filter((q) => q.bookId === book.id);
  const [id, setId] = useState(() => localStorage.getItem(`matilda:learn:${book.id}`) ?? '');
  const q = pool.find((x) => x.id === id) ?? pool[0];
  const [step, setStep] = useState(0);
  const [typed, setTyped] = useState('');
  const [marks, setMarks] = useState<Mark[] | null>(null);
  const [best, setBest] = useState<number | undefined>(undefined);
  const [counted, setCounted] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const result = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setStep(0);
    setTyped('');
    setMarks(null);
    setCounted(false);
    setBest(undefined);
    if (!q) return;
    localStorage.setItem(`matilda:learn:${book.id}`, q.id);
    let live = true;
    void getAi<number>('memorise', book.id, q.id).then((v) => live && setBest(v));
    return () => {
      live = false;
    };
  }, [q?.id, book.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (step === 3 && !marks) area.current?.focus();
  }, [step, marks]);

  const parts = useMemo(() => (q ? cue(q.text, step) : []), [q, step]);
  const score = marks ? recallScore(marks) : null;

  if (!q)
    return (
      <div className="learn">
        <p className="muted">Save a quote from this book first, from the passage or with the quote button while reading. Then learn it here, step by step.</p>
      </div>
    );

  const check = async () => {
    const m = markAttempt(q.text, typed);
    const s = recallScore(m);
    setMarks(m);
    if (best === undefined || s.score > best) {
      setBest(s.score);
      await saveAi('memorise', book.id, q.id, s.score);
    }
    // A word-perfect recall counts as a good flashcard review.
    if (s.perfect && !counted) {
      await updateQuote(q.id, { review: schedule(q.review, 2) });
      setCounted(true);
      onChanged();
    }
    window.setTimeout(() => result.current?.focus(), 0);
  };

  return (
    <div className="learn">
      <label className="stack">
        <span>Quotation to learn</span>
        <select className="field" value={q.id} onChange={(e) => setId(e.target.value)}>
          {pool.map((x) => (
            <option key={x.id} value={x.id}>
              {x.text.length > 70 ? `${x.text.slice(0, 68).trim()}…` : x.text}
            </option>
          ))}
        </select>
      </label>

      <ol className="learn__steps" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button className={`learn__step ${i === step ? 'is-on' : ''}`} aria-current={i === step ? 'step' : undefined} onClick={() => setStep(i)}>
              <span className="learn__n">{i + 1}</span> {s}
            </button>
          </li>
        ))}
      </ol>

      {step < 3 ? (
        <>
          <blockquote
            className="learn__cue"
            aria-label={step === 0 ? 'The quotation' : `The quotation with ${step === 1 ? 'every other word' : 'every word'} cut to its first letter`}
          >
            {parts.map((p, i) =>
              p.cut ? (
                <span key={i} className="learn__cut">
                  {p.text}
                </span>
              ) : (
                p.text
              ),
            )}
          </blockquote>
          <p className="qt__cite">{citation(q)}</p>
          <p className="muted">{step === 0 ? 'Read it aloud two or three times.' : 'Say it aloud, filling in each word from memory.'}</p>
          <div className="row">
            <button className="btn btn--primary" onClick={() => setStep(step + 1)}>
              Next step
            </button>
            {step > 0 && (
              <button className="btn btn--ghost" onClick={() => setStep(step - 1)}>
                Back
              </button>
            )}
          </div>
        </>
      ) : !marks ? (
        <>
          <label className="stack">
            <span>Type the quotation from memory</span>
            <textarea
              ref={area}
              className="field learn__type"
              rows={4}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
            />
          </label>
          <div className="row">
            <button className="btn btn--primary" disabled={!typed.trim()} onClick={() => void check()}>
              Check my words
            </button>
            <button className="btn btn--ghost" onClick={() => setStep(2)}>
              Back to the first letters
            </button>
          </div>
          {best !== undefined && <p className="muted">Your best so far: {best}%.</p>}
        </>
      ) : (
        <div className="learn__result" ref={result} tabIndex={-1} aria-live="polite">
          <p className="learn__score">
            <strong>{score!.score}%</strong>: {score!.right} of {score!.total} words right
            {marks.some((m) => m.kind === 'extra') ? `, ${marks.filter((m) => m.kind === 'extra').length} extra` : ''}.{score!.perfect ? ' Word perfect.' : ''}{' '}
            Your best: {best ?? score!.score}%.
          </p>
          {score!.perfect && counted && <p className="muted">Counted as a Good review in your flashcards.</p>}
          <p className="learn__marked">
            {marks.map((m, i) => (
              <span key={i}>
                {m.kind === 'right' && <span className="lm lm--right">{m.want}</span>}
                {m.kind === 'missing' && (
                  <span className="lm lm--missing">
                    <span className="sr-only">missing: </span>[{m.want}]
                  </span>
                )}
                {m.kind === 'wrong' && (
                  <span className="lm lm--wrong">
                    <span className="sr-only">wrong: </span>
                    <s>{m.got}</s> <span className="lm__want">{m.want}</span>
                  </span>
                )}
                {m.kind === 'extra' && (
                  <span className="lm lm--extra">
                    <span className="sr-only">extra: </span>
                    <s>{m.got}</s>
                  </span>
                )}{' '}
              </span>
            ))}
          </p>
          <p className="muted learn__key">
            Right words plain; [missing words] in brackets; wrong words struck through with the right one after; extra words struck through.
          </p>
          <div className="row">
            <button
              className="btn btn--primary"
              onClick={() => {
                setMarks(null);
                setTyped('');
              }}
            >
              Try again
            </button>
            <button
              className="btn btn--ghost"
              onClick={() => {
                setMarks(null);
                setTyped('');
                setStep(0);
              }}
            >
              Start over
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
