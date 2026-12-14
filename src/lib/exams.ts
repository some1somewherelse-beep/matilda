import { WEEKDAYS, timePassed, type IcsEvent, type Weekday } from './ics';
import { titleKey } from './wantToRead';

/**
 * Exam countdown and revision timetable: a day-by-day plan up to a few days before an exam,
 * first finishing what's left of each set text, then revision sessions.
 * Everything here is pure; the screen lives in components/Exams.tsx.
 */

/** A set text the exam covers: a book in the library, or one on the want-to-read list not added yet. */
export interface ExamBook {
  bookId?: string;
  wantId?: string;
  title: string;
  author?: string;
}

/** read: read from word `from` to word `to`. journal, pack, quotes: the three kinds of revision session. */
export type TaskKind = 'read' | 'journal' | 'pack' | 'quotes';

export interface ExamTask {
  id: string;
  kind: TaskKind;
  bookId: string;
  title: string;
  minutes: number;
  from?: number;
  to?: number;
}

export interface ExamDay {
  date: string;
  tasks: ExamTask[];
}

export interface Timetable {
  /** The day it was made (YYYY-MM-DD). */
  madeOn: string;
  days: ExamDay[];
  /** Reading that didn't fit before the free days, in minutes. */
  short: number;
  /** Revision sessions of the first round (one of each kind for each book) that didn't fit. */
  revisionCut?: number;
  /** Minutes a word takes for each book, at the speed the timetable was made with. */
  rates: Record<string, number>;
  /** The books it was made for. */
  books: string[];
}

export interface Exam {
  id: string;
  name: string;
  /** YYYY-MM-DD */
  date: string;
  books: ExamBook[];
  /** The days of the week the reader reads on. */
  days: Weekday[];
  /** At most this many minutes a day. */
  cap: number;
  /** Revision sessions ticked off, by task id. */
  done: string[];
  timetable?: Timetable;
  createdAt: number;
  updatedAt: number;
}

export interface ExamList {
  updatedAt: number;
  exams: Exam[];
}

export const NO_EXAMS: ExamList = { updatedAt: 0, exams: [] };

/** The last days before the exam are left free for the reader's own revision. */
export const FREE_DAYS = 2;
/** Spread reading out, but not thinner than this many minutes a day. */
export const MIN_DAILY = 20;
/** One revision session. */
export const SESSION = 30;
/** At most this many rounds of revision sessions for each book. */
export const PASSES = 3;
export const REVISION: TaskKind[] = ['journal', 'pack', 'quotes'];

/* ---- Dates ---- */

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toDate = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (s: string, n: number) => {
  const d = toDate(s);
  return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
};
/** Whole days from `a` to `b` (negative when b is earlier). */
export const daysBetween = (a: string, b: string) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);
export const weekdayOf = (s: string): Weekday => WEEKDAYS[(toDate(s).getDay() + 6) % 7];
export const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(toDate(s).getTime());

/** The days the timetable can use: from today to the day before the free days, on the reader's weekdays only. */
export function planDays(exam: Pick<Exam, 'date' | 'days'>, today: string): string[] {
  const last = addDays(exam.date, -FREE_DAYS - 1);
  const out: string[] = [];
  for (let d = today; d <= last && out.length < 400; d = addDays(d, 1)) if (exam.days.includes(weekdayOf(d))) out.push(d);
  return out;
}

/* ---- Making the timetable ---- */

/** What's left to read of one book: words `from` to `to`, taking `minutes` at the reader's speed. */
export interface BookWork {
  bookId: string;
  title: string;
  from: number;
  to: number;
  minutes: number;
}

/**
 * The timetable: reading first, spread evenly from today (never thinner than MIN_DAILY minutes a day,
 * never more than the cap), then revision sessions on the last days before the free days, as many rounds
 * as fit (up to PASSES). Books already read get revision sessions only. Reading that can't fit is
 * reported in `short` instead of breaking the cap.
 */
