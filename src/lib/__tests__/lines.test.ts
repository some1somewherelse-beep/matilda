import { describe, expect, it } from 'vitest';
import { cleanParas } from '../clean';
import { divisions, fillLineNos, lineSpan } from '../lines';
import { tokenize } from '../rsvp';
import { citeAs, quotesMarkdown, reference, worksCited } from '../export';
import type { Quote } from '../types';

const o = { removeLineNumbers: true, removeFootnoteMarkers: true };
const verse = (n: number, from = 1) =>
  Array.from({ length: n }, (_, i) => `this is the line of verse that is numbered ${['alpha', 'beta', 'gamma'][(i + from) % 3]}`);

describe('verse line numbers', () => {
  it('keeps the printed numbers and fills the lines between', () => {
    const lines = verse(64).map((l, i) => ((i + 1) % 10 === 0 ? `${l}   ${i + 1}` : l));
    const [p] = cleanParas([{ text: lines.join('\n'), verse: true }], o);
    expect(p.text).not.toMatch(/\d/);
    expect(p.lineNos).toEqual(Array.from({ length: 64 }, (_, i) => i + 1));
    const tk = tokenize([{ title: 'Book 1', paras: [p] }]);
    expect(tk.tokens[0].line).toBe(1);
    expect(tk.tokens.at(-1)!.line).toBe(64);
  });
  it('lets a line split in two share a number', () => {
    const lines = verse(10);
    lines.splice(4, 1, 'Find the beginning.', 'All the other Greeks');
    const out = fillLineNos([{ text: lines.join('\n'), verse: true, lineNos: lines.map((_, i) => (i === 10 ? 10 : undefined)) }]);
    expect(out[0].lineNos).toEqual([1, 2, 3, 4, 5, 5, 6, 7, 8, 9, 10]);
  });
  it('counts on and stops short when the count does not match', () => {
    const n = (i: number) => (i === 0 ? 10 : i === 13 ? 20 : undefined);
    const lines = Array.from({ length: 14 }, (_, i) => `a long line of verse that does not split at all here ${i}`);
    const out = fillLineNos([{ text: lines.join('\n'), verse: true, lineNos: lines.map((_, i) => n(i)) }]);
    expect(out[0].lineNos!.slice(0, 11)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, undefined]);
    expect(out[0].lineNos![13]).toBe(20);
  });
  it('leaves prose and unnumbered verse alone', () => {
    expect(cleanParas([{ text: verse(12).join('\n'), verse: true }], o)[0].lineNos).toBeUndefined();
  });
  it('gives a quote its line span', () => {
    const tk = tokenize([{ title: 'Book 1', paras: [{ text: 'one two\nthree four\nfive six', verse: true, lineNos: [505, 506, 507] }] }]);
    expect(lineSpan(tk.tokens, 1, 4)).toBe('505–507');
    expect(lineSpan(tk.tokens, 0, 1)).toBe('505');
    expect(lineSpan(tokenize([{ title: 'x', paras: [{ text: 'a b' }] }]).tokens, 0, 1)).toBeUndefined();
  });
  it('reads book numbers from chapter titles', () => {
    expect(divisions('Book 1: The Boy and the Goddess')).toBe('1');
    expect(divisions('Canto IV')).toBe('4');
    expect(divisions('Book Twelve')).toBe('12');
    expect(divisions('Act II, Scene 3')).toBe('2.3');
    expect(divisions('Chapter 3')).toBeUndefined();
    expect(divisions('Introduction')).toBeUndefined();
  });
});

const q: Quote = {
  id: '1',
  bookId: 'b',
  bookTitle: 'The Odyssey',
  author: 'Homer',
  chapterTitle: 'Book 1: The Boy and the Goddess',
  text: 'Tell me about a complicated man.',
  createdAt: 0,
  page: '105',
  lines: '25–30',
};

describe('verse citations', () => {
  it('cites lines for verse', () => {
    expect(citeAs(q, 'mla')).toBe('“Tell me about a complicated man.” (Homer 1.25–30)');
    expect(citeAs({ ...q, chapterTitle: 'The Wanderer' }, 'mla')).toBe('“Tell me about a complicated man.” (Homer, lines 25–30)');
    expect(citeAs(q, 'harvard', { year: '2018' })).toBe('“Tell me about a complicated man.” (Homer, 2018, 1.25–30)');
    expect(citeAs(q, 'full')).toContain('p. 105, lines 25–30');
  });
});

const odyssey = { title: 'The Odyssey', author: 'Homer', edition: { translator: 'Emily Wilson', publisher: 'W. W. Norton', place: 'New York', year: '2018' } };
const austen = {
  title: 'Pride and Prejudice',
  author: 'Jane Austen',
  edition: { editor: 'Vivien Jones', publisher: 'Penguin', place: 'London', year: '2003', edition: '2' },
};

describe('works cited', () => {
  it('formats MLA, Harvard and Chicago entries', () => {
    expect(reference(odyssey, 'mla')).toBe('Homer. The Odyssey. Translated by Emily Wilson, W. W. Norton, 2018.');
    expect(reference(austen, 'mla', 'md')).toBe('Austen, Jane. *Pride and Prejudice*. Edited by Vivien Jones, 2nd ed., Penguin, 2003.');
    expect(reference(austen, 'harvard')).toBe('Austen, J. (2003) Pride and Prejudice. 2nd edn. Edited by Vivien Jones. London: Penguin.');
    expect(reference(odyssey, 'chicago')).toBe('Homer. The Odyssey. Translated by Emily Wilson. New York: W. W. Norton, 2018.');
  });
  it('never invents missing details', () => {
    expect(reference({ title: 'Notes' }, 'mla')).toBe('Notes.');
    expect(reference({ title: 'Emma', author: 'Jane Austen' }, 'harvard')).toBe('Austen, J. (n.d.) Emma.');
    expect(reference({ title: 'Emma', author: 'Jane Austen' }, 'chicago')).toBe('Austen, Jane. Emma.');
  });
  it('lists each book once, in order, under the style’s heading', () => {
    const list = worksCited([odyssey, austen, odyssey], 'harvard');
    expect(list.split('\n')[0]).toBe('Reference list');
    expect(list.split('\n').filter(Boolean)).toHaveLength(3);
    expect(list.indexOf('Austen')).toBeLessThan(list.indexOf('Homer'));
    expect(worksCited([odyssey], 'chicago').startsWith('Bibliography')).toBe(true);
  });
  it('adds the year to Harvard and the publication to Chicago notes', () => {
    expect(citeAs({ ...q, lines: undefined }, 'harvard', odyssey.edition)).toBe('“Tell me about a complicated man.” (Homer, 2018, p. 105)');
    expect(citeAs({ ...q, lines: undefined }, 'chicago', odyssey.edition)).toBe(
      '“Tell me about a complicated man.”\nHomer, The Odyssey, trans. Emily Wilson (New York: W. W. Norton, 2018), 105.',
    );
  });
  it('ends the Markdown export with the list', () => {
    const md = quotesMarkdown([q], 'mla', [{ id: 'b', ...odyssey }]);
    expect(md.trim().endsWith('Homer. *The Odyssey*. Translated by Emily Wilson, W. W. Norton, 2018.')).toBe(true);
    expect(md).toContain('## Works Cited');
  });
});
