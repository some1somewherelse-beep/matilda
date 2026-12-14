import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { BookMeta, Progress, Settings, StoredBook } from '../lib/types';
import { getExams, loadBook, saveExams, today } from '../lib/storage';
import { estimateMs, tokenize } from '../lib/rsvp';
import { paceFor } from '../lib/pace';
import { LABEL_BEAT_MS, detectSpeakers } from '../lib/drama';
import { playChoice } from '../hooks/usePlay';
import { hoursMinutes, longDay, readingState } from '../lib/plan';
import { WEEKDAYS, WEEKDAY_NAMES, buildIcs, icsFileName, type Weekday } from '../lib/ics';
import { download } from '../lib/export';
import { openPractice } from './PracticeTools';
import {
  FREE_DAYS,
  NO_EXAMS,
  REVISION,
  addDays,
  addExam,
  buildTimetable,
  cleanExam,
  countdown,
  dropMissingBooks,
  examEvents,
  examStatus,
  isDate,
  linkAddedBooks,
  minutesOn,
  putExam,
  removeExam,
  sortExams,
  taskDone,
  taskLabel,
  tickTask,
  type BookWork,
  type Exam,
  type ExamBook,
  type ExamInput,
  type ExamList,
  type ExamTask,
} from '../lib/exams';
import { useWantToRead } from './WantToRead';
import { RevisionPack } from './RevisionPack';

const EVENT = 'matilda:exam-open';
/** "Plan for an exam": open the form from anywhere in the library. */
export const openExamPlanner = () => window.dispatchEvent(new Event(EVENT));

const TIME_KEY = 'matilda:remind-time';
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Put focus on the first of `targets` there is once the page has redrawn (tried a few times, since a timetable is
 * saved before its card appears), so the keyboard isn't sent back to the top of the page.
 */
function focusSoon(...targets: (string | (() => HTMLElement | null | undefined))[]) {
  let tries = 0;
  const go = () => {
    for (const t of targets) {
      const el = typeof t === 'string' ? document.querySelector<HTMLElement>(t) : t();
      if (el) return el.focus();
    }
    if (++tries < 10) window.setTimeout(go, 50);
  };
  window.setTimeout(go, 30);
}
const headOf = (id: string) => `[data-exam-head="${id}"]`;
/** The library's "Plan for an exam" link, for when there's no exam card left to go to. */
const planLink = () => [...document.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent?.trim() === 'Plan for an exam');

/** The exams, reloaded when they change anywhere (a sync, a restored backup). */
function useExams() {
  const [list, setList] = useState<ExamList>(NO_EXAMS);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    const load = () =>
      void getExams().then((l) => {
        if (!live) return;
        setList(l);
        setLoaded(true);
      });
    load();
    window.addEventListener('matilda:exams', load);
    return () => {
      live = false;
      window.removeEventListener('matilda:exams', load);
    };
  }, []);
  const save = useCallback(async (next: ExamList) => {
    setList(next);
    await saveExams(next);
  }, []);
  return { list, loaded, save };
}

/** What's left of each library book in the exam, timed like the reader times it (its own speed, pauses and pace). */
async function bookWork(exam: Pick<Exam, 'books'>, progress: Record<string, Progress>, settings: Settings): Promise<BookWork[]> {
  const out: BookWork[] = [];
  for (const b of exam.books) {
    if (!b.bookId) continue;
    const book: StoredBook | null = await loadBook(b.bookId);
    if (!book) continue;
    const tk = tokenize(book.chapters);
    const end = tk.tokens.length;
    const p = progress[b.bookId];
    const wpm = (settings.bookSpeed && p?.wpm) || settings.wpm;
    const from = readingState(p, book.wordCount) === 'finished' ? end : Math.min(end, p?.index ?? 0);
    // A play's speaker labels pass as one short beat, as in the reader.
    const choice = playChoice(b.bookId);
    const auto = choice === false || from >= end ? null : detectSpeakers(tk);
    const labels = (choice === true ? (auto ?? detectSpeakers(tk, { force: true })) : auto)?.label;
    const pace = { ...paceFor(tk, { ...settings, wpm }), ...(labels ? { labels, labelUnits: (LABEL_BEAT_MS * wpm) / 60000 } : {}) };
    const ms = from < end ? estimateMs(tk.tokens, from, end, { wpm, pauseStrength: settings.pauseStrength }, pace) : 0;
    out.push({ bookId: b.bookId, title: book.title, from, to: end, minutes: ms / 60000 });
  }
  return out;
}

