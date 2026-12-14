import { describe, expect, it } from 'vitest';
import { reviewYear, yearInReading, yearLength } from '../year';
import type { Progress, Quote } from '../types';

const books = [
  { id: 'a', title: 'Emma', author: 'Jane Austen', hue: 1 },
  { id: 'b', title: 'Middlemarch', author: 'George Eliot', hue: 2 },
];
const q = (bookId: string, at: Date, text = 'A line'): Quote => ({
  id: text + at.getTime(),
  bookId,
  bookTitle: bookId,
  chapterTitle: '',
  text,
  createdAt: at.getTime(),
});

describe('year in reading', () => {
  it('names the year: the whole year in December and January, the year so far otherwise', () => {
    expect(reviewYear(new Date(2026, 11, 3))).toEqual({ year: 2026, title: 'Your 2026 in reading', whole: true });
    expect(reviewYear(new Date(2027, 0, 20))).toEqual({ year: 2026, title: 'Your 2026 in reading', whole: true });
    expect(reviewYear(new Date(2027, 5, 1)).title).toBe('Your year so far');
  });

  it('adds up the year from daily reading, and leaves other years out', () => {
    const progress: Record<string, Progress> = {
      a: {
        index: 0,
        updatedAt: 0,
        wordsRead: 30_000,
        secondsRead: 6000,
        finishedAt: new Date(2026, 4, 2).getTime(),
        daily: { '2025-12-30': 600, '2026-05-01': 1800, '2026-05-02': 1800, '2026-05-03': 1800 },
        dailyWords: { '2026-05-03': 9000 },
      },
      b: { index: 0, updatedAt: 0, wordsRead: 6000, secondsRead: 1200, daily: { '2026-05-05': 1200 }, dailyWords: { '2026-05-05': 6000 } },
    };
    const y = yearInReading(books, progress, [q('a', new Date(2026, 4, 1)), q('a', new Date(2026, 4, 2)), q('b', new Date(2025, 4, 2))], 2026);
    expect(y.seconds).toBe(6600);
    // Emma reads at 300 wpm on days without a word count: 2 × 30 min × 300 + 9000 recorded.
    expect(y.words).toBe(18_000 + 9000 + 6000);
    expect(y.wpm).toBe(Math.round(33_000 / 110));
    expect(y.months[4]).toBe(110);
    expect(y.months[11]).toBe(0);
    expect(y.readingDays).toBe(4);
    expect(y.longestRun).toEqual({ days: 3, from: '2026-05-01', to: '2026-05-03' });
    expect(y.finished.map((b) => b.title)).toEqual(['Emma']);
    expect(y.booksRead).toBe(2);
    expect(y.mostQuoted).toEqual({ bookId: 'a', title: 'Emma', count: 2 });
    expect(y.lines).toHaveLength(2);
    expect(y.milestones.map((m) => m.what)).toContain('Your first book finished: Emma');
    expect(y.thin).toBe('Four days, two hours and one book finished. A good start.');
  });

  it('marks 100,000 words and 10 hours on the day they were passed', () => {
    const daily: Record<string, number> = {};
    const dailyWords: Record<string, number> = {};
    for (let i = 1; i <= 20; i++) {
      const d = `2026-03-${String(i).padStart(2, '0')}`;
      daily[d] = 3600;
      dailyWords[d] = 20_000;
    }
    const y = yearInReading(books, { b: { index: 0, updatedAt: 0, wordsRead: 400_000, secondsRead: 72_000, daily, dailyWords } }, [], 2026);
    expect(y.milestones).toEqual([
      { what: '100,000 words read', date: '2026-03-05' },
      { what: '10 hours of reading', date: '2026-03-10' },
    ]);
    expect(y.longestRun?.days).toBe(20);
    expect(y.thin).toBe('');
    expect(y.length).toBe('About two Moby-Dicks.');
  });

  it('is kind to an empty year', () => {
    const y = yearInReading(books, {}, [], 2026);
    expect(y.words).toBe(0);
    expect(y.longestRun).toBeNull();
    expect(y.thin).toMatch(/first page/);
  });

  it('compares the year to novels it could have filled', () => {
    expect(yearLength(950_000)).toBe('About three Middlemarches.');
    expect(yearLength(320_000)).toBe('About as long as Middlemarch.');
    expect(yearLength(160_000)).toBe('About as long as Dracula.');
    expect(yearLength(150_000)).toBe('About two Frankensteins.');
    expect(yearLength(6000)).toBe('About as long as “The Yellow Wallpaper”.');
    expect(yearLength(10)).toBe('');
  });
});
