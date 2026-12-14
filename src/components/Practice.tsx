import { useEffect, useMemo, useRef, useState } from 'react';
import type { BookMeta, Quote, Settings, StoredBook } from '../lib/types';
import type { Tracker } from '../lib/ai';
import { useDialog } from '../hooks/useDialog';
import { useAiWork } from '../hooks/useAiWork';
import { getAi, getPractice, getProgress, getSummary, listEssays, loadBook, uid, updatePractice } from '../lib/storage';
import { tokenize, type Tokenized } from '../lib/rsvp';
import { readingState } from '../lib/plan';
import { bookNames } from '../lib/people';
import { matchQuote } from '../lib/locate';
import { bookWording, checkQuotation, findQuotations, indexBook, wordingParts } from '../lib/quotecheck';
import { filterQuotes, planQuotes, planTitle, quoted, quoteWhere, type EssayPlan } from '../lib/essay';
import { download, surname } from '../lib/export';
import { aiKeys, hasAi } from '../lib/settings';
import { openAiSettings } from '../lib/openAi';
import { announce } from '../lib/announce';
import {
  AOS,
  AO_WORDS,
  BAND_WORDS,
  NO_PRACTICE,
  QUESTION_SHAPES,
  TIMES,
  attemptFileName,
  attemptMarkdown,
  attemptText,
  bookThemes,
  clockLabel,
  countWords,
  fillQuestion,
  parseFeedback,
  putAttempt,
  questionNames,
  removeAttempt,
  secondsLeft,
  tidyQuestions,
  timeTaken,
  timerCue,
  type Attempt,
  type Practice as PracticeRecord,
  type QuoteIssue,
} from '../lib/practice';

type View = { kind: 'setup' } | { kind: 'write'; id: string } | { kind: 'review'; id: string };
type Ideas = 'book' | 'ai' | 'plan';

const TIME_KEY = 'matilda:practiceTime';
const savedTime = (): number | null => {
  const v = localStorage.getItem(TIME_KEY);
  if (v === 'untimed') return null;
  return TIMES.includes(Number(v)) ? Number(v) : 45;
};
const dateOf = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Check every quotation in an answer against the book, offline. */
function checkAgainstBook(tk: Tokenized, text: string): { issues: QuoteIssue[]; quoted: number } {
  const found = findQuotations(text);
  if (!found.length) return { issues: [], quoted: 0 };
  const idx = indexBook(tk.tokens);
  const issues: QuoteIssue[] = [];
  for (const q of found) {
    const c = checkQuotation(idx, q.text);
    if (c.status === 'exact') continue;
    issues.push(
      c.status === 'close'
        ? { text: q.text, status: 'close', wording: bookWording(wordingParts(idx, c, q.text), q.mark) }
        : { text: q.text, status: 'missing' },
    );
  }
  return { issues, quoted: found.length };
}

