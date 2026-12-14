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

/* ---- Speed and time over the weeks ---- */

/** The day speed began to be recorded (words read per day). */
export const SPEED_SINCE = '2026-12-14';

export interface WeekRow {
  /** Monday of the week (YYYY-MM-DD). */
  start: string;
  minutes: number;
  /** Average speed that week, or 0 when it has under ten minutes of reading with words counted. */
  wpm: number;
}

export interface WeeklyTrend {
  /** Oldest first; the last is this week so far. */
  weeks: WeekRow[];
  /** The longest week, in minutes. */
  best: number;
  /** Weeks with a speed. */
  speedWeeks: number;
  /** First and latest weekly speed, when there are two to compare; `steady` when the difference is too small to mean much. */
  change: { from: number; to: number; direction: 'rose' | 'fell' | 'steady' } | null;
}

/** Minutes read and average speed for each of the last `span` weeks (Monday to Sunday), across every book. */
export function weeklyTrend(progressRows: Record<string, Progress | undefined> | (Progress | undefined)[], span = 12, now = new Date()): WeeklyTrend {
  const rows = Object.values(progressRows);
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const starts = Array.from({ length: span }, (_, i) => today(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * (span - 1 - i))));
  const end = today(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7));
  const secs = starts.map(() => 0);
  const timed = starts.map(() => 0);
  const words = starts.map(() => 0);
  const weekOf = (d: string) => {
    if (d < starts[0] || d >= end) return -1;
    let w = starts.length - 1;
    while (w > 0 && d < starts[w]) w--;
    return w;
  };
  for (const p of rows) {
    for (const [d, s] of Object.entries(p?.daily ?? {})) {
      const w = weekOf(d);
      if (w < 0) continue;
      secs[w] += s;
      // Speed only counts days whose words were recorded too.
      const n = p?.dailyWords?.[d];
      if (n !== undefined) {
        timed[w] += s;
        words[w] += n;
      }
    }
  }
  const weeks = starts.map((start, w) => ({ start, minutes: Math.floor(secs[w] / 60), wpm: timed[w] >= 600 ? Math.round(words[w] / (timed[w] / 60)) : 0 }));
  const sped = weeks.filter((w) => w.wpm > 0);
  let change: WeeklyTrend['change'] = null;
  if (sped.length >= 2) {
    const from = sped[0].wpm;
    const to = sped[sped.length - 1].wpm;
    const real = Math.abs(to - from) >= Math.max(15, from * 0.05);
    change = { from, to, direction: !real ? 'steady' : to > from ? 'rose' : 'fell' };
  }
  return { weeks, best: Math.max(0, ...weeks.map((w) => w.minutes)), speedWeeks: sped.length, change };
}

/** "Your average speed rose from 380 to 455 words a minute." */
export function trendCaption(change: WeeklyTrend['change']): string {
  if (!change) return '';
  if (change.direction === 'steady') return `Your average speed has held steady at about ${change.to} words a minute.`;
  return `Your average speed ${change.direction} from ${change.from} to ${change.to} words a minute.`;
}

/* ---- A weekly goal: a number of days a week with at least so many minutes ---- */

export interface GoalDay {
  date: string;
  minutes: number;
  /** Read for at least the goal's minutes. */
  met: boolean;
  today: boolean;
  future: boolean;
}

export interface WeeklyGoal {
  /** This week, Monday to Sunday. */
  days: GoalDay[];
  /** Days met so far this week. */
  met: number;
  target: number;
  minutes: number;
  /** This week has met the goal. */
  done: boolean;
  /** Weeks in a row that met the goal, counting this week once it's met. */
  weeksInRow: number;
  /** Early in the week (Monday to Wednesday), after a week that fell short following earlier reading: this week is a fresh start. */
  freshStart: boolean;
}

/** How this week (Monday to Sunday) is going against a goal of `days` days with at least `minutes` minutes. Null when the goal is off. */
export function weeklyGoal(
  progressRows: Record<string, Progress | undefined> | (Progress | undefined)[],
  goal: { days: number; minutes: number },
  now = new Date(),
): WeeklyGoal | null {
  if (!(goal.days > 0)) return null;
  const target = Math.min(7, Math.round(goal.days));
  const need = Math.max(1, goal.minutes);
  const secs: Record<string, number> = {};
  for (const p of Object.values(progressRows)) for (const [d, s] of Object.entries(p?.daily ?? {})) secs[d] = (secs[d] ?? 0) + s;
  const mins = (d: string) => Math.floor((secs[d] ?? 0) / 60);
  const first = Object.keys(secs)
    .filter((d) => secs[d] > 0)
    .sort()[0];
  const todayKey = today(now);
  const mondayOf = (weeksBack: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) - 7 * weeksBack);
  const weekDays = (weeksBack: number) => {
    const m = mondayOf(weeksBack);
    return Array.from({ length: 7 }, (_, i) => today(new Date(m.getFullYear(), m.getMonth(), m.getDate() + i)));
  };
  const metIn = (dates: string[]) => dates.filter((d) => mins(d) >= need).length;
  const days = weekDays(0).map((date) => ({ date, minutes: mins(date), met: mins(date) >= need, today: date === todayKey, future: date > todayKey }));
  const met = days.filter((d) => d.met).length;
  const done = met >= target;
  // Past weeks count back until one fell short; the log keeps about 400 days.
  let past = 0;
  for (let w = 1; w <= 60 && first && weekDays(w)[6] >= first; w++) {
    if (metIn(weekDays(w)) < target) break;
    past++;
  }
  const lastWeek = weekDays(1);
  // Only said near the start of the week: by Thursday it's no longer new.
  const early = (now.getDay() + 6) % 7 <= 2;
  const freshStart = early && !done && !!first && first <= lastWeek[6] && metIn(lastWeek) < target;
  return { days, met, target, minutes: need, done, weeksInRow: past + (done ? 1 : 0), freshStart };
}

/** Reading days for calendar reminders: spread through the week for a goal of `n` days. */
export function goalWeekdays(n: number): ('MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU')[] {
  if (n >= 6) return ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
  if (n === 5) return ['MO', 'TU', 'WE', 'TH', 'FR'];
  if (n === 4) return ['MO', 'TU', 'TH', 'SA'];
  if (n === 3) return ['MO', 'WE', 'FR'];
  if (n === 2) return ['TU', 'SA'];
  return ['SU'];
}

/**
 * The reminder days to offer: the days saved last time if they were chosen for this same goal, otherwise the goal's own spread.
 * Days saved before the goal was recorded with them still count when there are as many as the goal suggests.
 */
export function reminderDaysFor(goalDays: number, saved: { days?: string | null; goal?: string | null }): ReturnType<typeof goalWeekdays> {
  const suggested = goalWeekdays(goalDays);
  const all = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
  const days = (saved.days ?? '').split(',').filter((d): d is (typeof all)[number] => (all as readonly string[]).includes(d));
  if (!days.length) return suggested;
  const sameGoal = saved.goal ? Number(saved.goal) === goalDays : days.length === suggested.length;
  return sameGoal ? days : suggested;
}
