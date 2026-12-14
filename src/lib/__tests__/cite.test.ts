import { describe, expect, it } from 'vitest';
import { citeAs, surname } from '../export';
import type { Quote } from '../types';

const q = {
  id: '1',
  bookId: 'b',
  bookTitle: 'Pride and Prejudice',
  author: 'Jane Austen',
  chapterTitle: 'Chapter I',
  text: 'It is a truth universally acknowledged.',
  createdAt: 0,
  page: '1',
} as Quote;

describe('citations', () => {
  it('finds the surname', () => {
    expect(surname('Jane Austen')).toBe('Austen');
    expect(surname('Homer; translated by Emily Wilson')).toBe('Homer');
    expect(surname('Homer (translated by Emily Wilson)')).toBe('Homer');
    expect(surname(undefined)).toBe('');
  });
  it('formats each style', () => {
    expect(citeAs(q, 'mla')).toBe('“It is a truth universally acknowledged.” (Austen 1)');
    expect(citeAs(q, 'harvard')).toBe('“It is a truth universally acknowledged.” (Austen, p. 1)');
    expect(citeAs(q, 'chicago')).toBe('“It is a truth universally acknowledged.”\nJane Austen, Pride and Prejudice, 1.');
    expect(citeAs(q, 'full')).toBe('“It is a truth universally acknowledged.” (Jane Austen, Pride and Prejudice, Chapter I, p. 1)');
    expect(citeAs({ ...q, author: undefined, page: undefined }, 'mla')).toBe('“It is a truth universally acknowledged.” (Pride and Prejudice)');
  });
});

import { summariesMarkdown } from '../export';
describe('revision notes with the chapter journal', () => {
  const book = { title: 'Emma', author: 'Jane Austen', chapters: [{ title: 'I' }, { title: 'II' }, { title: 'III' }] };
  it('adds your thoughts under each chapter, marked as yours', () => {
    const md = summariesMarkdown(
      book,
      (c) => (c === 0 ? 'Emma meddles.' : undefined),
      (c) => (c === 0 ? 'Poor Harriet.' : c === 2 ? 'Mr Knightley\nis right.' : undefined),
    );
    expect(md).toContain('## I\n\nEmma meddles.\n\n**Your thoughts:** Poor Harriet.');
    expect(md).toContain('## III\n\n**Your thoughts:** Mr Knightley  \nis right.');
    expect(md).not.toContain('## II\n');
    expect(md).toContain('written by AI');
  });
  it('calls journal-only notes chapter notes, with no AI line', () => {
    const md = summariesMarkdown(
      book,
      () => undefined,
      (c) => (c === 1 ? 'Mine.' : undefined),
    );
    expect(md.startsWith('# Emma, Jane Austen: chapter notes')).toBe(true);
    expect(md).not.toContain('AI');
  });
});