/** Timed essay practice for one book: choose a question and a time, write, then check quotations and get feedback. */
export function Practice({
  meta,
  planId,
  books,
  quotes,
  settings,
  onClose,
}: {
  meta: BookMeta;
  /** Opened from an essay plan: start from it. */
  planId?: string;
  books: BookMeta[];
  quotes: Quote[];
  settings: Settings;
  onClose: () => void;
}) {
  const [book, setBook] = useState<StoredBook | null>(null);
  const [place, setPlace] = useState(0);
  const [finished, setFinished] = useState(false);
  const [record, setRecord] = useState<PracticeRecord>(NO_PRACTICE);
  const [plans, setPlans] = useState<EssayPlan[]>([]);
  const [view, setView] = useState<View>({ kind: 'setup' });
  const [question, setQuestion] = useState('');
  const [fromPlan, setFromPlan] = useState<string | undefined>(planId);
  const [limit, setLimit] = useState<number | null>(savedTime);
  const [ideas, setIdeas] = useState<Ideas>(planId ? 'plan' : 'book');
  const card = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const panelOpen = useRef(false);
  const closePanel = useRef<() => void>(() => {});
  useDialog(card, true, '#pr-question');

  useEffect(() => {
    let live = true;
    void Promise.all([loadBook(meta.id), getProgress(meta.id), getPractice(meta.id), listEssays()]).then(([b, p, r, all]) => {
      if (!live) return;
      setBook(b);
      setPlace(p?.index ?? 0);
      setFinished(readingState(p, meta.wordCount) === 'finished');
      setRecord(r);
      const mine = all.filter((x) => x.bookId === meta.id || planQuotes(x, quotes).some((q) => q.bookId === meta.id));
      setPlans(mine);
      const start = planId && all.find((x) => x.id === planId);
      if (start) {
        if (!mine.includes(start)) setPlans([start, ...mine]);
        setQuestion(start.question);
      }
    });
    return () => {
      live = false;
    };
  }, [meta.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (panelOpen.current) closePanel.current();
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // A new view: move to its heading, so keyboard and screen reader users start at the top of it.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    // The answer box takes focus itself when writing starts.
    if (view.kind !== 'write') heading.current?.focus();
  }, [view.kind]);

  const tk = useMemo(() => (book ? tokenize(book.chapters) : null), [book]);
  const save = async (a: Attempt) => setRecord(await updatePractice(meta.id, (p) => putAttempt(p, a)));
  const attempt = view.kind === 'setup' ? undefined : record.attempts.find((a) => a.id === view.id);
  const ref = { title: meta.title, author: meta.author };

  const start = () => {
    localStorage.setItem(TIME_KEY, limit === null ? 'untimed' : String(limit));
    const now = Date.now();
    const a: Attempt = {
      id: uid(),
      question: question.trim(),
      limit,
      used: 0,
      text: '',
      startedAt: now,
      updatedAt: now,
      ...(fromPlan ? { planId: fromPlan } : {}),
    };
    // Not stored until something is written.
    setRecord((r) => ({ ...r, attempts: [a, ...r.attempts] }));
    setView({ kind: 'write', id: a.id });
  };

  return (
    <div className="modal" onClick={view.kind === 'write' ? undefined : onClose}>
      <div
        className={`modal__card modal__card--wide pr ${view.kind === 'write' ? 'pr--writing' : ''}`}
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pr-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row row--between pr__top">
          <h2 id="pr-title" ref={heading} tabIndex={-1}>
            {view.kind === 'setup' ? 'Practise an exam question' : view.kind === 'write' ? 'Write your answer' : 'Your answer'}
            <span className="pr__book">{meta.title}</span>
          </h2>
          {view.kind !== 'write' && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
              Close
            </button>
          )}
        </div>

        {view.kind === 'setup' && (
          <Setup
            meta={meta}
            tk={tk}
            place={place}
            finished={finished}
            quotes={quotes}
            plans={plans}
            settings={settings}
            question={question}
            setQuestion={(q, plan) => {
              setQuestion(q);
              setFromPlan(plan);
            }}
            fromPlan={fromPlan}
            ideas={ideas}
            setIdeas={setIdeas}
            limit={limit}
            setLimit={setLimit}
            onStart={start}
            onClose={onClose}
            record={record}
            chapterTitles={book?.chapters.map((c) => c.title) ?? []}
            onOpen={(a) => setView({ kind: a.finishedAt ? 'review' : 'write', id: a.id })}
          />
        )}

        {view.kind === 'write' && attempt && (
          <Writing
            key={attempt.id}
            attempt={attempt}
            books={books}
            quotes={quotes}
            meta={meta}
            plan={plans.find((p) => p.id === attempt.planId)}
            onSave={save}
            onFinish={async (a) => {
              const checked = tk ? checkAgainstBook(tk, a.text) : { issues: [], quoted: 0 };
              await save({ ...a, ...checked, finishedAt: Date.now(), updatedAt: Date.now() });
              setView({ kind: 'review', id: a.id });
            }}
            onClose={onClose}
            panel={(open, close) => {
              panelOpen.current = open;
              closePanel.current = close;
            }}
          />
        )}

        {view.kind === 'review' && attempt && (
          <Review
            attempt={attempt}
            meta={meta}
            tk={tk}
            settings={settings}
            onSave={save}
            onBack={() => setView({ kind: 'setup' })}
            onClose={onClose}
            onDelete={async () => {
              setRecord(await updatePractice(meta.id, (p) => removeAttempt(p, attempt.id)));
              setView({ kind: 'setup' });
              announce('Answer deleted.');
            }}
            bookRef={ref}
          />
        )}
      </div>
    </div>
  );
}