export function buildTimetable(exam: Pick<Exam, 'date' | 'days' | 'cap'>, work: BookWork[], today: string): Timetable {
  const cap = Math.max(5, Math.round(exam.cap) || 0);
  const dates = planDays(exam, today);
  const D = dates.length;
  const days: ExamDay[] = dates.map((date) => ({ date, tasks: [] }));
  const rates: Record<string, number> = {};
  for (const w of work) if (w.to > w.from && w.minutes > 0) rates[w.bookId] = w.minutes / (w.to - w.from);
  const reading = work.filter((w) => w.to > w.from && w.minutes > 0);
  const readMin = reading.reduce((n, w) => n + w.minutes, 0);
  const books = work;
  const session = Math.min(cap, SESSION);
  const perDay = Math.max(1, Math.floor(cap / session));
  const onePass = Math.ceil((REVISION.length * books.length) / perDay);
  const rd = Math.ceil(readMin / cap - 1e-9);
  let T = 0;
  if (readMin > 0) T = rd >= D ? D : Math.max(rd, Math.min(D - onePass, Math.ceil(readMin / Math.min(cap, MIN_DAILY) - 1e-9)));
  const short = Math.max(0, Math.round(readMin - T * cap));

  // Reading: walk the books in order, each day taking an even share.
  const pace = T ? Math.min(cap, readMin / T) : 0;
  let b = 0;
  let pos = reading[0]?.from ?? 0;
  let leftInBook = reading[0]?.minutes ?? 0;
  for (let d = 0; d < T && b < reading.length; d++) {
    let budget = d === T - 1 && !short ? Infinity : pace;
    let n = 0;
    while (budget > 0.01 && b < reading.length) {
      const w = reading[b];
      // A book that would spill over by a couple of minutes finishes today.
      const take = leftInBook <= budget + 2 ? leftInBook : budget;
      const words = take >= leftInBook ? w.to - pos : Math.min(w.to - pos, Math.round(take / rates[w.bookId]));
      if (words > 0)
        days[d].tasks.push({
          id: `${dates[d]}:r${n++}`,
          kind: 'read',
          bookId: w.bookId,
          title: w.title,
          minutes: Math.max(1, Math.round(take)),
          from: pos,
          to: pos + words,
        });
      pos += words;
      leftInBook -= take;
      budget -= take;
      if (leftInBook <= 0.01 || pos >= w.to) {
        b++;
        pos = reading[b]?.from ?? 0;
        leftInBook = reading[b]?.minutes ?? 0;
      }
    }
  }

  // Revision: rounds of journal, revision pack and quotes for each book, packed into the last days. Each round takes
  // the books in turn and mixes the kinds, so when time is short every book and every kind still gets a session.
  const free = D - T;
  const round = revisionRound(books);
  const fit = books.length ? Math.min(Math.max(0, free) * perDay, PASSES * round.length) : 0;
  const revisionCut = Math.max(0, round.length - fit);
  if (books.length && free > 0) {
    const sessions = Array.from({ length: fit }, (_, i) => round[i % round.length]);
    const need = Math.ceil(sessions.length / perDay);
    for (let i = 0; i < sessions.length; i++) {
      const d = D - need + Math.floor(i / perDay);
      const { kind, w } = sessions[i];
      days[d].tasks.push({ id: `${dates[d]}:${kind[0]}${i % perDay}`, kind, bookId: w.bookId, title: w.title, minutes: session });
    }
  }
  return {
    madeOn: today,
    days: days.filter((d) => d.tasks.length),
    short,
    ...(revisionCut ? { revisionCut } : {}),
    rates,
    books: work.map((w) => w.bookId),
  };
}

/**
 * One round of revision: each kind once for each book, taking the books in turn and giving each the kind
 * used least so far, so the first few sessions cover every book and every kind.
 */
