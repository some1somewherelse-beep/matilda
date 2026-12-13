import { describe, expect, it } from 'vitest';
import { cloze, matchChapter, matchPassage, nextPassage, passageFrom, prevPassage, schedule } from '../study';
import type { Chapter } from '../types';

const prose = (n: number, title = 'Chapter'): Chapter => ({ title, paras: Array.from({ length: n }, (_, i) => ({ text: `Paragraph ${i} ` + 'word '.repeat(48).trim() + '.' })) });

describe('study passages', () => {
  const book = [prose(12, 'Book 1'), prose(6, 'Book 2')];
  it('takes about 220 words and moves on through chapters', () => {
    const p = passageFrom(book, 0, 0);
    expect(p).toEqual({ chapter: 0, start: 0, end: 5 });
    let q = p;
    const seen = [q];
    while ((q = nextPassage(book, q)!)) seen.push(q);
    expect(seen.at(-1)!.chapter).toBe(1);
    expect(seen.map((s) => s.start)).toEqual([0, 5, 10, 0, 5]);
  });
  it('steps back to the previous passage', () => {
    const p = prevPassage(book, { chapter: 1, start: 0, end: 5 })!;
    expect(p.chapter).toBe(0);
    expect(p.end).toBe(12);
    expect(prevPassage(book, { chapter: 0, start: 0, end: 5 })).toBeNull();
  });
});

describe('translation compare', () => {
  it('matches numbered books, including roman numerals', () => {
    const a = [prose(1, 'Introduction'), prose(1, 'Book 1: The Boy'), prose(1, 'Book 2: Assembly')];
    const b = [prose(1, 'BOOK I'), prose(1, 'BOOK II')];
    expect(matchChapter(a, 2, b)).toBe(1);
    expect(matchChapter(a, 1, b)).toBe(0);
  });
  it('lands at the same share of the chapter', () => {
    const a = [prose(10, 'Book 1')];
    const b = [prose(20, 'Book I')];
    expect(matchPassage(a, { chapter: 0, start: 5, end: 8 }, b).start).toBe(10);
  });
});

describe('flashcards', () => {
  it('spaces reviews out and resets on Again', () => {
    const now = 0;
    const a = schedule(undefined, 2, now);
    expect(a.interval).toBe(1);
    const b = schedule(a, 2, now);
    expect(b.interval).toBe(3);
    const c = schedule(b, 3, now);
    expect(c.interval).toBeGreaterThan(b.interval * 2);
    const d = schedule(c, 0, now);
    expect(d.interval).toBe(0);
    expect(d.due).toBe(10 * 60_000);
  });
  it('hides long, telling words', () => {
    const c = cloze('Tell me about a complicated man, Muse, tell me how he wandered and was lost');
    const hidden = c.parts.filter((p) => p.hidden).map((p) => p.text);
    expect(hidden).toContain('complicated');
  });
});

import { unitAt, unitsOf } from '../study';
describe('long verse paragraphs', () => {
  const verse: Chapter = { title: 'Book 1', paras: [{ text: Array.from({ length: 100 }, (_, i) => `line ${i} of the song`).join('\n'), verse: true }] };
  it('are sliced into study-sized pieces', () => {
    const u = unitsOf(verse);
    expect(u.map((x) => x.text.split('\n').length)).toEqual([24, 24, 24, 28]);
    expect(u[1].wordFrom).toBe(24 * 5);
    expect(passageFrom([verse], 0, 0)).toEqual({ chapter: 0, start: 0, end: 1 });
    expect(unitAt(verse, 0, 130)).toBe(1);
  });
});

import { firstRealChapter } from '../study';
describe('where a new book starts', () => {
  it('skips front matter but keeps introductions', () => {
    const t = (title: string): Chapter => ({ title, paras: [{ text: 'x' }] });
    expect(firstRealChapter(['Opening pages', 'Introduction', 'Book 1'].map(t))).toBe(1);
    expect(firstRealChapter(['Cover', 'Copyright', 'Contents', 'Chapter 1'].map(t))).toBe(3);
    expect(firstRealChapter(['Chapter 1'].map(t))).toBe(0);
  });
});
