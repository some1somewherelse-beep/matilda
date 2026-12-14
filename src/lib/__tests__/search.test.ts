import { describe, expect, it } from 'vitest';
import { tokenize } from '../rsvp';
import { findInBook, matchBooks, matchChapters, matchQuotes, queryPattern, wordIndexAt } from '../search';
import type { BookMeta, Chapter, Quote } from '../types';

const chapters: Chapter[] = [
  {
    title: 'Book 1',
    paras: [
      { text: 'Book 1', heading: true },
      { text: 'Tell me about a complicated man.\nMuse, tell me how he wandered', verse: true },
    ],
  },
  { title: 'Book 2', paras: [{ text: 'He wandered and was lost, and the man’s men wandered too.' }] },
];

describe('queryPattern', () => {
  it('matches across line breaks and curly apostrophes', () => {
    expect(queryPattern('man. muse')!.test('a complicated man.\nMuse, tell')).toBe(true);
    expect(queryPattern("man's men")!.test('the man’s men')).toBe(true);
    expect(queryPattern('a+b (c)')!.test('x a+b (c) y')).toBe(true);
  });
});

describe('wordIndexAt', () => {
  it('counts words the way the reader does', () => {
    expect(wordIndexAt('one two three', 0)).toBe(0);
    expect(wordIndexAt('one two three', 4)).toBe(1);
    expect(wordIndexAt('one two three', 9)).toBe(2);
  });
});

describe('findInBook', () => {
  it('finds every match and points at the right token', () => {
    const tk = tokenize(chapters);
    const r = findInBook(chapters, 'wandered', 10);
    expect(r.total).toBe(3);
    for (const h of r.hits) expect(tk.tokens[h.at].text.toLowerCase()).toContain('wandered');
    expect(r.hits[0].chapter).toBe(0);
    expect(r.hits[1].chapter).toBe(1);
  });
  it('lists no more than the limit but counts them all', () => {
    const r = findInBook(chapters, 'wandered', 1);
    expect(r.hits).toHaveLength(1);
    expect(r.total).toBe(3);
  });
  it('marks the matched words in a snippet', () => {
    const h = findInBook(chapters, 'complicated man', 5).hits[0];
    expect(h.hit).toBe('complicated man');
    expect(h.before).toBe('Tell me about a ');
    expect(h.after.startsWith('. Muse')).toBe(true);
  });
  it('needs three letters', () => {
    expect(findInBook(chapters, 'he', 5).total).toBe(0);
  });
});

const meta = (id: string, title: string, author?: string, wordCount = 100): BookMeta => ({
  id,
  title,
  author,
  format: 'txt',
  addedAt: 0,
  wordCount,
  chapterCount: 1,
  hue: 0,
});

describe('matchBooks', () => {
  const books = [meta('a', 'Emma', 'Jane Austen'), meta('b', 'The Odyssey', 'Homer'), meta('c', 'Pride and Prejudice', 'Jane Austen')];
  it('matches title or author, ignoring case and accents', () => {
    expect(matchBooks(books, {}, 'austen').map((h) => h.book.id)).toEqual(['a', 'c']);
    expect(matchBooks(books, {}, 'ODYSSÉY').map((h) => h.book.id)).toEqual(['b']);
  });
  it('puts titles that start with the query first and gives the share read', () => {
    const r = matchBooks(books, { c: { index: 50, updatedAt: 0, wordsRead: 0, secondsRead: 0 } }, 'pr');
    expect(r[0].book.id).toBe('c');
    expect(r[0].pct).toBe(50);
  });
});

describe('matchChapters and matchQuotes', () => {
  it('finds chapter titles across books', () => {
    const r = matchChapters([meta('a', 'A'), meta('b', 'B')], { a: ['Opening', 'The cyclops'], b: ['Cyclops again'] }, 'cyclops');
    expect(r.map((h) => [h.book.id, h.chapter])).toEqual([
      ['a', 1],
      ['b', 0],
    ]);
  });
  it('finds quotes by their words, notes and tags', () => {
    const q = (id: string, text: string, note?: string, tags?: string[]): Quote => ({
      id,
      bookId: 'a',
      bookTitle: 'A',
      chapterTitle: 'C',
      text,
      note,
      tags,
      createdAt: 0,
    });
    const quotes = [q('1', 'Badly done, Emma!'), q('2', 'Other words', 'Shows her pride'), q('3', 'More', undefined, ['Pride'])];
    expect(matchQuotes(quotes, 'pride').map((x) => x.id)).toEqual(['2', '3']);
    expect(matchQuotes(quotes, 'emma').map((x) => x.id)).toEqual(['1']);
  });
});

import { quotePlace, quoteStart } from '../search';
describe('quotePlace', () => {
  const tk = tokenize(chapters);
  const titles = chapters.map((c) => c.title);
  it('uses the saved word when it still matches', () => {
    const at = quoteStart(tk.tokens, 'He wandered and was lost');
    expect(quotePlace(tk, titles, { text: 'He wandered and was lost,', at, chapterTitle: 'Book 2' })).toEqual({ index: at, exact: true });
  });
  it('finds the quote in its chapter when there is no saved word, or a stale one', () => {
    const want = quoteStart(tk.tokens, 'Muse, tell me');
    expect(quotePlace(tk, titles, { text: 'Muse, tell me', chapterTitle: 'Book 1' })).toEqual({ index: want, exact: true });
    expect(quotePlace(tk, titles, { text: 'Muse, tell me', chapterTitle: 'Book 1', at: 0 })).toEqual({ index: want, exact: true });
  });
  it('finds a single saved word', () => {
    expect(tk.tokens[quotePlace(tk, titles, { text: 'complicated', chapterTitle: 'Book 1' })!.index].text).toBe('complicated');
  });
  it('falls back to the chapter start, or gives up', () => {
    expect(quotePlace(tk, titles, { text: 'Not in the book at all', chapterTitle: 'Book 2' })).toEqual({ index: tk.chapterStart[1], exact: false });
    expect(quotePlace(tk, titles, { text: 'Not in the book at all', chapterTitle: 'Gone' })).toBeNull();
  });
});