/* ---- Choosing a question and a time ---- */

function Setup({
  meta,
  tk,
  place,
  finished,
  quotes,
  plans,
  settings,
  question,
  setQuestion,
  fromPlan,
  ideas,
  setIdeas,
  limit,
  setLimit,
  onStart,
  onClose,
  record,
  onOpen,
  chapterTitles,
}: {
  chapterTitles: string[];
  meta: BookMeta;
  tk: Tokenized | null;
  place: number;
  finished: boolean;
  quotes: Quote[];
  plans: EssayPlan[];
  settings: Settings;
  question: string;
  setQuestion: (q: string, planId?: string) => void;
  fromPlan?: string;
  ideas: Ideas;
  setIdeas: (i: Ideas) => void;
  limit: number | null;
  setLimit: (m: number | null) => void;
  onStart: () => void;
  onClose: () => void;
  record: PracticeRecord;
  onOpen: (a: Attempt) => void;
}) {
  const tabs: [Ideas, string][] = [
    ['book', 'Questions from the book'],
    ['ai', 'Questions from AI'],
    ...(plans.length ? [['plan', 'Write from a plan'] as [Ideas, string]] : []),
  ];
  return (
    <>
      <label>
        The question
        <textarea
          id="pr-question"
          className="field pr__question"
          rows={2}
          value={question}
          onChange={(e) => setQuestion(e.target.value, fromPlan)}
          placeholder="Type your own, or pick one below"
        />
      </label>

      <section className="pr__ideas" aria-label="Ideas for a question">
        <div className="pr__tabs" role="group" aria-label="Where to find a question">
          {tabs.map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`btn btn--sm ${ideas === k ? 'is-on' : 'btn--ghost'}`}
              aria-pressed={ideas === k}
              onClick={() => setIdeas(k)}
            >
              {label}
            </button>
          ))}
        </div>
        {ideas === 'book' && (
          <FromBook meta={meta} tk={tk} place={place} finished={finished} quotes={quotes} question={question} onPick={(q) => setQuestion(q)} />
        )}
        {ideas === 'ai' && (
          <Suggest
            meta={meta}
            tk={tk}
            place={place}
            finished={finished}
            quotes={quotes}
            settings={settings}
            chapterTitles={chapterTitles}
            question={question}
            onPick={(q) => setQuestion(q)}
            onClose={onClose}
          />
        )}
        {ideas === 'plan' && (
          <ul className="pr__picks">
            {plans.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={`pr__pick ${fromPlan === p.id ? 'is-on' : ''}`}
                  aria-pressed={fromPlan === p.id}
                  onClick={() => setQuestion(p.question.trim() || question, fromPlan === p.id ? undefined : p.id)}
                >
                  {planTitle(p, 120)}
                  <span className="small muted"> · {plural(p.paras.filter((x) => x.point.trim()).length, 'paragraph')}</span>
                </button>
              </li>
            ))}
            {fromPlan && <p className="small muted">Your plan will be beside your answer while you write.</p>}
          </ul>
        )}
      </section>

      <fieldset className="pr__times">
        <legend>Time</legend>
        <div className="row pr__time-row">
          {TIMES.map((t) => (
            <label key={String(t)} className="pr__time">
              <input type="radio" name="pr-time" checked={limit === t} onChange={() => setLimit(t)} />
              {t === null ? 'Untimed' : `${t} min`}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="row">
        <button type="button" className="btn btn--primary" disabled={!question.trim()} onClick={onStart}>
          Start writing
        </button>
        {!question.trim() && <span className="small muted">Choose or type a question first.</span>}
      </div>

      <History record={record} onOpen={onOpen} />
    </>
  );
}

/** The reader's place as a token limit: the whole book once it's finished. */
const limitOf = (tk: Tokenized, place: number, finished: boolean) => (finished ? tk.tokens.length : Math.min(place, tk.tokens.length));
const chapterAt = (tk: Tokenized, i: number) => Math.max(0, tk.chapterStart.filter((s) => s <= i).length - 1);

function useThemes(meta: BookMeta, tk: Tokenized | null, place: number, finished: boolean, quotes: Quote[]) {
  const [motifs, setMotifs] = useState<string[]>([]);
  useEffect(() => {
    if (!tk) return;
    let live = true;
    const upTo = finished ? tk.chapterStart.length - 1 : chapterAt(tk, place);
    void Promise.all(Array.from({ length: upTo + 1 }, (_, i) => getAi<Tracker>('tracker', meta.id, i))).then((all) => {
      if (live) setMotifs(all.flatMap((t) => (Array.isArray(t?.motifs) ? t.motifs.map((m) => m.motif) : [])));
    });
    return () => {
      live = false;
    };
  }, [tk, place, finished, meta.id]);
  const tags = useMemo(() => quotes.filter((q) => q.bookId === meta.id).flatMap((q) => q.tags ?? []), [quotes, meta.id]);
  return useMemo(() => bookThemes(motifs, tags), [motifs, tags]);
}

function useNames(tk: Tokenized | null, place: number, finished: boolean, title: string) {
  return useMemo(() => (tk ? questionNames(bookNames(tk, limitOf(tk, place, finished), 12), title) : []), [tk, place, finished, title]);
}

const OWN = '\u0000own';

function FromBook({
  meta,
  tk,
  place,
  finished,
  quotes,
  question,
  onPick,
}: {
  meta: BookMeta;
  tk: Tokenized | null;
  place: number;
  finished: boolean;
  quotes: Quote[];
  question: string;
  onPick: (q: string) => void;
}) {
  const names = useNames(tk, place, finished, meta.title);
  const { themes, common } = useThemes(meta, tk, place, finished, quotes);
  const [character, setCharacter] = useState('');
  const [theme, setTheme] = useState('');
  // A theme of the reader's own, typed in.
  const [own, setOwn] = useState<string | null>(null);
  const [trait, setTrait] = useState('');
  const who = names.includes(character) ? character : (names[0] ?? '');
  const what = own ?? (themes.includes(theme) ? theme : (themes[0] ?? ''));
  const values = { title: meta.title, writer: surname(meta.author), character: who, theme: what, trait };
  const shapes = QUESTION_SHAPES.filter((s) => (who || !s.needs.includes('character')) && (what || !s.needs.includes('theme')));
  if (!tk) return <p className="small muted">Opening the book…</p>;
  return (
    <div className="pr__frombook">
      <div className="row pr__slots">
        {names.length > 0 && (
          <label className="pr__slot">
            Character
            <select className="field" value={who} onChange={(e) => setCharacter(e.target.value)}>
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
        )}
        <label className="pr__slot">
          Theme
          <select
            className="field"
            value={own === null ? what : OWN}
            onChange={(e) => {
              if (e.target.value === OWN) setOwn('');
              else {
                setOwn(null);
                setTheme(e.target.value);
              }
            }}
          >
            {themes.map((t) => (
              <option key={t}>{t}</option>
            ))}
            <option value={OWN}>Another theme…</option>
          </select>
        </label>
        {own !== null && (
          <label className="pr__slot">
            Your theme
            <input className="field" value={own} placeholder="memory, disguise" onChange={(e) => setOwn(e.target.value)} autoFocus />
          </label>
        )}
        {who && (
          <label className="pr__slot">
            A quality
            <input className="field" value={trait} placeholder="loyal, an outsider" onChange={(e) => setTrait(e.target.value)} />
          </label>
        )}
      </div>
      {!names.length && (
        <p className="small muted">
          {place > 0 || finished ? 'No characters named often enough yet.' : 'Read a little first and the people you’ve met will be offered here.'}
        </p>
      )}
      {common && <p className="small muted">These are common themes. Tag your saved quotes with this book’s themes and they’ll be offered instead.</p>}
      <ul className="pr__picks">
        {shapes.map((s) => {
          const q = fillQuestion(s, values);
          if (!q) return null;
          return (
            <li key={s.id}>
              <button type="button" className={`pr__pick ${q === question ? 'is-on' : ''}`} aria-pressed={q === question} onClick={() => onPick(q)}>
                {q}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Suggest({
  meta,
  tk,
  place,
  finished,
  quotes,
  settings,
  chapterTitles,
  question,
  onPick,
  onClose,
}: {
  meta: BookMeta;
  tk: Tokenized | null;
  place: number;
  finished: boolean;
  quotes: Quote[];
  settings: Settings;
  chapterTitles: string[];
  question: string;
  onPick: (q: string) => void;
  onClose: () => void;
}) {
  const names = useNames(tk, place, finished, meta.title);
  const { themes, common } = useThemes(meta, tk, place, finished, quotes);
  const [state, setState] = useState<{ busy?: boolean; error?: string; list?: string[] }>({});
  const work = useAiWork(settings.aiProvider);
  if (!hasAi(settings))
    return (
      <p className="small muted">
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
        to have questions suggested.
      </p>
    );
  const run = async () => {
    if (!tk) return;
    setState({ busy: true });
    try {
      const upTo = finished ? tk.chapterStart.length - 1 : chapterAt(tk, place);
      const titles = chapterTitles.slice(0, upTo + 1);
      const summaries = await Promise.all(Array.from({ length: upTo + 1 }, (_, i) => getSummary(meta.id, i)));
      const { suggestQuestions } = await import('../lib/practiceAi');
      const raw = await suggestQuestions(
        aiKeys(settings),
        { title: meta.title, author: meta.author },
        {
          chapters: titles,
          summaries: summaries.map((s, i) => (s ? `${titles[i]}: ${s}` : '')),
          names,
          themes: common ? [] : themes,
          safe: !finished,
        },
        !!meta.confidential,
      );
      const list = tidyQuestions(raw);
      setState(list.length ? { list } : { error: 'No questions came back. Try again.' });
    } catch (e) {
      setState({ error: (e as Error).message });
    }
  };
  return (
    <div className="pr__suggest">
      <div className="row">
        <button type="button" className="btn btn--sm" onClick={run} disabled={state.busy || !tk}>
          {state.busy ? (work ?? 'Thinking of questions…') : state.list ? 'Suggest different questions' : 'Suggest questions'}
        </button>
        <span className="small muted">{finished ? 'From the whole book.' : 'Only from what you’ve read so far.'}</span>
      </div>
      {state.error && <p className="hint hint--error">{state.error}</p>}
      {state.list && (
        <ul className="pr__picks">
          {state.list.map((q) => (
            <li key={q}>
              <button type="button" className={`pr__pick ${q === question ? 'is-on' : ''}`} aria-pressed={q === question} onClick={() => onPick(q)}>
                {q}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function History({ record, onOpen }: { record: PracticeRecord; onOpen: (a: Attempt) => void }) {
  const list = record.attempts.filter((a) => a.text.trim() || a.finishedAt);
  if (!list.length) return null;
  return (
    <section className="pr__history" aria-labelledby="pr-history">
      <h3 id="pr-history">Your answers</h3>
      <ul className="pr__past">
        {list.map((a) => (
          <li key={a.id} className="pr__attempt">
            <div>
              <p className="pr__pq">{a.question || 'No question'}</p>
              <p className="small muted">
                {dateOf(a.startedAt)} · {timeTaken(a)} · {plural(countWords(a.text), 'word')}
                {a.feedback ? ` · ${BAND_WORDS[a.feedback.band].name}` : ''}
                {!a.finishedAt && ' · Not finished'}
              </p>
            </div>
            <button type="button" className="btn btn--sm" onClick={() => onOpen(a)}>
              {a.finishedAt ? 'Open' : 'Carry on writing'}
              <span className="sr-only">: {a.question.slice(0, 60)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---- Writing ---- */

function Writing({
  attempt,
  books,
  quotes,
  meta,
  plan,
  onSave,
  onFinish,
  onClose,
  panel,
}: {
  attempt: Attempt;
  books: BookMeta[];
  quotes: Quote[];
  meta: BookMeta;
  plan?: EssayPlan;
  onSave: (a: Attempt) => Promise<void>;
  onFinish: (a: Attempt) => Promise<void>;
  onClose: () => void;
  panel: (open: boolean, close: () => void) => void;
}) {
  const [text, setText] = useState(attempt.text);
  const [used, setUsed] = useState(attempt.used);
  const [side, setSide] = useState<'notebook' | 'plan' | null>(null);
  const [note, setNote] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const stored = useRef(!!attempt.text.trim());
  const latest = useRef({ ...attempt, text, used });
  latest.current = { ...attempt, text, used };

  useEffect(() => {
    panel(!!side, () => {
      setSide(null);
      area.current?.focus();
    });
  }, [side]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => panel(false, () => {}), []); // eslint-disable-line react-hooks/exhaustive-deps

  // The clock runs while this view is open.
  useEffect(() => {
    const base = attempt.used;
    const from = Date.now();
    let last = base;
    const t = window.setInterval(() => {
      const now = base + Math.floor((Date.now() - from) / 1000);
      if (now === last) return;
      const cue = timerCue(attempt.limit, last, now);
      last = now;
      setUsed(now);
      if (cue === 'five') announce('Five minutes left.');
      if (cue === 'up') {
        announce('Time’s up. Finish your sentence, then choose Finish.');
        setNote('Time’s up. Finish your sentence, then choose Finish.');
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Set once finished, so nothing saved afterwards undoes it.
  const done = useRef(false);
  const persist = () => {
    const a = latest.current;
    if (done.current || (!a.text.trim() && !stored.current)) return;
    stored.current = true;
    void onSave({ ...a, updatedAt: Date.now() });
  };
  // Saved a moment after each change, and every half minute for the time.
  useEffect(() => {
    if (text === attempt.text) return;
    const t = window.setTimeout(() => persist(), 600);
    return () => window.clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = window.setInterval(() => stored.current && persist(), 30000);
    return () => window.clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // And straight away on close.
  useEffect(() => () => persist(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const insert = (s: string) => {
    const ta = area.current;
    const at = ta ? ta.selectionStart : text.length;
    const to = ta ? ta.selectionEnd : text.length;
    const before = text.slice(0, at);
    const after = text.slice(to);
    const pre = before && !/\s$/.test(before) ? ' ' : '';
    const post = after && !/^[\s.,;:!?)]/.test(after) ? ' ' : '';
    setText(before + pre + s + post + after);
    const pos = (before + pre + s).length;
    requestAnimationFrame(() => {
      ta?.focus();
      ta?.setSelectionRange(pos, pos);
    });
    setNote('Quote added to your answer.');
  };

  const left = secondsLeft(attempt.limit, used);
  const words = countWords(text);
  return (
    <div className={`pr__write ${side ? 'has-side' : ''}`}>
      <p className="pr__q">{attempt.question}</p>
      <div className="row pr__bar">
        <span className={`pr__clock ${left !== null && left <= 0 ? 'is-up' : ''}`} role="timer" aria-live="off">
          {clockLabel(left, used)}
        </span>
        <span className="pr__words" aria-live="off">
          {plural(words, 'word')}
        </span>
        <span className="pr__tools">
          <button
            type="button"
            className={`btn btn--sm ${side === 'notebook' ? 'is-on' : 'btn--ghost'}`}
            aria-expanded={side === 'notebook'}
            aria-controls="pr-side"
            onClick={() => setSide((s) => (s === 'notebook' ? null : 'notebook'))}
          >
            {side === 'notebook' ? 'Close my notebook' : 'Open my notebook'}
          </button>
          {plan && (
            <button
              type="button"
              className={`btn btn--sm ${side === 'plan' ? 'is-on' : 'btn--ghost'}`}
              aria-expanded={side === 'plan'}
              aria-controls="pr-side"
              onClick={() => setSide((s) => (s === 'plan' ? null : 'plan'))}
            >
              {side === 'plan' ? 'Hide my plan' : 'Show my plan'}
            </button>
          )}
        </span>
      </div>
      {side && (
        <aside id="pr-side" className="pr__side" aria-label={side === 'notebook' ? 'Your notebook' : 'Your plan'}>
          {side === 'notebook' ? (
            <Notebook books={books} quotes={quotes} bookId={meta.id} onInsert={(q) => insert(quoted(q))} />
          ) : (
            plan && <PlanSide plan={plan} quotes={quotes} onInsert={(q) => insert(quoted(q))} />
          )}
        </aside>
      )}
      <label className="pr__answer">
        <span className="sr-only">Your answer</span>
        <textarea
          ref={area}
          className="field pr__area"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Start with your argument in a sentence, then write."
          autoFocus
          spellCheck
        />
      </label>
      <p className="pr__note small" role="status">
        {note}
      </p>
      <div className="row pr__actions">
        <button
          type="button"
          className="btn btn--primary"
          disabled={!text.trim()}
          onClick={() => {
            done.current = true;
            void onFinish({ ...latest.current, updatedAt: Date.now() });
          }}
        >
          Finish
        </button>
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          Save and close
        </button>
        <span className="small muted">Saved as you type. You can carry on later.</span>
      </div>
    </div>
  );
}

function Notebook({ books, quotes, bookId, onInsert }: { books: BookMeta[]; quotes: Quote[]; bookId: string; onInsert: (q: Quote) => void }) {
  const has = quotes.some((q) => q.bookId === bookId);
  const [book, setBook] = useState(has ? bookId : '');
  const [find, setFind] = useState('');
  const shown = filterQuotes(quotes, { book, find });
  const fromBooks = [...new Map(quotes.map((q) => [q.bookId, books.find((b) => b.id === q.bookId)?.title ?? q.bookTitle])).entries()];
  const findRef = useRef<HTMLInputElement>(null);
  useEffect(() => findRef.current?.focus(), []);
  if (!quotes.length) return <p className="small muted">No saved quotes yet. Save quotes while you read (press Q) and they’ll be here.</p>;
  return (
    <div className="pr__nb">
      <h3 className="pr__side-h">Your notebook</h3>
      <input
        ref={findRef}
        className="field"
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
      {shown.length ? (
        <ul className="pr__quotes">
          {shown.map((q) => (
            <li key={q.id} className="pr__quote">
              <p className="pr__qtext">{q.text}</p>
              <p className="small muted">{quoteWhere(q)}</p>
              <button type="button" className="btn btn--sm" onClick={() => onInsert(q)}>
                Insert at cursor<span className="sr-only">: {q.text.slice(0, 60)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small muted">No saved quotes match.</p>
      )}
    </div>
  );
}

function PlanSide({ plan, quotes, onInsert }: { plan: EssayPlan; quotes: Quote[]; onInsert: (q: Quote) => void }) {
  const byId = new Map(quotes.map((q) => [q.id, q]));
  return (
    <div className="pr__plan">
      <h3 className="pr__side-h">Your plan</h3>
      {plan.argument.trim() && (
        <p>
          <span className="pr__label">Argument: </span>
          {plan.argument}
        </p>
      )}
      <ol className="pr__plan-paras">
        {plan.paras.map((x) => (
          <li key={x.id}>
            <p>{x.point.trim() || <span className="muted">No point written</span>}</p>
            {x.quoteIds.map((id) => {
              const q = byId.get(id);
              if (!q) return null;
              return (
                <div key={id} className="pr__quote">
                  <p className="pr__qtext">{q.text}</p>
                  <button type="button" className="btn btn--sm" onClick={() => onInsert(q)}>
                    Insert at cursor<span className="sr-only">: {q.text.slice(0, 60)}</span>
                  </button>
                </div>
              );
            })}
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ---- After finishing ---- */

function Review({
  attempt: a,
  meta,
  tk,
  settings,
  onSave,
  onBack,
  onClose,
  onDelete,
  bookRef,
}: {
  attempt: Attempt;
  meta: BookMeta;
  tk: Tokenized | null;
  settings: Settings;
  onSave: (a: Attempt) => Promise<void>;
  onBack: () => void;
  onClose: () => void;
  onDelete: () => void;
  bookRef: { title: string; author?: string };
}) {
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState('');
  const work = useAiWork(settings.aiProvider);
  const f = a.feedback;

  const feedback = async () => {
    setState({ busy: true });
    try {
      const { essayFeedback } = await import('../lib/practiceAi');
      const raw = await essayFeedback(aiKeys(settings), bookRef, a.question, a.text, !!meta.confidential);
      const fb = parseFeedback(raw, a.text, (q) => !!tk && matchQuote(tk, q) !== null);
      await onSave({ ...a, feedback: fb, updatedAt: Date.now() });
      setState({});
      announce('Feedback is ready.');
    } catch (e) {
      setState({ error: (e as Error).message });
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(attemptText(a, bookRef));
      setNote('Copied as text.');
    } catch {
      setNote('Couldn’t copy. Your browser didn’t allow it.');
    }
  };

  return (
    <>
      <p className="pr__q">{a.question}</p>
      <p className="small muted">
        {dateOf(a.startedAt)} · {timeTaken(a)} · {plural(countWords(a.text), 'word')}
      </p>
      <details className="pr__essay">
        <summary>Read your answer</summary>
        <div className="pr__essay-text">
          {a.text
            .split(/\n\s*\n/)
            .filter((p) => p.trim())
            .map((p, i) => (
              <p key={i}>{p}</p>
            ))}
        </div>
      </details>

      <section className="pr__check" aria-labelledby="pr-check">
        <h3 id="pr-check">Your quotations</h3>
        {a.quoted === undefined ? (
          <p className="small muted">Not checked.</p>
        ) : a.quoted === 0 ? (
          <p className="small muted">No quotations of three words or more found. Put quotations in quotation marks so they can be checked.</p>
        ) : !a.issues?.length ? (
          <p>All {plural(a.quoted, 'quotation')} match the book word for word.</p>
        ) : (
          <>
            <p>
              {a.issues.length} of {plural(a.quoted, 'quotation')} {a.issues.length === 1 ? 'doesn’t' : 'don’t'} match the book:
            </p>
            <ul className="pr__issues">
              {a.issues.map((x, i) => (
                <li key={i}>
                  <q>{x.text}</q>{' '}
                  {x.status === 'close' ? (
                    <span>
                      The book has <q>{x.wording}</q>
                    </span>
                  ) : (
                    <span className="muted">isn’t in the book.</span>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="pr__feedback" aria-labelledby="pr-fb">
        <h3 id="pr-fb">Feedback</h3>
        {f && (
          <div className="pr__fb">
            <p className="pr__band">
              <span className="pr__band-name">{BAND_WORDS[f.band].name}</span> {BAND_WORDS[f.band].says}
            </p>
            {f.why && <p>{f.why}</p>}
            <dl className="pr__aos">
              {AOS.filter((ao) => f.aos[ao]).map((ao) => (
                <div key={ao}>
                  <dt>
                    {ao} <span className="muted">{AO_WORDS[ao].toLowerCase()}</span>
                  </dt>
                  <dd>{f.aos[ao]}</dd>
                </div>
              ))}
            </dl>
            {f.strengths.length > 0 && (
              <>
                <h4>Strengths</h4>
                <ul>
                  {f.strengths.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </>
            )}
            {f.nextSteps.length > 0 && (
              <>
                <h4>Next steps</h4>
                <ul>
                  {f.nextSteps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </>
            )}
            {f.dropped > 0 && (
              <p className="small muted">
                {f.dropped === 1
                  ? 'One quotation in the feedback wasn’t in your answer or the book, so it was left out.'
                  : `${f.dropped} quotations in the feedback weren’t in your answer or the book, so they were left out.`}
              </p>
            )}
            <p className="hint">AI feedback is a second opinion, not a mark.</p>
          </div>
        )}
        {hasAi(settings) ? (
          <div className="row">
            <button type="button" className="btn btn--sm" onClick={feedback} disabled={state.busy}>
              {state.busy ? (work ?? 'Reading your answer…') : f ? 'Get feedback again' : 'Get feedback'}
            </button>
          </div>
        ) : (
          <p className="small muted">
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
            to get feedback on your answer.
          </p>
        )}
        {state.error && <p className="hint hint--error">{state.error}</p>}
      </section>

      <div className="row pr__export">
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => download(new Blob([attemptMarkdown(a, bookRef)], { type: 'text/markdown' }), attemptFileName(a, bookRef, 'md'))}
        >
          Download Markdown
        </button>
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => download(new Blob([attemptText(a, bookRef)], { type: 'text/plain' }), attemptFileName(a, bookRef, 'txt'))}
        >
          Download text
        </button>
        <button type="button" className="btn btn--sm" onClick={copy}>
          Copy as text
        </button>
      </div>
      <div className="row pr__end">
        <button type="button" className="btn" onClick={onBack}>
          Practise another question
        </button>
        {confirm ? (
          <span>
            Delete this answer?{' '}
            <button type="button" className="link link--danger" onClick={onDelete}>
              Delete
            </button>{' '}
            <button type="button" className="link" onClick={() => setConfirm(false)}>
              Keep it
            </button>
          </span>
        ) : (
          <button type="button" className="link" onClick={() => setConfirm(true)}>
            Delete this answer
          </button>
        )}
      </div>
      <p className="small" role="status">
        {note}
      </p>
    </>
  );
}
