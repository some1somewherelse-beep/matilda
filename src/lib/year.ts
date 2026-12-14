import type { BookMeta, Progress, Quote } from './types';
import { lengthLine } from './plan';
import { today } from './storage';

/** Which year to look back on, and what to call it: the whole year from 1 December to 31 January, the year so far otherwise. */
export function reviewYear(now = new Date()): { year: number; title: string; whole: boolean } {
  const m = now.getMonth();
  if (m === 0) return { year: now.getFullYear() - 1, title: `Your ${now.getFullYear() - 1} in reading`, whole: true };
  if (m === 11) return { year: now.getFullYear(), title: `Your ${now.getFullYear()} in reading`, whole: true };
  return { year: now.getFullYear(), title: 'Your year so far', whole: false };
}

export interface FinishedBook {
  id: string;
  title: string;
  author?: string;
  hue: number;
  finishedAt: number;
}

export interface Milestone {
  what: string;
  /** YYYY-MM-DD */
  date: string;
}

export interface YearInReading {
  year: number;
  /** Books finished this year, in the order they were finished. */
  finished: FinishedBook[];
  words: number;
  seconds: number;
  /** Average speed, 0 when there's too little reading to tell. */
  wpm: number;
  /** Minutes read in each month, January first. */
  months: number[];
  /** Days with any reading at all. */
  readingDays: number;
  longestRun: { days: number; from: string; to: string } | null;
  /** Books read at all this year. */
  booksRead: number;
  mostQuoted: { bookId: string; title: string; count: number } | null;
  /** Quotes saved this year, newest first. */
  lines: Quote[];
  /** "About three Middlemarches." */
  length: string;
  milestones: Milestone[];
  /** A kind line for a year with little reading in it, otherwise empty. */
  thin: string;
}

/** Public-domain novels and plays for "about three Middlemarches": name, plural, words (rounded). */
export const NOVELS: [string, string, number][] = [
  ['Middlemarch', 'Middlemarches', 316_000],
  ['Moby-Dick', 'Moby-Dicks', 209_000],
  ['Jane Eyre', 'Jane Eyres', 183_000],
  ['Dracula', 'Draculas', 160_000],
  ['Pride and Prejudice', 'copies of Pride and Prejudice', 122_000],
  ['Wuthering Heights', 'Wuthering Heights', 107_000],
  ['Frankenstein', 'Frankensteins', 75_000],
  ['Hamlet', 'Hamlets', 30_000],
  ['A Christmas Carol', 'Christmas Carols', 28_500],
];

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const inWords = (n: number) => NUMBER_WORDS[n] ?? n.toLocaleString('en-GB');
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "About three Middlemarches." The novel whose multiple fits the words best, preferring the longer book on a tie. */
export function yearLength(words: number): string {
  if (words < 40) return '';
  let best: { name: string; plural: string; k: number; err: number; n: number } | null = null;
  for (const [name, plural, n] of NOVELS) {
    const r = words / n;
    const k = Math.round(r);
    if (k < 1 || k > 12 || r < 0.85) continue;
    const err = Math.abs(r - k) / k;
    if (!best || err < best.err - 0.02 || (Math.abs(err - best.err) <= 0.02 && n > best.n)) best = { name, plural, k, err, n };
  }
  if (!best) {
    const line = lengthLine(words);
    return line ? `${line}.` : '';
  }
  return best.k === 1 ? `About as long as ${best.name}.` : `About ${inWords(best.k)} ${best.plural}.`;
}

const DAY = 86_400_000;
const dayNum = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return Math.round(new Date(y, m - 1, day).getTime() / DAY);
};

/** Hours as the year page's stat shows them: one decimal under ten hours ("1.5"), whole hours above. */
export const hoursFigure = (seconds: number) => {
  const h = seconds / 3600;
  return h < 10 ? h.toFixed(1).replace(/\.0$/, '') : Math.round(h).toLocaleString('en-GB');
};

/** Reading time in words, matching the figure in the time stat: "two minutes", "two hours", "1.5 hours". */
export const timeInWords = (seconds: number) => {
  const m = Math.round(seconds / 60);
  if (seconds < 3600) return m === 1 ? 'one minute' : `${inWords(Math.max(1, m))} minutes`;
  const fig = hoursFigure(seconds);
  if (fig === '1') return 'one hour';
  if (/^\d+$/.test(fig)) return `${inWords(Number(fig))} hours`;
  return `${fig} hours`;
};

/** Whether there's anything to look back on in this year: a day's reading or a book finished. */
export function readInYear(progress: Record<string, Progress | undefined>, year: number): boolean {
  return Object.values(progress).some(
    (p) =>
      !!p &&
      ((p.finishedAt && new Date(p.finishedAt).getFullYear() === year) || Object.entries(p.daily ?? {}).some(([d, s]) => d.startsWith(`${year}-`) && s > 0)),
  );
}

const WORD_MARKS = [100_000, 500_000, 1_000_000];
const HOUR_MARKS = [10, 50, 100];

