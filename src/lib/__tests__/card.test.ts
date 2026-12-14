import { describe, expect, it } from 'vitest';
import { cardAlt, cardSource, cardText, fitQuote, wrap } from '../card';

// Every letter is half the type size wide.
const measure = (t: string, size: number) => t.length * size * 0.5;

describe('quote cards', () => {
  it('wraps at words, keeps line breaks and splits a word too long for a line', () => {
    expect(wrap('one two three four', 40, 10, measure)).toEqual(['one two', 'three', 'four']);
    expect(wrap('Sing to me\nof the man', 200, 10, measure)).toEqual(['Sing to me', 'of the man']);
    expect(wrap('abcdefghijkl', 30, 10, measure)).toEqual(['abcdef', 'ghijkl']);
  });
  it('uses the largest size that fits', () => {
    const f = fitQuote('a short quote', measure, { width: 400, height: 300 }, [60, 40, 20]);
    expect(f.size).toBe(60);
    expect(f.cut).toBe(false);
    const g = fitQuote('word '.repeat(40).trim(), measure, { width: 400, height: 300 }, [60, 40, 20]);
    expect(g.size).toBe(20);
    expect(g.cut).toBe(false);
  });
  it('cuts a quote too long for the smallest size, ending with an ellipsis', () => {
    const f = fitQuote('word '.repeat(400).trim(), measure, { width: 400, height: 100 }, [40, 20]);
    expect(f.size).toBe(20);
    expect(f.cut).toBe(true);
    expect(f.lines.length).toBe(Math.floor(100 / 28));
    expect(f.lines[f.lines.length - 1].endsWith('…')).toBe(true);
    expect(f.lines.every((l) => measure(l, 20) <= 400)).toBe(true);
  });
  it('drops quotation marks round the whole quote', () => {
    expect(cardText('“It is a truth.”')).toBe('It is a truth.');
    expect(cardText('"Yes," she said, "no."')).toBe('"Yes," she said, "no."');
  });
  it('names the source and describes the card', () => {
    const q = { text: 'Reader, I married him.', author: 'Charlotte Brontë', bookTitle: 'Jane Eyre', chapterTitle: 'Chapter 38', page: '452' };
    expect(cardSource(q)).toEqual({ by: 'Charlotte Brontë', from: 'Jane Eyre, Chapter 38, p. 452' });
    expect(cardSource({ ...q, author: undefined, chapterTitle: 'Jane Eyre', page: undefined })).toEqual({ by: undefined, from: 'Jane Eyre' });
    expect(cardAlt(q)).toBe('Quote card: “Reader, I married him.” Charlotte Brontë, Jane Eyre, Chapter 38, p. 452.');
  });
});
