import type { BookMeta, Progress } from './types';
import { today } from './storage';

export interface Plan {
  daysLeft: number;
  /** Minutes a day needed, worked out from where you were at the start of today. */
  minutesPerDay: number;
  todayMinutes: number;
  overdue: boolean;
  finished: boolean;
}

const DAY = 86_400_000;
const parse = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).getTime();
};

export function readingPlan(meta: Pick<BookMeta, 'deadline' | 'wordCount'>, progress: Progress | undefined, wpm: number, now = new Date()): Plan | null {
  if (!meta.deadline) return null;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  // Today counts as a reading day, so a deadline of today leaves one day.
  const daysLeft = Math.max(1, Math.round((parse(meta.deadline) - start) / DAY) + 1);
  const overdue = parse(meta.deadline) < start;
  const todaySeconds = progress?.daily?.[today(now)] ?? 0;
  const wordsLeft = Math.max(0, meta.wordCount - (progress?.index ?? 0));
  const finished = wordsLeft < 20;
  // Real reading runs a little slower than the dial because of pauses.
  const secondsLeftNow = (wordsLeft / wpm) * 60 * 1.18;
  const minutesPerDay = finished ? 0 : Math.max(1, Math.ceil((secondsLeftNow + todaySeconds) / daysLeft / 60));
  return { daysLeft, minutesPerDay, todayMinutes: Math.floor(todaySeconds / 60), overdue, finished };
}

export const formatDeadline = (d: string) => new Date(parse(d)).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

export interface ReadingLog {
  days: { date: string; minutes: number }[];
  today: number;
  week: number;
  /** Days in a row with at least a minute of reading, counting today only once it has some. */
  streak: number;
  best: number;
  /** All words read in Matilda, and the average speed over all reading time. */
  words: number;
  avgWpm: number;
}

