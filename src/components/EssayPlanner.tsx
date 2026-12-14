import { useEffect, useMemo, useRef, useState } from 'react';
import type { BookMeta, Quote, Settings } from '../lib/types';
import { useDialog } from '../hooks/useDialog';
import { useAiWork } from '../hooks/useAiWork';
import { deleteEssay, listEssays, saveEssay, uid } from '../lib/storage';
import { download } from '../lib/export';
import { aiKeys, hasAi } from '../lib/settings';
import { openAiSettings } from '../lib/openAi';
import { openPractice } from './PracticeTools';
import type { ArgumentCheck } from '../lib/essayAi';
import {
  addPara,
  attachQuote,
  detachQuote,
  feedbackFor,
  filterQuotes,
  isEmptyPlan,
  movePara,
  moveQuote,
  newPlan,
  overallStale,
  paraFeedback,
  planFileName,
  planMarkdown,
  planQuotes,
  planText,
  planTitle,
  quoteReference,
  quoteWhere,
  removePara,
  setPoint,
  type EssayPlan,
  type PlanFeedback,
} from '../lib/essay';

const VERDICT: Record<ArgumentCheck['paragraphs'][number]['verdict'], string> = {
  supports: 'Supports your argument',
  partly: 'Partly supports it',
  off: 'Drifts from your argument',
};