async function makeTimetable(exam: Exam, books: BookMeta[], progress: Record<string, Progress>, settings: Settings): Promise<Exam> {
  const kept = dropMissingBooks(exam, new Set(books.map((b) => b.id)));
  const work = await bookWork(kept, progress, settings);
  return { ...kept, done: [], timetable: buildTimetable(kept, work, today()) };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Exams with their countdown, today's task and the whole timetable, above the Today card. */
export function Exams({
  books,
  progress,
  settings,
  onOpen,
  onStudy,
}: {
  books: BookMeta[];
  progress: Record<string, Progress>;
  settings: Settings;
  onOpen: (id: string) => void;
  onStudy?: (id: string) => void;
}) {
  const { list, loaded, save } = useExams();
  const [form, setForm] = useState<null | 'new' | string>(null);
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState('');
  const top = useRef<HTMLElement>(null);
  const day = today();

  useEffect(() => {
    const on = () => {
      setForm('new');
      window.setTimeout(() => top.current?.scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' }), 30);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);

  // A set text chosen from the want-to-read list has been added since: link it to the library copy.
  useEffect(() => {
    if (!loaded) return;
    const linked = list.exams.map((e) => linkAddedBooks(e, books));
    if (linked.some((e, i) => e !== list.exams[i])) void save({ ...list, exams: linked });
  }, [loaded, list, books, save]);

  const plan = async (exam: Exam, verb: string) => {
    setBusy(exam.id);
    setSaid('');
    try {
      const made = await makeTimetable(exam, books, progress, settings);
      const latest = await getExams();
      await save(putExam(latest, made));
      setSaid(`${verb} the timetable for ${exam.name}.`);
      focusSoon(headOf(exam.id));
    } catch (e) {
      setSaid(`The timetable couldn’t be made: ${(e as Error).message}`);
    } finally {
      setBusy('');
    }
  };

  const exams = sortExams(list.exams, day);
  if (!exams.length && form === null) return null;
  const editing = form && form !== 'new' ? list.exams.find((e) => e.id === form) : undefined;

  return (
    <section ref={top} className="exams" aria-label="Exams">
      {exams.map((e) =>
        form === e.id ? null : (
          <ExamCard
            key={e.id}
            exam={e}
            books={books}
            progress={progress}
            busy={busy === e.id}
            onOpen={onOpen}
            onStudy={onStudy}
            onReplan={() => void plan(e, 'Replanned')}
            onEdit={() => setForm(e.id)}
            onTick={(t, on) => void save(putExam(list, tickTask(e, t.id, on)))}
            onRemove={() => {
              void save(removeExam(list, e.id));
              setSaid(`Removed ${e.name}.`);
              const i = exams.indexOf(e);
              const next = exams[i + 1] ?? exams[i - 1];
              focusSoon(...(next ? [headOf(next.id)] : []), planLink);
            }}
          />
        ),
      )}
      {form !== null && (
        <ExamForm
          initial={editing}
          books={books}
          busy={!!busy}
          onCancel={() => {
            setForm(null);
            focusSoon(...(editing ? [headOf(editing.id)] : []), planLink);
          }}
          onSave={async (input) => {
            if (editing) {
              const next: Exam = { ...editing, ...cleanExam(input) };
              await plan(next, 'Saved and replanned');
            } else {
              const { exam } = addExam(list, input);
              await plan(exam, 'Made');
            }
            setForm(null);
          }}
        />
      )}
      <p className="sr-only" role="status">
        {said}
      </p>
    </section>
  );
}

function ExamCard({
  exam,
  books,
  progress,
  busy,
  onOpen,
  onStudy,
  onReplan,
  onEdit,
  onTick,
  onRemove,
}: {
  exam: Exam;
  books: BookMeta[];
  progress: Record<string, Progress>;
  busy: boolean;
  onOpen: (id: string) => void;
  onStudy?: (id: string) => void;
  onReplan: () => void;
  onEdit: () => void;
  onTick: (t: ExamTask, on: boolean) => void;
  onRemove: () => void;
}) {
  const day = today();
  const s = examStatus(exam, progress, day);
  const [all, setAll] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const id = useId();
  const tt = exam.timetable;
  const inLibrary = new Set(books.map((b) => b.id));
  const added = exam.books.filter((b) => b.bookId && tt && !tt.books.includes(b.bookId)).map((b) => b.title);
  const waiting = exam.books.filter((b) => !b.bookId).map((b) => b.title);
  const todayMin = minutesOn(exam, progress, day);
  // In the last days before the exam there's nothing left to plan: no advice to add days, no replanning.
  const noTime = !s.past && s.daysLeft <= FREE_DAYS;
  const confirmBtn = useRef<HTMLButtonElement>(null);
  const removeBtn = useRef<HTMLButtonElement>(null);
  const sessions = REVISION.length * (tt?.books.length ?? 0);

  return (
    <article className={`exam ${s.past ? 'is-past' : ''}`} aria-labelledby={`${id}-h`}>
      <h2 className="exam__head" id={`${id}-h`} tabIndex={-1} data-exam-head={exam.id}>
        {countdown(exam.name, s.daysLeft)}
      </h2>
      <p className="exam__date muted">
        {s.past ? `It was on ${longDay(exam.date)}.` : `Exam on ${longDay(exam.date)}`}
        {!s.past && tt && tt.days.length > 0 && ` · ${Math.round(s.done * 100)}% of the timetable done`}
      </p>
      {!s.past && tt && (
        <div className="progressbar progressbar--thin exam__bar" aria-hidden="true">
          <span style={{ width: `${Math.round(s.done * 100)}%` }} />
        </div>
      )}

      {!s.past && !noTime && s.behind && (
        <div className="exam__note exam__note--behind">
          <p>
            You’re behind by{' '}
            {[s.behindMinutes >= 5 && `about ${hoursMinutes(s.behindMinutes * 60)} of reading`, s.missed > 0 && plural(s.missed, 'revision session')]
              .filter(Boolean)
              .join(' and ')}
            . Replanning spreads what’s left over the days before the exam.
          </p>
          <button className="btn btn--sm" disabled={busy} onClick={onReplan}>
            {busy ? 'Replanning…' : 'Replan from today'}
          </button>
        </div>
      )}
      {!s.past && !noTime && !s.behind && added.length > 0 && (
        <div className="exam__note">
          <p>
            {listTitles(added)} {added.length === 1 ? 'isn’t' : 'aren’t'} in the timetable yet.
          </p>
          <button className="btn btn--sm" disabled={busy} onClick={onReplan}>
            {busy ? 'Replanning…' : `Replan to include ${added.length === 1 ? 'it' : 'them'}`}
          </button>
        </div>
      )}
      {!s.past && waiting.length > 0 && (
        <p className="exam__note small muted">
          Not added yet: {listTitles(waiting)}. Add {waiting.length === 1 ? 'it' : 'them'} to your library, then replan to fit the reading in.
        </p>
      )}
      {!s.past && !noTime && tt && tt.short > 0 && (
        <p className="exam__note small">
          The reading needs about {hoursMinutes(tt.short * 60)} more than your reading days allow before the last {FREE_DAYS} days. Add reading days or more
          minutes a day.{' '}
          <button className="link" onClick={onEdit}>
            Change the plan
          </button>
        </p>
      )}
      {!s.past && !noTime && tt && !tt.short && !!tt.revisionCut && (
        <p className="exam__note small">
          Only {sessions - tt.revisionCut} of the {sessions} revision sessions fit before the last {FREE_DAYS} days, so not every book gets a chapter journal,
          revision pack and quotes session. Add reading days or more minutes a day.{' '}
          <button className="link" onClick={onEdit}>
            Change the plan
          </button>
        </p>
      )}

      {!s.past && s.next && (
        <div className="exam__today">
          <h3 className="exam__sub">{s.next.date === day ? 'Today' : `Next: ${longDay(s.next.date)}`}</h3>
          <ul className="exam__tasks">
            {s.next.tasks.map((t) => (
              <Task
                key={t.id}
                task={t}
                exam={exam}
                progress={progress}
                missing={!inLibrary.has(t.bookId)}
                onOpen={onOpen}
                onStudy={onStudy}
                onTick={(on) => onTick(t, on)}
              />
            ))}
          </ul>
          {s.next.date === day && todayMin > 0 && <p className="small muted exam__read">Read today for this exam: {hoursMinutes(todayMin * 60)}.</p>}
        </div>
      )}
      {!s.past && !s.next && tt && (
        <p className="exam__note small">
          {!noTime
            ? 'Nothing left in the timetable. Replan to add more revision sessions.'
            : tt.days.length
              ? 'These last days are yours: go over your revision packs and the quotes you’ve learnt. Good luck.'
              : `There are no reading days left before the exam, since the last ${FREE_DAYS} days are kept free. Go over what you’ve read, your revision packs and the quotes you’ve learnt. Good luck.`}
        </p>
      )}

      {tt && tt.days.length > 0 && !s.past && (
        <button className="link exam__toggle" aria-expanded={all} aria-controls={`${id}-all`} onClick={() => setAll((a) => !a)}>
          {all ? 'Hide the timetable' : `Show the whole timetable (${plural(tt.days.length, 'day')})`}
        </button>
      )}
      {all && tt && !s.past && <Timetable id={`${id}-all`} exam={exam} progress={progress} />}
      <ExamPractice exam={exam} books={books} />

      <div className="exam__actions">
        {!s.past && (
          <button className="link" onClick={onEdit}>
            Edit
          </button>
        )}
        {!s.past && !noTime && !s.behind && !added.length && tt && (
          <button className="link" disabled={busy} onClick={onReplan}>
            {busy ? 'Replanning…' : 'Replan from today'}
          </button>
        )}
        {!s.past && tt && tt.days.some((d) => d.date >= day) && <ExamCalendar exam={exam} />}
        {confirm ? (
          <span className="exam__confirm">
            Remove {exam.name} and its timetable?{' '}
            <button className="link link--danger" ref={confirmBtn} onClick={onRemove}>
              Remove
            </button>{' '}
            <button
              className="link"
              onClick={() => {
                setConfirm(false);
                window.setTimeout(() => removeBtn.current?.focus(), 30);
              }}
            >
              Keep
            </button>
          </span>
        ) : (
          <button
            className="link"
            ref={removeBtn}
            onClick={() => {
              setConfirm(true);
              window.setTimeout(() => confirmBtn.current?.focus(), 30);
            }}
            aria-label={`Remove ${exam.name}`}
          >
            Remove
          </button>
        )}
      </div>
    </article>
  );
}

/** Practise an exam question on any of the exam's books that are in the library. */
function ExamPractice({ exam, books }: { exam: Exam; books: BookMeta[] }) {
  const mine = exam.books.map((b) => b.bookId && books.find((m) => m.id === b.bookId)).filter((m): m is BookMeta => !!m);
  if (!mine.length) return null;
  return (
    <p className="exam__practice small">
      Practise an exam question:{' '}
      {mine.map((m, i) => (
        <span key={m.id}>
          {i > 0 && ' · '}
          <button className="link" onClick={() => openPractice(m.id)}>
            {m.title}
          </button>
        </span>
      ))}
    </p>
  );
}

const listTitles = (t: string[]) => (t.length > 1 ? `${t.slice(0, -1).join(', ')} and ${t.at(-1)}` : t[0]);

function Task({
  task,
  exam,
  progress,
  missing,
  onOpen,
  onStudy,
  onTick,
}: {
  task: ExamTask;
  exam: Exam;
  progress: Record<string, Progress>;
  missing: boolean;
  onOpen: (id: string) => void;
  onStudy?: (id: string) => void;
  onTick: (on: boolean) => void;
}) {
  const done = taskDone(task, exam, progress);
  const [pack, setPack] = useState<StoredBook | null>(null);
  const [loading, setLoading] = useState(false);
  const read = task.kind === 'read';
  const at = progress[task.bookId]?.index ?? 0;
  const pct = read && task.to! > task.from! ? Math.max(0, Math.min(1, (at - task.from!) / (task.to! - task.from!))) : done ? 1 : 0;
  const hint: Record<ExamTask['kind'], string> = {
    read: done ? 'Done for today.' : pct > 0 ? `${Math.round(pct * 100)}% of today’s part read.` : 'Starts where you left off.',
    journal: 'Open the chapters list (C) and write a line or two under each chapter you’ve read.',
    pack: 'Download the revision pack and go through your summaries, notes and quotes.',
    quotes: onStudy
      ? 'Learn two or three of your saved quotes by heart on the study page.'
      : 'Go over your saved quotes in the notebook below, and learn two or three by heart.',
  };
  const start = async () => {
    if (task.kind === 'read' || task.kind === 'journal') return onOpen(task.bookId);
    if (task.kind === 'quotes') {
      if (onStudy) {
        try {
          localStorage.setItem('matilda:study-tool', 'learn');
        } catch {
          /* private browsing */
        }
        return onStudy(task.bookId);
      }
      // Show this book's quotes in the notebook, and take the keyboard there.
      window.dispatchEvent(new CustomEvent('matilda:notebook-book', { detail: task.bookId }));
      const nb = document.querySelector<HTMLElement>('.notebook');
      nb?.scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' });
      const to = nb?.querySelector<HTMLElement>('.notebook__find') ?? nb?.querySelector<HTMLElement>('h2');
      if (to && !to.matches('input')) to.tabIndex = -1;
      to?.focus({ preventScroll: true });
      return;
    }
    setLoading(true);
    setPack(await loadBook(task.bookId));
    setLoading(false);
  };
  return (
    <li className={`exam__task ${done ? 'is-done' : ''}`}>
      <div className="exam__what">
        <span className="exam__label">{taskLabel(task)}</span>
        <span className="exam__hint small muted">{hint[task.kind]}</span>
        {read && (
          <div className="progressbar progressbar--thin" aria-hidden="true">
            <span style={{ width: `${pct * 100}%` }} />
          </div>
        )}
        {pack && <RevisionPack book={pack} className="exam__pack" />}
      </div>
      <div className="exam__buttons">
        <button
          className={`btn btn--sm ${done ? 'btn--ghost' : 'btn--primary'}`}
          disabled={missing || loading}
          onClick={() => void start()}
          aria-label={`Start: ${taskLabel(task)}`}
        >
          Start
        </button>
        {!read && (
          <button className={`btn btn--sm btn--ghost ${done ? 'is-on' : ''}`} aria-pressed={done} onClick={() => onTick(!done)}>
            {done ? 'Done' : 'Mark done'}
          </button>
        )}
      </div>
    </li>
  );
}

/** Every day of the timetable, with what was read on the days gone by. */
function Timetable({ id, exam, progress }: { id: string; exam: Exam; progress: Record<string, Progress> }) {
  const day = today();
  return (
    <ol className="exam__days" id={id}>
      {exam.timetable!.days.map((d) => {
        const done = d.tasks.every((t) => taskDone(t, exam, progress));
        const planned = d.tasks.reduce((n, t) => n + t.minutes, 0);
        const read = d.date <= day ? minutesOn(exam, progress, d.date) : 0;
        const state = done ? 'Done' : d.date < day ? 'Missed' : d.date === day ? 'Today' : '';
        return (
          <li key={d.date} className={`exam__day ${done ? 'is-done' : ''} ${d.date < day && !done ? 'is-missed' : ''} ${d.date === day ? 'is-today' : ''}`}>
            <span className="exam__when">{longDay(d.date)}</span>
            <span className="exam__plan">
              {d.tasks.map((t) => (
                <span key={t.id} className={taskDone(t, exam, progress) ? 'is-done' : ''}>
                  {taskLabel(t)}
                </span>
              ))}
            </span>
            <span className="exam__state small">
              {state}
              {d.date <= day && (read > 0 || d.date < day) && (
                <span className="muted">
                  {' '}
                  · read {read ? hoursMinutes(read * 60) : 'nothing'} of {planned} min
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function ExamCalendar({ exam }: { exam: Exam }) {
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState(() => localStorage.getItem(TIME_KEY) || '19:00');
  const [done, setDone] = useState('');
  if (!open)
    return (
      <button className="link" onClick={() => setOpen(true)} aria-expanded={false}>
        Add to my calendar
      </button>
    );
  return (
    <form
      className="remind remind--open exam__cal"
      aria-label={`Add ${exam.name} to my calendar`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!time) return;
        const events = examEvents(exam, time, new URL(import.meta.env.BASE_URL, location.origin).href, today(), new Date());
        if (!events.length) return setDone(`${time} has passed today, and today is the last day of the timetable. Choose a later time.`);
        localStorage.setItem(TIME_KEY, time);
        const name = icsFileName(exam.name);
        download(new Blob([buildIcs(events)], { type: 'text/calendar;charset=utf-8' }), name);
        setDone(`Saved ${name}: ${plural(events.length, 'day')} of the timetable.`);
      }}
    >
      <div className="remind__row">
        <label className="remind__time">
          At
          <input className="field field--inline" type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
        </label>
        <button className="btn btn--primary btn--sm" type="submit">
          Download calendar file
        </button>
        <button className="btn btn--ghost btn--sm" type="button" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      <p role="status" className="remind__done">
        {done}
      </p>
    </form>
  );
}

function ExamForm({
  initial,
  books,
  busy,
  onSave,
  onCancel,
}: {
  initial?: Exam;
  books: BookMeta[];
  busy: boolean;
  onSave: (e: ExamInput) => Promise<void>;
  onCancel: () => void;
}) {
  const { list: wants } = useWantToRead();
  const [name, setName] = useState(initial?.name ?? '');
  const [date, setDate] = useState(initial?.date ?? '');
  const [chosen, setChosen] = useState<ExamBook[]>(initial?.books ?? []);
  const [days, setDays] = useState<Weekday[]>(initial?.days ?? WEEKDAYS);
  const [cap, setCap] = useState(String(initial?.cap ?? 45));
  const [error, setError] = useState('');
  const id = useId();
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const sortedBooks = useMemo(() => [...books].sort((a, b) => a.title.localeCompare(b.title)), [books]);
  const day = today();
  const has = (b: ExamBook) => chosen.some((x) => (b.bookId ? x.bookId === b.bookId : x.wantId === b.wantId));
  const toggle = (b: ExamBook) => setChosen((c) => (has(b) ? c.filter((x) => (b.bookId ? x.bookId !== b.bookId : x.wantId !== b.wantId)) : [...c, b]));

  return (
    <form
      className="exam exam--form"
      aria-labelledby={`${id}-h`}
      onSubmit={(e) => {
        e.preventDefault();
        const minutes = Number(cap);
        if (!name.trim()) return setError('Give the exam a name.');
        if (!isDate(date) || date <= day) return setError('Choose an exam date after today.');
        if (!Number.isInteger(minutes)) return setError('Give the minutes a day as a whole number.');
        if (!chosen.length) return setError('Choose at least one book the exam covers.');
        if (!days.length) return setError('Choose at least one day you read on.');
        if (!(minutes >= 5)) return setError('Allow at least 5 minutes a day.');
        setError('');
        void onSave({ name, date, books: chosen, days, cap: minutes });
      }}
    >
      <h2 className="exam__head" id={`${id}-h`}>
        {initial ? `Change ${initial.name}` : 'Plan for an exam'}
      </h2>
      <p className="small muted">
        Matilda makes a timetable up to {FREE_DAYS} days before the exam: first finishing each book at your usual speed, then revision sessions. The last{' '}
        {FREE_DAYS} days are left free.
      </p>
      <div className="exam__fields">
        <label>
          Exam
          <input
            ref={first}
            className="field"
            value={name}
            maxLength={120}
            placeholder="English Literature Paper 1"
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          Date
          <input className="field" type="date" min={addDays(day, 1)} value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>
      <fieldset className="exam__books">
        <legend>Books it covers</legend>
        {sortedBooks.map((b) => (
          <label key={b.id} className="exam__check">
            <input type="checkbox" checked={has({ bookId: b.id, title: b.title })} onChange={() => toggle({ bookId: b.id, title: b.title })} />
            <span>
              <cite>{b.title}</cite>
              {b.author && <span className="muted"> by {b.author}</span>}
            </span>
          </label>
        ))}
        {wants.items.map((w) => (
          <label key={w.id} className="exam__check">
            <input
              type="checkbox"
              checked={has({ wantId: w.id, title: w.title })}
              onChange={() => toggle({ wantId: w.id, title: w.title, ...(w.author ? { author: w.author } : {}) })}
            />
            <span>
              <cite>{w.title}</cite>
              <span className="muted"> · not added yet</span>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="exam__weekdays">
        <legend>Days you read on</legend>
        <div className="remind__days">
          {WEEKDAYS.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={days.includes(d)}
              className={days.includes(d) ? 'is-on' : ''}
              onClick={() => setDays((was) => (was.includes(d) ? was.filter((x) => x !== d) : WEEKDAYS.filter((x) => x === d || was.includes(x))))}
            >
              <span aria-hidden="true">{WEEKDAY_NAMES[d].slice(0, 3)}</span>
              <span className="sr-only">{WEEKDAY_NAMES[d]}</span>
            </button>
          ))}
        </div>
      </fieldset>
      <label className="exam__cap">
        At most{' '}
        <input
          className="field field--inline"
          type="number"
          inputMode="numeric"
          min={5}
          max={600}
          step={1}
          value={cap}
          onChange={(e) => setCap(e.target.value)}
        />{' '}
        minutes a day
      </label>
      {error && (
        <p className="exam__error" role="alert">
          {error}
        </p>
      )}
      <div className="exam__formbtns">
        <button className="btn btn--primary" type="submit" disabled={busy}>
          {busy ? 'Making your timetable…' : initial ? 'Save and replan' : 'Make my timetable'}
        </button>
        <button className="btn btn--ghost" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
