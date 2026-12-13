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