/** Plan an essay from saved quotes: question, argument, paragraphs with their points and quotes. Saved as you type. */
export function EssayPlanner({
  books,
  quotes,
  settings,
  bookId,
  onClose,
}: {
  books: BookMeta[];
  quotes: Quote[];
  settings: Settings;
  /** Opened from a book's page: start on that book's latest plan, offering its quotes first. */
  bookId?: string;
  onClose: () => void;
}) {
  const [plans, setPlans] = useState<EssayPlan[] | null>(null);
  const [plan, setPlanRaw] = useState<EssayPlan>(() => newPlan(uid(), bookId));
  const [picking, setPicking] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [note, setNote] = useState('');
  const [check, setCheck] = useState<{ busy?: boolean; error?: string; result?: PlanFeedback; planId?: string }>({});
  const work = useAiWork(settings.aiProvider);
  const card = useRef<HTMLDivElement>(null);
  const dirty = useRef(false);
  // Plans already in storage: emptying one of these is a change worth saving.
  const stored = useRef(new Set<string>());
  useDialog(card, true, '#ep-question');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (picking) setPicking(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, picking]);

  // Start on the latest plan (for this book, when opened from a book's page), or a fresh one.
  useEffect(() => {
    let live = true;
    void listEssays().then((all) => {
      if (!live) return;
      for (const p of all) stored.current.add(p.id);
      setPlans(all);
      const usesBook = (p: EssayPlan) => p.bookId === bookId || planQuotes(p, quotes).some((q) => q.bookId === bookId);
      const start = bookId ? all.find(usesBook) : all[0];
      if (start) setPlanRaw(start);
    });
    return () => {
      live = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Store a changed plan and keep the list in step; a new plan stays unstored until something is typed.
  const persist = (p: EssayPlan) => {
    dirty.current = false;
    if (isEmptyPlan(p) && !stored.current.has(p.id)) return;
    stored.current.add(p.id);
    void saveEssay(p);
    setPlans((ps) => [p, ...(ps ?? []).filter((x) => x.id !== p.id)]);
  };
  // Save a moment after each change.
  useEffect(() => {
    if (!dirty.current) return;
    const t = window.setTimeout(() => persist(plan), 400);
    return () => window.clearTimeout(t);
  }, [plan]); // eslint-disable-line react-hooks/exhaustive-deps
  // Save straight away on close, so nothing typed in the last moment is lost.
  const latest = useRef(plan);
  latest.current = plan;
  useEffect(
    () => () => {
      if (dirty.current && (!isEmptyPlan(latest.current) || stored.current.has(latest.current.id))) void saveEssay(latest.current);
    },
    [],
  );

  const edit = (fn: (p: EssayPlan) => EssayPlan) => {
    dirty.current = true;
    setNote('');
    setPlanRaw((p) => ({ ...fn(p), updatedAt: Date.now() }));
  };
  const switchTo = (p: EssayPlan) => {
    // Save what was typed in the last moment, into the list too, so coming back finds it.
    if (dirty.current) persist(plan);
    dirty.current = false;
    setPlanRaw(p);
    setPicking(null);
    setConfirmDelete(false);
    setCheck({});
    setNote('');
  };

  const byId = useMemo(() => new Map(quotes.map((q) => [q.id, q])), [quotes]);
  const confidential = useMemo(() => new Set(books.filter((b) => b.confidential).map((b) => b.id)), [books]);
  const saved = plans ?? [];
  const isStored = saved.some((p) => p.id === plan.id);
  const listed = isStored ? saved : isEmptyPlan(plan) ? saved : [plan, ...saved];

  // Focus follows a moved paragraph or quote, so the keyboard can keep moving it.
  const focusSoon = (id: string, fallback: string) =>
    requestAnimationFrame(() => {
      const el = document.getElementById(id) as HTMLButtonElement | null;
      (el && !el.disabled ? el : document.getElementById(fallback))?.focus();
    });

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNote(done);
    } catch {
      setNote('Couldn’t copy. Your browser didn’t allow it.');
    }
  };

  const runCheck = async () => {
    const checked = plan;
    const used = planQuotes(plan, quotes);
    setCheck({ busy: true, planId: plan.id });
    try {
      const { checkArgument } = await import('../lib/essayAi');
      const result = await checkArgument(
        aiKeys(settings),
        {
          question: plan.question,
          argument: plan.argument,
          paras: plan.paras.map((x) => ({
            point: x.point,
            quotes: x.quoteIds
              .map((id) => byId.get(id))
              .filter((q): q is Quote => !!q)
              .map((q) => ({ text: q.text, ref: quoteReference(q) })),
          })),
        },
        used.some((q) => confidential.has(q.bookId)),
      );
      // Held by paragraph, so it moves with a paragraph that is moved and goes with one that is removed.
      setCheck({ result: feedbackFor(checked, result), planId: plan.id });
    } catch (e) {
      setCheck({ error: (e as Error).message, planId: plan.id });
    }
  };
  const feedback = check.planId === plan.id ? check : {};
  // The book a timed practice answer from this plan is for.
  const practiceBook = [plan.bookId, ...planQuotes(plan, quotes).map((q) => q.bookId)].find((id) => id && books.some((b) => b.id === id));
  const canCheck = !!plan.argument.trim() && plan.paras.some((x) => x.point.trim());

  return (
    <div className="modal" onClick={onClose}>
      <div
        className="modal__card modal__card--wide ep"
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ep-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row row--between ep__top">
          <h2 id="ep-title">Plan an essay</h2>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
            Close
          </button>
        </div>
        {(listed.length > 1 || !isEmptyPlan(plan) || isStored) && (
          <div className="row ep__plans">
            {listed.length > 1 && (
              <select
                className="field field--inline"
                aria-label="Your essay plans"
                value={plan.id}
                onChange={(e) => {
                  const p = listed.find((x) => x.id === e.target.value);
                  if (p) switchTo(p);
                }}
              >
                {listed.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id === plan.id ? planTitle(plan, 60) : planTitle(p, 60)}
                  </option>
                ))}
              </select>
            )}
            {!isEmptyPlan(plan) && (
              <button type="button" className="link" onClick={() => switchTo(newPlan(uid(), bookId))}>
                Start a new plan
              </button>
            )}
            {(!isEmptyPlan(plan) || isStored) &&
              (confirmDelete ? (
                <span>
                  Delete this plan?{' '}
                  <button
                    type="button"
                    className="link link--danger"
                    onClick={async () => {
                      await deleteEssay(plan.id);
                      stored.current.delete(plan.id);
                      const rest = saved.filter((p) => p.id !== plan.id);
                      setPlans(rest);
                      dirty.current = false;
                      switchTo(rest[0] ?? newPlan(uid(), bookId));
                      setNote('Plan deleted.');
                    }}
                  >
                    Delete
                  </button>{' '}
                  <button type="button" className="link" onClick={() => setConfirmDelete(false)}>
                    Keep it
                  </button>
                </span>
              ) : (
                <button type="button" className="link" onClick={() => setConfirmDelete(true)}>
                  Delete this plan
                </button>
              ))}
          </div>
        )}

        <label>
          The question
          <textarea
            id="ep-question"
            className="field ep__area"
            rows={2}
            value={plan.question}
            onChange={(e) => edit((p) => ({ ...p, question: e.target.value }))}
            placeholder="How does Homer present hospitality in the Odyssey?"
          />
        </label>
        <label>
          Your argument, in one or two sentences
          <textarea
            className="field ep__area"
            rows={3}
            value={plan.argument}
            onChange={(e) => edit((p) => ({ ...p, argument: e.target.value }))}
            placeholder="Hospitality is the poem’s test of character: how hosts treat strangers shows who deserves to rule."
          />
        </label>
        {feedback.result?.overall && (
          <p className="ep__overall">
            <span className="ep__label">Feedback: </span>
            {feedback.result.overall}
            {overallStale(feedback.result, plan) && <span className="muted small"> (Given before you changed the question or argument.)</span>}
          </p>
        )}

        <ol className="ep__paras">
          {plan.paras.map((x, i) => {
            const n = i + 1;
            const fb = paraFeedback(feedback.result, x);
            return (
              <li key={x.id} className="ep__para">
                <div className="row row--between ep__para-head">
                  <h3 className="ep__para-title">Paragraph {n}</h3>
                  <div className="row ep__moves">
                    <button
                      type="button"
                      id={`ep-up-${x.id}`}
                      className="btn btn--ghost btn--sm ep__arrow"
                      aria-label={`Move paragraph ${n} up`}
                      disabled={i === 0}
                      onClick={() => {
                        edit((p) => movePara(p, x.id, -1));
                        focusSoon(`ep-up-${x.id}`, `ep-down-${x.id}`);
                      }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      id={`ep-down-${x.id}`}
                      className="btn btn--ghost btn--sm ep__arrow"
                      aria-label={`Move paragraph ${n} down`}
                      disabled={i === plan.paras.length - 1}
                      onClick={() => {
                        edit((p) => movePara(p, x.id, 1));
                        focusSoon(`ep-down-${x.id}`, `ep-up-${x.id}`);
                      }}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      aria-label={`Remove paragraph ${n}`}
                      onClick={() => {
                        edit((p) => removePara(p, x.id));
                        if (picking === x.id) setPicking(null);
                        requestAnimationFrame(() => document.getElementById('ep-add-para')?.focus());
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <label>
                  <span className="sr-only">Paragraph {n}: </span>Point
                  <textarea
                    className="field ep__area"
                    rows={2}
                    value={x.point}
                    onChange={(e) => edit((p) => setPoint(p, x.id, e.target.value))}
                    placeholder="What this paragraph argues"
                  />
                </label>
                {fb && (
                  <p className={`ep__fb ep__fb--${fb.verdict}`}>
                    <span className="ep__badge">{VERDICT[fb.verdict]}</span> {fb.comment}
                    {fb.stale && <span className="muted small"> (Given before you changed this paragraph.)</span>}
                  </p>
                )}
                {x.quoteIds.length > 0 && (
                  <ul className="ep__quotes" aria-label={`Quotes for paragraph ${n}`}>
                    {x.quoteIds.map((id, k) => {
                      const q = byId.get(id);
                      return (
                        <li key={id} className="ep__quote">
                          {q ? (
                            <>
                              <blockquote className="ep__qtext">{q.text}</blockquote>
                              <p className="ep__where small muted">{quoteWhere(q)}</p>
                            </>
                          ) : (
                            <p className="muted small">A quote that’s no longer in your notebook.</p>
                          )}
                          <div className="row ep__qtools">
                            <button
                              type="button"
                              id={`ep-qup-${x.id}-${id}`}
                              className="btn btn--ghost btn--sm ep__arrow"
                              aria-label="Move quote up"
                              disabled={k === 0}
                              onClick={() => {
                                edit((p) => moveQuote(p, x.id, id, -1));
                                focusSoon(`ep-qup-${x.id}-${id}`, `ep-qdown-${x.id}-${id}`);
                              }}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              id={`ep-qdown-${x.id}-${id}`}
                              className="btn btn--ghost btn--sm ep__arrow"
                              aria-label="Move quote down"
                              disabled={k === x.quoteIds.length - 1}
                              onClick={() => {
                                edit((p) => moveQuote(p, x.id, id, 1));
                                focusSoon(`ep-qdown-${x.id}-${id}`, `ep-qup-${x.id}-${id}`);
                              }}
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              onClick={() => {
                                edit((p) => detachQuote(p, x.id, id));
                                requestAnimationFrame(() => document.getElementById(`ep-pick-${x.id}`)?.focus());
                              }}
                            >
                              Take out
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {picking === x.id ? (
                  <QuotePicker
                    books={books}
                    quotes={quotes}
                    bookId={plan.bookId}
                    chosen={x.quoteIds}
                    onAdd={(id) => edit((p) => attachQuote(p, x.id, id))}
                    onRemove={(id) => edit((p) => detachQuote(p, x.id, id))}
                    onDone={() => {
                      setPicking(null);
                      requestAnimationFrame(() => document.getElementById(`ep-pick-${x.id}`)?.focus());
                    }}
                  />
                ) : (
                  <button type="button" id={`ep-pick-${x.id}`} className="btn btn--sm" onClick={() => setPicking(x.id)} disabled={!quotes.length}>
                    Add quotes
                  </button>
                )}
              </li>
            );
          })}
        </ol>
        {!quotes.length && <p className="muted small">Save quotes while you read (press Q) and they’ll be here to add to your paragraphs.</p>}
        <button type="button" id="ep-add-para" className="btn" onClick={() => edit((p) => addPara(p))}>
          Add a paragraph
        </button>

        <section className="ep__out" aria-label="Use your plan">
          <div className="row">
            <button type="button" className="btn btn--sm" onClick={() => copy(planMarkdown(plan, quotes), 'Copied as Markdown.')} disabled={isEmptyPlan(plan)}>
              Copy as Markdown
            </button>
            <button type="button" className="btn btn--sm" onClick={() => copy(planText(plan, quotes), 'Copied as text.')} disabled={isEmptyPlan(plan)}>
              Copy as text
            </button>
            <button
              type="button"
              className="btn btn--sm"
              disabled={isEmptyPlan(plan)}
              onClick={() => download(new Blob([planMarkdown(plan, quotes)], { type: 'text/markdown' }), planFileName(plan, 'md'))}
            >
              Download Markdown
            </button>
            <button
              type="button"
              className="btn btn--sm"
              disabled={isEmptyPlan(plan)}
              onClick={() => download(new Blob([planText(plan, quotes)], { type: 'text/plain' }), planFileName(plan, 'txt'))}
            >
              Download text
            </button>
            {practiceBook && (
              <button
                type="button"
                className="btn btn--sm"
                disabled={isEmptyPlan(plan)}
                onClick={() => {
                  persist(plan);
                  onClose();
                  openPractice(practiceBook, plan.id);
                }}
              >
                Write it as timed practice
              </button>
            )}
          </div>
          {hasAi(settings) ? (
            <div className="row">
              <button type="button" className="btn btn--sm" onClick={runCheck} disabled={!canCheck || check.busy}>
                {check.busy ? (work ?? 'Checking…') : 'Check my argument'}
              </button>
              {!canCheck && <span className="muted small">Write your argument and at least one point first.</span>}
            </div>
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
              to have your argument checked.
            </p>
          )}
          {feedback.error && <p className="hint hint--error">{feedback.error}</p>}
          {feedback.result && <p className="hint">AI feedback is a second opinion, not a mark. Your plan is unchanged.</p>}
        </section>
        <p className="ep__note small" role="status">
          {note}
        </p>
      </div>
    </div>
  );
}

/** Saved quotes to add to a paragraph: filter by book, tag or words, add with one tap. */
function QuotePicker({
  books,
  quotes,
  bookId,
  chosen,
  onAdd,
  onRemove,
  onDone,
}: {
  books: BookMeta[];
  quotes: Quote[];
  bookId?: string;
  chosen: string[];
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
  onDone: () => void;
}) {
  const fromBooks = [...new Map(quotes.map((q) => [q.bookId, books.find((b) => b.id === q.bookId)?.title ?? q.bookTitle])).entries()];
  const [book, setBook] = useState(bookId && fromBooks.some(([id]) => id === bookId) ? bookId : '');
  const [tag, setTag] = useState('');
  const [find, setFind] = useState('');
  const tags = [...new Set(quotes.filter((q) => !book || q.bookId === book).flatMap((q) => q.tags ?? []))].sort((a, b) => a.localeCompare(b));
  const activeTag = tags.includes(tag) ? tag : '';
  const shown = filterQuotes(quotes, { book, tag: activeTag, find });
  const findRef = useRef<HTMLInputElement>(null);
  useEffect(() => findRef.current?.focus(), []);
  return (
    <div className="ep__picker" role="group" aria-label="Add quotes from your notebook">
      <div className="row ep__filters">
        <input
          ref={findRef}
          className="field ep__find"
          type="search"
          placeholder="Find a quote"
          aria-label="Find a quote"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        {fromBooks.length > 1 && (
          <select className="field field--inline" value={book} onChange={(e) => setBook(e.target.value)} aria-label="Quotes from">
            <option value="">All books</option>
            {fromBooks.map(([id, t]) => (
              <option key={id} value={id}>
                {t}
              </option>
            ))}
          </select>
        )}
        {tags.length > 0 && (
          <select className="field field--inline" value={activeTag} onChange={(e) => setTag(e.target.value)} aria-label="Tagged">
            <option value="">Any tag</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        )}
        <button type="button" className="btn btn--primary btn--sm" onClick={onDone}>
          Done
        </button>
      </div>
      {shown.length ? (
        <ul className="ep__choices">
          {shown.map((q) => {
            const on = chosen.includes(q.id);
            return (
              <li key={q.id} className="ep__choice">
                <div>
                  <p className="ep__ctext">{q.text}</p>
                  <p className="small muted">
                    {quoteWhere(q)}
                    {q.tags?.length ? ` · ${q.tags.join(', ')}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  className={`btn btn--sm ep__add ${on ? 'is-on' : ''}`}
                  aria-pressed={on}
                  onClick={() => (on ? onRemove(q.id) : onAdd(q.id))}
                  title={on ? 'Added. Press again to take it out.' : undefined}
                >
                  {on ? 'Added' : 'Add'}
                  <span className="sr-only">: {q.text.slice(0, 60)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted small">No saved quotes match.</p>
      )}
    </div>
  );
}