export function revisionRound<W>(books: W[]): { kind: TaskKind; w: W }[] {
  const out: { kind: TaskKind; w: W }[] = [];
  const used = new Map<TaskKind, number>(REVISION.map((k) => [k, 0]));
  const left = books.map(() => [...REVISION]);
  for (let r = 0; r < REVISION.length; r++)
    books.forEach((w, b) => {
      const kind = left[b].reduce((best, k) => (used.get(k)! < used.get(best)! ? k : best));
      left[b] = left[b].filter((k) => k !== kind);
      used.set(kind, used.get(kind)! + 1);
      out.push({ kind, w });
    });
  return out;
}

/* ---- Following it ---- */

type Prog = { index: number; finishedAt?: number; daily?: Record<string, number>; dailyWords?: Record<string, number> };

/** A reading task is done once the reader's place is past its end; a revision session once ticked. */
export function taskDone(t: ExamTask, exam: Pick<Exam, 'done'>, progress: Record<string, Prog | undefined>): boolean {
  if (t.kind !== 'read') return exam.done.includes(t.id);
  const p = progress[t.bookId];
  return !!p && (!!p.finishedAt || p.index >= (t.to ?? 0) - 5);
}

/** Minutes read on a day across the exam's books (from the reading log). */
export function minutesOn(exam: Pick<Exam, 'books'>, progress: Record<string, Prog | undefined>, date: string): number {
  let s = 0;
  for (const b of exam.books) if (b.bookId) s += progress[b.bookId]?.daily?.[date] ?? 0;
  return Math.floor(s / 60);
}

/** Words read on a day across the exam's books. */
export function wordsOn(exam: Pick<Exam, 'books'>, progress: Record<string, Prog | undefined>, date: string): number {
  let w = 0;
  for (const b of exam.books) if (b.bookId) w += progress[b.bookId]?.dailyWords?.[date] ?? 0;
  return Math.round(w);
}

export interface ExamStatus {
  /** Days from today to the exam: 0 on the day. */
  daysLeft: number;
  past: boolean;
  /** The day whose tasks to show now: today, or the next day with tasks. */
  next?: ExamDay;
  /** Reading the timetable expected by the end of yesterday that hasn't been read, in minutes. */
  behindMinutes: number;
  /** Revision sessions on earlier days not ticked off. */
  missed: number;
  behind: boolean;
  /** Books in the exam with no timetable yet: added since, or chosen from the want-to-read list. */
  unplanned: string[];
  /** Share of the timetable done, 0 to 1. */
  done: number;
}

export function examStatus(exam: Exam, progress: Record<string, Prog | undefined>, today: string): ExamStatus {
  const daysLeft = daysBetween(today, exam.date);
  const tt = exam.timetable;
  const days = tt?.days ?? [];
  const behindWords: Record<string, number> = {};
  let missed = 0;
  let total = 0;
  let doneCount = 0;
  for (const d of days)
    for (const t of d.tasks) {
      total++;
      const ok = taskDone(t, exam, progress);
      if (ok) doneCount++;
      if (d.date >= today) continue;
      if (t.kind === 'read') {
        const p = progress[t.bookId];
        const at = p?.finishedAt ? Infinity : (p?.index ?? 0);
        behindWords[t.bookId] = Math.max(behindWords[t.bookId] ?? 0, (t.to ?? 0) - at);
      } else if (!ok) missed++;
    }
  const behindMinutes = Math.round(Object.entries(behindWords).reduce((n, [id, w]) => n + Math.max(0, w) * (tt?.rates[id] ?? 0), 0));
  const planned = new Set(tt?.books ?? []);
  const unplanned = exam.books.filter((b) => !b.bookId || (tt && !planned.has(b.bookId))).map((b) => b.title);
  return {
    daysLeft,
    past: daysLeft < 0,
    next: days.find((d) => d.date >= today),
    behindMinutes,
    missed,
    behind: daysLeft >= 0 && (behindMinutes >= 5 || missed > 0),
    unplanned,
    done: total ? doneCount / total : 0,
  };
}

