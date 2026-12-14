import { describe, expect, it } from 'vitest';
import { firstSteps, latestBook } from '../firstSteps';

const base = { books: [{}], progress: {}, quotes: 0, speedFound: false, hasAi: false };

describe('firstSteps', () => {
  it('shows nothing on the empty welcome page', () => {
    expect(firstSteps({ ...base, books: [] }).show).toBe(false);
  });

  it('shows five unticked steps for a first book', () => {
    const r = firstSteps(base);
    expect(r.show).toBe(true);
    expect(r.steps.map((s) => s.id)).toEqual(['read', 'quote', 'plan', 'speed', 'ai']);
    expect(r.steps.every((s) => !s.done)).toBe(true);
  });

  it('ticks steps off from real data', () => {
    const r = firstSteps({
      books: [{}, { deadline: '2027-01-01' }],
      progress: { a: { secondsRead: 200 }, b: { secondsRead: 120 } },
      quotes: 1,
      speedFound: true,
      hasAi: false,
    });
    expect(r.steps.filter((s) => s.done).map((s) => s.id)).toEqual(['read', 'quote', 'plan', 'speed']);
    expect(r.show).toBe(true);
  });

  it('goes when every step is done', () => {
    const r = firstSteps({ books: [{ deadline: '2027-01-01' }], progress: { a: { secondsRead: 400 } }, quotes: 2, speedFound: true, hasAi: true });
    expect(r.show).toBe(false);
  });

  it('hides for established readers', () => {
    expect(firstSteps({ ...base, books: [{}, {}, {}, {}] }).show).toBe(false);
    expect(firstSteps({ ...base, books: [{}, {}, {}] }).show).toBe(true);
    expect(firstSteps({ ...base, progress: { a: { secondsRead: 3600 } } }).show).toBe(false);
  });
});

describe('latestBook', () => {
  const books = [
    { id: 'old', addedAt: 1 },
    { id: 'opened', addedAt: 2, lastOpened: 50 },
    { id: 'new', addedAt: 40 },
  ];
  it('picks the most recently read book that is not finished', () => {
    expect(latestBook(books, () => false)?.id).toBe('opened');
    expect(latestBook(books, (b) => b.id === 'opened')?.id).toBe('new');
  });
  it('falls back to the newest when all are finished', () => {
    expect(latestBook(books, () => true)?.id).toBe('opened');
    expect(latestBook([], () => true)).toBeUndefined();
  });
});