/** A look back at one year of reading: only the reader's own facts. */
export function yearInReading(
  books: Pick<BookMeta, 'id' | 'title' | 'author' | 'hue'>[],
  progress: Record<string, Progress | undefined>,
  quotes: Quote[],
  year: number,
): YearInReading {
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const inYear = (d: string) => d >= from && d <= to;
  const yearOf = (t: number) => new Date(t).getFullYear();
  const byId = new Map(books.map((b) => [b.id, b]));
  const rows = Object.entries(progress).filter((e): e is [string, Progress] => !!e[1]);

  const allWords = rows.reduce((n, [, p]) => n + (p.wordsRead ?? 0), 0);
  const allSecs = rows.reduce((n, [, p]) => n + (p.secondsRead ?? 0), 0);
  const overallWpm = allSecs >= 60 ? allWords / (allSecs / 60) : 0;

  // Seconds and words per day across every book. Days before words were recorded use the book's own average speed.
  const secs: Record<string, number> = {};
  const words: Record<string, number> = {};
  let booksRead = 0;
  for (const [, p] of rows) {
    const wpm = (p.secondsRead ?? 0) >= 60 ? (p.wordsRead ?? 0) / (p.secondsRead / 60) : overallWpm;
    let read = false;
    for (const [d, s] of Object.entries(p.daily ?? {})) {
      if (!(s > 0)) continue;
      secs[d] = (secs[d] ?? 0) + s;
      words[d] = (words[d] ?? 0) + (p.dailyWords?.[d] ?? (s / 60) * wpm);
      if (inYear(d)) read = true;
    }
    if (read) booksRead++;
  }
  const days = Object.keys(secs).filter(inYear).sort();
  const seconds = days.reduce((n, d) => n + secs[d], 0);
  const yearWords = Math.round(days.reduce((n, d) => n + words[d], 0));
  const months = Array.from({ length: 12 }, () => 0);
  for (const d of days) months[Number(d.slice(5, 7)) - 1] += secs[d] / 60;

  // Longest run of days in a row with at least a minute of reading.
  const reading = days.filter((d) => secs[d] >= 60);
  let longestRun: YearInReading['longestRun'] = null;
  for (let i = 0; i < reading.length; ) {
    let j = i;
    while (j + 1 < reading.length && dayNum(reading[j + 1]) === dayNum(reading[j]) + 1) j++;
    const n = j - i + 1;
    if (!longestRun || n > longestRun.days) longestRun = { days: n, from: reading[i], to: reading[j] };
    i = j + 1;
  }

  const finished: FinishedBook[] = rows
    .filter(([id, p]) => p.finishedAt && yearOf(p.finishedAt) === year && byId.has(id))
    .map(([id, p]) => ({ id, title: byId.get(id)!.title, author: byId.get(id)!.author, hue: byId.get(id)!.hue, finishedAt: p.finishedAt! }))
    .sort((a, b) => a.finishedAt - b.finishedAt);

  const kept = quotes.filter((q) => yearOf(q.createdAt) === year).sort((a, b) => b.createdAt - a.createdAt);
  const counts = new Map<string, { bookId: string; title: string; count: number }>();
  for (const q of kept) {
    const c = counts.get(q.bookId) ?? { bookId: q.bookId, title: byId.get(q.bookId)?.title ?? q.bookTitle, count: 0 };
    c.count++;
    counts.set(q.bookId, c);
  }
  const top = [...counts.values()].sort((a, b) => b.count - a.count)[0];
  const mostQuoted = top && top.count >= 2 && top.count > ([...counts.values()].sort((a, b) => b.count - a.count)[1]?.count ?? 0) ? top : null;

  // Milestones passed this year: walk the year's days from what was read before it.
  const milestones: Milestone[] = [];
  const firstDone = rows.filter(([id, p]) => p.finishedAt && byId.has(id)).sort((a, b) => a[1].finishedAt! - b[1].finishedAt!)[0];
  if (firstDone && yearOf(firstDone[1].finishedAt!) === year)
    milestones.push({ what: `Your first book finished: ${byId.get(firstDone[0])!.title}`, date: today(new Date(firstDone[1].finishedAt!)) });
  const since = (rec: Record<string, number>) =>
    Object.entries(rec)
      .filter(([d]) => d >= from)
      .reduce((n, [, v]) => n + v, 0);
  let w = Math.max(0, allWords - since(words));
  let s = Math.max(0, allSecs - since(secs));
  for (const d of days) {
    const w2 = w + words[d];
    const s2 = s + secs[d];
    for (const mark of WORD_MARKS) if (w < mark && w2 >= mark) milestones.push({ what: `${mark.toLocaleString('en-GB')} words read`, date: d });
    for (const mark of HOUR_MARKS) if (s < mark * 3600 && s2 >= mark * 3600) milestones.push({ what: `${mark} hours of reading`, date: d });
    w = w2;
    s = s2;
  }
  milestones.sort((a, b) => a.date.localeCompare(b.date));

  // Every day with any reading counts here, so the line agrees with the words and minutes shown below it.
  const readingDays = days.length;
  let thin = '';
  if (!readingDays && !finished.length) thin = 'Nothing read here yet this year. The first page is waiting whenever you are.';
  else if (readingDays < 10 && finished.length <= 1) {
    const parts: string[] = [];
    if (readingDays) parts.push(`${inWords(readingDays)} ${readingDays === 1 ? 'day' : 'days'}`);
    // The time stat only shows from a minute up, so the line leaves it out below that too.
    if (Math.round(seconds) >= 60) parts.push(timeInWords(seconds));
    parts.push(finished.length ? 'one book finished' : `${inWords(Math.max(1, booksRead))} ${booksRead > 1 ? 'books' : 'book'} begun`);
    const line = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
    thin = `${capital(line)}. A good start.`;
  }

  return {
    year,
    finished,
    words: yearWords,
    seconds: Math.round(seconds),
    wpm: seconds >= 600 ? Math.round(yearWords / (seconds / 60)) : 0,
    months: months.map((m) => Math.round(m)),
    readingDays,
    longestRun,
    booksRead,
    mostQuoted,
    lines: kept,
    length: yearLength(yearWords),
    milestones,
    thin,
  };
}