/** "23 days to English Literature Paper 1" */
export function countdown(name: string, daysLeft: number): string {
  if (daysLeft < 0) return `${name} has passed`;
  if (daysLeft === 0) return `${name} is today`;
  if (daysLeft === 1) return `${name} is tomorrow`;
  return `${daysLeft} days to ${name}`;
}

/** "Read Emma, about 35 min", "Revision pack: Emma, 30 min" */
export function taskLabel(t: Pick<ExamTask, 'kind' | 'title' | 'minutes'>): string {
  const m = `${t.minutes} min`;
  switch (t.kind) {
    case 'read':
      return `Read ${t.title}, about ${m}`;
    case 'journal':
      return `Chapter journal: ${t.title}, ${m}`;
    case 'pack':
      return `Revision pack: ${t.title}, ${m}`;
    case 'quotes':
      return `Quotes to learn by heart: ${t.title}, ${m}`;
  }
}

/* ---- Editing the list ---- */

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export type ExamInput = Pick<Exam, 'name' | 'date' | 'books' | 'days' | 'cap'>;

export function cleanExam(e: ExamInput): ExamInput {
  const seen = new Set<string>();
  return {
    name: e.name.replace(/\s+/g, ' ').trim().slice(0, 120),
    date: e.date,
    books: e.books.filter((b) => {
      const k = b.bookId ?? `want:${b.wantId ?? titleKey(b.title)}`;
      if (seen.has(k) || !b.title.trim()) return false;
      seen.add(k);
      return true;
    }),
    days: WEEKDAYS.filter((d) => e.days.includes(d)),
    cap: Math.max(5, Math.min(600, Math.round(e.cap) || 45)),
  };
}

export function addExam(list: ExamList, e: ExamInput, now = Date.now()): { list: ExamList; exam: Exam } {
  const exam: Exam = { id: newId(), ...cleanExam(e), done: [], createdAt: now, updatedAt: now };
  return { list: { ...list, exams: [...list.exams, exam] }, exam };
}

export function putExam(list: ExamList, exam: Exam, now = Date.now()): ExamList {
  const next = { ...exam, updatedAt: now };
  return { ...list, exams: list.exams.some((x) => x.id === exam.id) ? list.exams.map((x) => (x.id === exam.id ? next : x)) : [...list.exams, next] };
}

export const removeExam = (list: ExamList, id: string): ExamList => ({ ...list, exams: list.exams.filter((x) => x.id !== id) });

/** Tick a revision session off, or untick it. */
export function tickTask(exam: Exam, taskId: string, on: boolean): Exam {
  const done = exam.done.filter((x) => x !== taskId);
  return { ...exam, done: on ? [...done, taskId] : done };
}

/** Soonest first; exams that have passed go last. */
export function sortExams(exams: Exam[], today: string): Exam[] {
  return [...exams].sort((a, b) => Number(a.date < today) - Number(b.date < today) || a.date.localeCompare(b.date));
}

/** A book chosen from the want-to-read list that has since been added: link it to the library copy. */
export function linkAddedBooks(exam: Exam, library: { id: string; title: string }[]): Exam {
  let changed = false;
  const books = exam.books.map((b) => {
    if (b.bookId) return b;
    const hit = library.find((m) => titleKey(m.title) === titleKey(b.title) && !exam.books.some((x) => x.bookId === m.id));
    if (!hit) return b;
    changed = true;
    return { bookId: hit.id, title: hit.title, ...(b.author ? { author: b.author } : {}) };
  });
  return changed ? { ...exam, books } : exam;
}

/** Forget books no longer in the library (their tasks stay until the next replan). */
export function dropMissingBooks(exam: Exam, ids: Set<string>): Exam {
  const books = exam.books.filter((b) => !b.bookId || ids.has(b.bookId));
  return books.length === exam.books.length ? exam : { ...exam, books };
}

