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

import { matchQuote } from '../locate';
describe('matchQuote', () => {
  const tk = tokenize([
    {
      title: 'Book 1',
      paras: [
        { text: 'The goddess Calypso, who is a sea-nymph, child of Phorcys, the sea king; we must send our messenger, Hermes the giant-slayer.' },
        { text: 'safely home to their own wives—except this man alone.\nBut when early-born rosy-fingered Dawn appeared', verse: true },
      ],
    },
  ]);
  it('keeps quotes with hyphenated and dash-joined words', () => {
    expect(matchQuote(tk, 'is a sea-nymph, child of Phorcys, the sea king;')).not.toBeNull();
    expect(matchQuote(tk, 'we must send our messenger, Hermes the giant-slayer.')).not.toBeNull();
    expect(matchQuote(tk, 'safely home to their own wives—except this man alone.')).not.toBeNull();
    expect(matchQuote(tk, 'But when early-born rosy-fingered Dawn appeared')).not.toBeNull();
    expect(matchQuote(tk, 'their own wives – except this man')).not.toBeNull();
  });
  it('checks every word, not just the first eight', () => {
    expect(matchQuote(tk, 'The goddess Calypso, who is a sea-nymph, child of Phorcys, the sea king')).not.toBeNull();
    expect(matchQuote(tk, 'The goddess Calypso, who is a sea-nymph, child of Phorcys, the sea queen')).toBeNull();
  });
  it('gives the book’s own words, across a verse line', () => {
    const m = matchQuote(tk, 'this man alone but when early born rosy fingered dawn');
    expect(m?.text).toBe('this man alone. But when early-born rosy-fingered Dawn');
  });
  it('treats single and double quote marks alike', () => {
    const t2 = tokenize([{ title: 'A', paras: [{ text: '“Badly done, Emma!” said he.' }] }]);
    expect(matchQuote(t2, "'Badly done, Emma!' said he")?.start).toBe(0);
  });
  it('respects the range', () => {
    expect(matchQuote(tk, 'Hermes the giant-slayer', 0, 5)).toBeNull();
  });
});
