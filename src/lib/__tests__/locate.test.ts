import { describe, expect, it } from 'vitest';
import { tokenize } from '../rsvp';
import { locateQuote } from '../locate';

describe('locateQuote', () => {
  const tk = tokenize([
    { title: 'A', paras: [{ text: 'Tell me about a complicated man.' }, { text: 'Muse, tell me how he wandered and was lost.' }] },
    { title: 'B', paras: [{ text: '“Badly done, Emma!” said he.' }] },
  ]);
  it('finds a quote ignoring punctuation and curly quotes', () => {
    expect(locateQuote(tk, 'tell me how he wandered')).toBe(7);
    expect(locateQuote(tk, '"Badly done, Emma!"')).toBeGreaterThan(10);
  });
  it('rejects invented quotes', () => {
    expect(locateQuote(tk, 'tell me how she wandered')).toBe(-1);
    expect(locateQuote(tk, 'a man')).toBe(-1);
  });
});

import { quoteInText } from '../locate';
describe('quoteInText', () => {
  it('matches ignoring punctuation', () => {
    expect(quoteInText('“Badly done, Emma!”', 'He said: badly done Emma! and left.')).toBe(true);
    expect(quoteInText('badly done, Jane', 'He said: badly done Emma!')).toBe(false);
  });
});
