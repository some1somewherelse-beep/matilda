import { describe, expect, it } from 'vitest';
import { frameEnd, glanceNext, isFunctionWord, phraseEnd, rewindTarget, skimMs, spanMs, speedFor, tokenize, weightPrefix } from '../rsvp';

const frames = (text: string, chunk: number, fn = phraseEnd) => {
  const { tokens } = tokenize([{ title: 'T', paras: [{ text }] }]);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; ) {
    const e = fn(tokens, i, chunk);
    out.push(
      tokens
        .slice(i, e)
        .map((t) => t.text)
        .join(' '),
    );
    i = e;
  }
  return out;
};

describe('phrase-aware chunks', () => {
  it('knows the small words', () => {
    expect(isFunctionWord('The')).toBe(true);
    expect(isFunctionWord('“of')).toBe(true);
    expect(isFunctionWord('house')).toBe(false);
  });
  it('never ends a frame on a small word when it can help it', () => {
    const f = frames('He walked into the old house of his father and sat down by the fire', 3);
    for (const fr of f.slice(0, -1)) expect(isFunctionWord(fr.split(' ').pop()!)).toBe(false);
    expect(f).toContain('into the old');
  });
  it('breaks before a preposition once the frame has a word of its own', () => {
    expect(frames('walked into the room', 3)).toEqual(['walked', 'into the room']);
    expect(frames('cat and dog', 3)).toEqual(['cat', 'and dog']);
  });
  it('puts a lone small word on its own rather than splitting the next phrase', () => {
    expect(frames('of the cat', 2)).toEqual(['of', 'the cat']);
  });
  it('stays within frameEnd’s limits', () => {
    const text = 'Tell me, Muse, of the man of many ways, who was driven far journeys after he had sacked Troy’s sacred citadel.';
    const { tokens } = tokenize([{ title: 'T', paras: [{ text }] }]);
    for (let i = 0; i < tokens.length; i++) {
      for (const c of [2, 3]) {
        const e = phraseEnd(tokens, i, c);
        expect(e).toBeGreaterThan(i);
        expect(e).toBeLessThanOrEqual(frameEnd(tokens, i, c));
      }
    }
  });
  it('never crosses a verse line end', () => {
    const { tokens } = tokenize([{ title: 'T', paras: [{ text: 'Sing to the\nman of twists', verse: true }] }]);
    expect(phraseEnd(tokens, 1, 3)).toBe(3);
  });
});

describe('skimming', () => {
  const book = tokenize([
    { title: 'One', paras: [{ text: 'Chapter One', heading: true }, { text: 'First one. Second one. Third one.' }, { text: 'Next para here. And more.' }] },
    { title: 'Two', paras: [{ text: 'Another start. Skipped bit.' }] },
  ]);
  const at = (w: string) => book.tokens.findIndex((t) => t.text === w);
  it('reads the first sentence of each paragraph, then jumps to the next', () => {
    // After "First one." the next word is "Second": jump to the next paragraph.
    expect(glanceNext(book, at('Second'))).toBe(at('Next'));
    // Inside a sentence, carry on.
    expect(glanceNext(book, at('one.'))).toBe(at('one.'));
    // A new paragraph starts naturally.
    expect(glanceNext(book, at('First'))).toBe(at('First'));
  });
  it('never skips past a chapter start', () => {
    expect(glanceNext(book, at('And'))).toBe(book.chapterStart[1]);
  });
  it('estimates less time than reading everything', () => {
    const prefix = weightPrefix(book.tokens, 1);
    const all = spanMs(prefix, 0, book.tokens.length, 400);
    const skim = skimMs(book, prefix, 0, book.tokens.length, 400);
    expect(skim).toBeLessThan(all);
    expect(skim).toBeGreaterThan(0);
  });
});

describe('finish in a set time', () => {
  it('works out the speed with a little headroom', () => {
    // 20 minutes at 300 wpm in 10 minutes: about 630 wpm.
    expect(speedFor(20 * 60000, 300, 10)).toEqual({ wpm: 630, fits: true });
  });
  it('keeps to 200–1000 and says when even 1000 is too slow', () => {
    expect(speedFor(60000, 400, 10).wpm).toBe(200);
    expect(speedFor(60 * 60000, 400, 10)).toEqual({ wpm: 1000, fits: false });
  });
});

describe('back 15 seconds', () => {
  const text = Array.from({ length: 40 }, (_, i) => `Sentence number ${i} has six words.`).join(' ');
  const book = tokenize([{ title: 'T', paras: [{ text }] }]);
  const prefix = weightPrefix(book.tokens, 1);
  it('goes back about the time asked, to a sentence start', () => {
    const i = book.tokens.length - 1;
    const j = rewindTarget(book.tokens, prefix, i, 15000, 300);
    expect(book.tokens[j].sentenceStart).toBe(true);
    const back = spanMs(prefix, j, i, 300);
    expect(back).toBeGreaterThanOrEqual(15000);
    expect(back).toBeLessThan(15000 + 3000);
  });
  it('stops at the floor', () => {
    expect(rewindTarget(book.tokens, prefix, 20, 60000, 300, 6)).toBe(6);
  });
});

describe('“no.” ends a sentence', () => {
  const t = tokenize([{ title: 'T', paras: [{ text: 'She said no. Then she left. See No. 5 and p. 12 or p. xiv here.' }] }]).tokens;
  const w = (s: string) => t.find((x) => x.text === s)!;
  it('ends a sentence at “no.” before a word', () => {
    expect(w('no.').stop).toBe(2);
    expect(w('Then').sentenceStart).toBe(true);
  });
  it('keeps “No. 5” and “p. 12” together', () => {
    expect(w('No.').stop).toBe(0);
    expect(t.filter((x) => x.text === 'p.').every((x) => x.stop === 0)).toBe(true);
  });
});