/** Minutes read per day across every book, for the last `span` days. */
export function readingLog(progress: Record<string, Progress | undefined>, span = 14, now = new Date()): ReadingLog {
  const secs: Record<string, number> = {};
  for (const p of Object.values(progress)) for (const [d, s] of Object.entries(p?.daily ?? {})) secs[d] = (secs[d] ?? 0) + s;
  const back = (n: number) => today(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
  const mins = (d: string) => Math.floor((secs[d] ?? 0) / 60);
  const days = Array.from({ length: span }, (_, i) => back(span - 1 - i)).map((date) => ({ date, minutes: mins(date) }));
  let streak = 0;
  for (let i = mins(back(0)) > 0 ? 0 : 1; mins(back(i)) > 0; i++) streak++;
  return {
    days,
    today: mins(back(0)),
    week: Array.from({ length: 7 }, (_, i) => mins(back(i))).reduce((a, b) => a + b, 0),
    streak,
    best: Math.max(0, ...days.map((d) => d.minutes)),
    words: Math.round(Object.values(progress).reduce((n, p) => n + (p?.wordsRead ?? 0), 0)),
    avgWpm: (() => {
      const w = Object.values(progress).reduce((n, p) => n + (p?.wordsRead ?? 0), 0);
      const sec = Object.values(progress).reduce((n, p) => n + (p?.secondsRead ?? 0), 0);
      return sec >= 60 ? Math.round(w / (sec / 60)) : 0;
    })(),
  };
}

/* ---- Finished books, date stamps and today's reading ---- */

export type ReadingState = 'unread' | 'reading' | 'finished';

/** Where a reader is with a book: not started, partway, or finished (once reached the last word). */
export function readingState(progress: Pick<Progress, 'index' | 'finishedAt'> | undefined, wordCount: number): ReadingState {
  if (!progress) return 'unread';
  if (progress.finishedAt || (wordCount > 0 && progress.index >= wordCount)) return 'finished';
  return progress.index > 0 ? 'reading' : 'unread';
}

const dayDate = (d: string) => new Date(parse(d));
/** "Tue 2 December" */
export const longDay = (d: string | number) =>
  (typeof d === 'number' ? new Date(d) : dayDate(d)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long' });
/** "2 DEC", the way a library date stamp prints it. */
export const stampDay = (d: string) => dayDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).replace('Sept', 'Sep').toUpperCase();

export interface ReadDays {
  /** Days with some reading, oldest first (YYYY-MM-DD). */
  days: string[];
  seconds: number;
  /** Average speed over all reading of the book, 0 when too little to tell. */
  wpm: number;
}

/** The days a book was read on, with its total time and average speed. A day needs half a minute of reading to count. */
export function readDays(progress: Pick<Progress, 'daily' | 'wordsRead' | 'secondsRead'> | undefined): ReadDays {
  const days = Object.entries(progress?.daily ?? {})
    .filter(([, s]) => s >= 30)
    .map(([d]) => d)
    .sort();
  const seconds = progress?.secondsRead ?? 0;
  return { days, seconds, wpm: seconds >= 60 ? Math.round((progress?.wordsRead ?? 0) / (seconds / 60)) : 0 };
}

/** "4 h 12 min", "35 min", "1 min" */
export function hoursMinutes(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${Math.max(1, m)} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** Public-domain works of familiar length, in words (rounded). */
export const LENGTHS: [string, number][] = [
  ['a sonnet', 110],
  ['the Gettysburg Address', 270],
  ['the Declaration of Independence', 1_340],
  ['“The Tell-Tale Heart”', 2_100],
  ['“The Yellow Wallpaper”', 6_000],
  ['The Importance of Being Earnest', 22_000],
  ['Dr Jekyll and Mr Hyde', 25_500],
  ['A Christmas Carol', 28_500],
  ['Hamlet', 30_000],
  ['Heart of Darkness', 38_000],
  ['The Great Gatsby', 47_000],
  ['Mrs Dalloway', 64_000],
  ['Frankenstein', 75_000],
  ['The Picture of Dorian Gray', 78_000],
  ['Wuthering Heights', 107_000],
  ['Pride and Prejudice', 122_000],
  ['Emma', 160_000],
  ['Jane Eyre', 183_000],
  ['Bleak House', 360_000],
  ['War and Peace', 587_000],
];

/** "About as long as Pride and Prejudice", "About twice as long as Hamlet". */
export function lengthLine(words: number): string {
  if (words < 40) return '';
  const [name, n] = LENGTHS.reduce((best, x) => (Math.abs(Math.log(words / x[1])) < Math.abs(Math.log(words / best[1])) ? x : best));
  const r = words / n;
  if (r < 0.8) return `About ${r < 0.6 ? 'half' : 'three-quarters'} as long as ${name}`;
  if (r <= 1.25) return `About as long as ${name}`;
  if (r < 1.75) return `About one and a half times as long as ${name}`;
  if (r < 2.5) return `About twice as long as ${name}`;
  return `About ${Math.round(r)} times as long as ${name}`;
}

export interface TodayRow {
  id: string;
  title: string;
  deadline: string;
  daysLeft: number;
  minutesPerDay: number;
  todayMinutes: number;
  done: boolean;
}
export interface TodayPlan {
  /** Books still on track, most urgent first. */
  rows: TodayRow[];
  /** Books whose finish date has passed. */
  passed: { id: string; title: string; deadline: string }[];
  /** Minutes still to read today across every book on track. */
  minutesLeft: number;
  done: boolean;
}

/** Today's reading across every unfinished book with a finish date. Null when there's nothing planned. */
export function todayPlan(
  books: Pick<BookMeta, 'id' | 'title' | 'deadline' | 'wordCount'>[],
  progress: Record<string, Progress | undefined>,
  wpm: number,
  now = new Date(),
): TodayPlan | null {
  const rows: TodayRow[] = [];
  const passed: TodayPlan['passed'] = [];
  for (const b of books) {
    if (!b.deadline || readingState(progress[b.id], b.wordCount) === 'finished') continue;
    const p = readingPlan(b, progress[b.id], wpm, now);
    if (!p || p.finished) continue;
    if (p.overdue) passed.push({ id: b.id, title: b.title, deadline: b.deadline });
    else
      rows.push({
        id: b.id,
        title: b.title,
        deadline: b.deadline,
        daysLeft: p.daysLeft,
        minutesPerDay: p.minutesPerDay,
        todayMinutes: p.todayMinutes,
        done: p.todayMinutes >= p.minutesPerDay,
      });
  }
  if (!rows.length && !passed.length) return null;
  const left = (r: TodayRow) => Math.max(0, r.minutesPerDay - r.todayMinutes);
  // Unfinished targets first, then the nearest date, then the most left to read.
  rows.sort((a, b) => Number(a.done) - Number(b.done) || a.daysLeft - b.daysLeft || left(b) - left(a));
  passed.sort((a, b) => a.deadline.localeCompare(b.deadline));
  const minutesLeft = rows.reduce((n, r) => n + left(r), 0);
  return { rows, passed, minutesLeft, done: rows.length > 0 && minutesLeft === 0 };
}

export const minutes = (n: number) => (n === 1 ? '1 minute' : `${n} minutes`);
