import { describe, expect, it } from 'vitest';
import { sameText } from '../twin';
import type { Chapter } from '../types';

const book = (...paras: string[]): Chapter[] => [{ title: 'One', paras: paras.map((text) => ({ text })) }];
// Made-up text: a seeded pick from a few hundred words, so runs of four words rarely repeat by chance.
const lorem = (seed: number, n: number) => {
  let x = seed * 2654435761;
  const next = () => {
    x = (x + 0x6d2b79f5) | 0;
    let t = Math.imul(x ^ (x >>> 15), 1 | x);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return Array.from({ length: n }, () => `w${Math.floor(next() * 300)}`).join(' ');
};

describe('sameText', () => {
  it('knows the same book read twice', () => {
    const t = lorem(1, 3000);
    expect(sameText(book(t), book(t))).toBe(true);
  });
  it('allows small differences from cleaning up', () => {
    const t = lorem(2, 3000);
    const tweaked = t.replace(/ w7 /g, ' w7. ').replace(/^(\S+ ){5}/, '');
    expect(sameText(book(t), book(tweaked + ' 12 34'))).toBe(true);
  });
  it('tells apart two texts that share a title page', () => {
    const head = 'Company memo. To all staff. From Sam Smith. ';
    expect(sameText(book(head + lorem(3, 400)), book(head + lorem(4, 400)))).toBe(false);
  });
  it('tells apart two translations of similar length', () => {
    expect(sameText(book(lorem(5, 5000)), book(lorem(6, 5000)))).toBe(false);
  });
  it('says no when the lengths are far apart', () => {
    const t = lorem(7, 3000);
    expect(sameText(book(t), book(t.slice(0, t.length / 2)))).toBe(false);
  });
  it('handles very short texts', () => {
    expect(sameText(book('Hello there'), book('Hello there'))).toBe(true);
    expect(sameText(book('Hello there'), book('Goodbye now'))).toBe(false);
  });
});

describe('sameText with shared filler', () => {
  it('tells apart two editions that differ in every sentence', () => {
    const para = (who: string, line: string, i: number) => `${who} ${line} sentence ${i} goes on for a while so there is enough text to read here.`;
    const ed = (who: string, line: string) => [
      { title: 'Book 1', paras: Array.from({ length: 40 }, (_, i) => ({ text: para(who, line, i) })) },
      { title: 'Book 2', paras: Array.from({ length: 40 }, (_, i) => ({ text: para(who, 'book two', i) })) },
    ];
    expect(sameText(ed('WILSON', 'Tell me about a complicated man.'), ed('FAGLES', 'Sing to me of the man, Muse, the man of twists and turns.'))).toBe(false);
    expect(sameText(ed('WILSON', 'Tell me about a complicated man.'), ed('WILSON', 'Tell me about a complicated man.'))).toBe(true);
  });
});