/** Bring two copies together (restoring a backup): every exam from both, the newer copy of each. */
export function mergeExams(mine: ExamList, theirs: ExamList): ExamList {
  const out = [...mine.exams];
  for (const t of theirs.exams ?? []) {
    if (!t || typeof t.id !== 'string' || typeof t.date !== 'string') continue;
    const i = out.findIndex((x) => x.id === t.id);
    if (i < 0) out.push(t);
    else if ((t.updatedAt ?? 0) > (out[i].updatedAt ?? 0)) out[i] = t;
  }
  return { exams: out, updatedAt: Math.max(mine.updatedAt, theirs.updatedAt ?? 0) };
}

/** The shared copy for sync: books kept on this device only, and their tasks, left out. */
export function withoutBooks(list: ExamList, priv: Set<string>): ExamList {
  if (!priv.size) return list;
  return {
    ...list,
    exams: list.exams.map((e) => ({
      ...e,
      books: e.books.filter((b) => !b.bookId || !priv.has(b.bookId)),
      ...(e.timetable
        ? {
            timetable: {
              ...e.timetable,
              days: e.timetable.days.map((d) => ({ ...d, tasks: d.tasks.filter((t) => !priv.has(t.bookId)) })).filter((d) => d.tasks.length),
              rates: Object.fromEntries(Object.entries(e.timetable.rates).filter(([id]) => !priv.has(id))),
              books: e.timetable.books.filter((id) => !priv.has(id)),
            },
          }
        : {}),
    })),
  };
}

/** A copy from another device, with this device's own books (kept here only) and their tasks put back. */
export function keepPrivateBooks(theirs: ExamList, mine: ExamList, priv: Set<string>): ExamList {
  if (!priv.size) return theirs;
  return {
    ...theirs,
    exams: theirs.exams.map((t) => {
      const m = mine.exams.find((x) => x.id === t.id);
      const own = m?.books.filter((b) => b.bookId && priv.has(b.bookId)) ?? [];
      if (!m || !own.length) return t;
      const out: Exam = { ...t, books: [...t.books, ...own.filter((b) => !t.books.some((x) => x.bookId === b.bookId))] };
      if (t.timetable && m.timetable && t.timetable.madeOn === m.timetable.madeOn) {
        const byDate = new Map(t.timetable.days.map((d) => [d.date, [...d.tasks]]));
        for (const d of m.timetable.days) for (const task of d.tasks) if (priv.has(task.bookId)) byDate.set(d.date, [...(byDate.get(d.date) ?? []), task]);
        out.timetable = {
          ...t.timetable,
          days: [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, tasks]) => ({ date, tasks })),
          rates: { ...t.timetable.rates, ...Object.fromEntries(Object.entries(m.timetable.rates).filter(([id]) => priv.has(id))) },
          books: [...t.timetable.books, ...m.timetable.books.filter((id) => priv.has(id) && !t.timetable!.books.includes(id))],
        };
      }
      return out;
    }),
  };
}

/* ---- Calendar ---- */

const dayLabel = (tasks: ExamTask[], minutes: number) =>
  tasks.every((t) => t.kind === 'read')
    ? `read for ${minutes} min`
    : tasks.some((t) => t.kind === 'read')
      ? `${minutes} min of reading and revision`
      : `${minutes} min of revision`;

/**
 * One calendar event for each day of the timetable still to come, at `time` (HH:MM). Given the time now, today
 * only counts if that time is still to come (as with a book's reminders).
 */
export function examEvents(exam: Exam, time: string, url: string, today: string, now?: Date): IcsEvent[] {
  const skipToday = !!now && timePassed(time, now);
  return (exam.timetable?.days ?? [])
    .filter((d) => d.date > today || (d.date === today && !skipToday))
    .map((d) => {
      const minutes = d.tasks.reduce((n, t) => n + t.minutes, 0);
      return {
        uid: `exam-${exam.id}-${d.date}@matilda`,
        date: d.date,
        time,
        minutes,
        summary: `${exam.name}: ${d.tasks.length === 1 ? taskLabel(d.tasks[0]) : dayLabel(d.tasks, minutes)}`,
        description: [...d.tasks.map((t) => taskLabel(t)), url].join('\n'),
        url,
        alarm: 0,
      };
    });
}
