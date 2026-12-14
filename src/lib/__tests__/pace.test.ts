import { describe, expect, it } from 'vitest';
import { estimateMs, frameDelay, rewindTarget, skimMs, spanMs, tokenize, weight, weightPrefix } from '../rsvp';
import { RARE_EXTRA, blinkAfter, blinkGapMs, blinkGapUnits, paceFor, rareWords } from '../pace';
import { DEFAULT_SETTINGS } from '../settings';
import type { Chapter } from '../types';

// A long book of everyday sentences, with a few rare words and a name dropped in.
const FILLER = 'The old man walked slowly down the road towards the house where his daughter waited by the window.';
function longBook(extra: string[], repeats = 1000): Chapter[] {
  const paras: { text: string }[] = [];
  for (let i = 0; i < repeats; i++) paras.push({ text: FILLER });
  // Spread the extra paragraphs through the book.
  extra.forEach((text, k) => paras.splice(Math.floor(((k + 1) * paras.length) / (extra.length + 1)), 0, { text }));
  return [{ title: 'One', paras }];
}
const indexOf = (tk: ReturnType<typeof tokenize>, word: string, from = 0) =>
  tk.tokens.findIndex((t, i) => i >= from && t.text.replace(/[^\p{L}]/gu, '') === word);

describe('rare words', () => {
  const tk = tokenize(
    longBook([
      'She spoke with great perspicacity about the matter.',
      'His perspicacity was noted again.',
      'A third perspicacity would not be rare.',
      'The wrapping was diaphanous and thin.',
      'Again, a diaphanous veil hung there.',
      'Then Telemachus arrived at the harbour.',
      'Inexorably the tide came in over the stones.',
    ]),
  );
  const mult = rareWords(tk)!;

  it('slows a word used at most twice in a long book, on each of those uses', () => {
    expect(mult).not.toBeNull();
    const first = indexOf(tk, 'diaphanous');
    const second = indexOf(tk, 'diaphanous', first + 1);
    expect(mult[first]).toBeCloseTo(1 + RARE_EXTRA);
    expect(mult[second]).toBeCloseTo(1 + RARE_EXTRA);
  });
  it('leaves a word used three times alone', () => {
    expect(mult[indexOf(tk, 'perspicacity')]).toBe(1);
  });
  it('leaves names, short words and everyday words alone', () => {
    expect(mult[indexOf(tk, 'Telemachus')]).toBe(1);
    expect(mult[indexOf(tk, 'harbour')]).toBeCloseTo(1 + RARE_EXTRA);
    expect(mult[indexOf(tk, 'tide')]).toBe(1);
    expect(mult[indexOf(tk, 'daughter')]).toBe(1);
  });
  it('counts a capital at the start of a sentence as ordinary', () => {
    expect(mult[indexOf(tk, 'Inexorably')]).toBeCloseTo(1 + RARE_EXTRA);
  });
  it('treats a word seen capitalised mid-sentence as a name', () => {
    const t2 = tokenize(longBook(['They sailed to Ithacanus that day.', 'The ithacanus was calm.']));
    expect(rareWords(t2)?.[indexOf(t2, 'ithacanus')] ?? 1).toBe(1);
  });
  it('does nothing in a short text', () => {
    expect(rareWords(tokenize(longBook(['The wrapping was diaphanous.'], 50)))).toBeNull();
  });
  it('remembers the answer for the same book', () => {
    expect(rareWords(tk)).toBe(mult);
  });
  it('adds time to the word, not to its pause', () => {
    const t = tk.tokens[indexOf(tk, 'diaphanous')];
    expect(weight(t, 1, 1.35) - weight(t, 1)).toBeCloseTo(weight(t, 0) * 0.35);
    const end = { ...t, stop: 2 as const };
    expect(weight(end, 1, 1.35) - weight(end, 1)).toBeCloseTo(weight(t, 0) * 0.35);
  });
  it('makes the frame and every estimate longer by the same amount', () => {
    const i = indexOf(tk, 'diaphanous');
    const s = { wpm: 300, pauseStrength: 1 };
    const plain = frameDelay(tk.tokens, i, i + 1, s);
    const slow = frameDelay(tk.tokens, i, i + 1, s, mult);
    expect(slow / plain).toBeCloseTo(1.35);
    const prefix = weightPrefix(tk.tokens, 1, { mult });
    expect(spanMs(prefix, i, i + 1, 300)).toBeCloseTo(slow);
    expect(estimateMs(tk.tokens, i, i + 1, s, { mult })).toBeCloseTo(slow);
    expect(spanMs(prefix, 0, tk.tokens.length, 300) - spanMs(weightPrefix(tk.tokens, 1), 0, tk.tokens.length, 300)).toBeGreaterThan(0);
  });
});

describe('blink gap', () => {
  it('is about 90 ms at 300 wpm, shorter when faster, never under 40 ms', () => {
    expect(blinkGapMs(300)).toBe(90);
    expect(blinkGapMs(200)).toBe(135);
    expect(blinkGapMs(600)).toBe(45);
    expect(blinkGapMs(1000)).toBe(40);
    expect(blinkGapUnits(300)).toBeCloseTo(0.45);
  });
  it('follows sentence ends only, and not in guided page mode', () => {
    const { tokens } = tokenize([{ title: 'T', paras: [{ text: 'One, two. Three four.' }] }]);
    const on = { blinkGap: true, pageMode: false };
    expect(tokens.map((t) => blinkAfter(t, on))).toEqual([false, true, false, true]);
    expect(blinkAfter(tokens[1], { blinkGap: false, pageMode: false })).toBe(false);
    expect(blinkAfter(tokens[1], { blinkGap: true, pageMode: true })).toBe(false);
  });
  it('is counted once per sentence in time estimates, skimming and rewinding', () => {
    const text = Array.from({ length: 40 }, (_, k) => `Sentence number ${k} is here.`).join(' ');
    const tk = tokenize([{ title: 'T', paras: [{ text }, { text }] }]);
    const wpm = 300;
    const plain = weightPrefix(tk.tokens, 1);
    const pace = paceFor(tk, { ...DEFAULT_SETTINGS, blinkGap: true, wpm });
    const gapped = weightPrefix(tk.tokens, 1, pace);
    const ends = tk.tokens.filter((t) => t.stop >= 2).length;
    expect(ends).toBe(80);
    const extra = spanMs(gapped, 0, tk.tokens.length, wpm) - spanMs(plain, 0, tk.tokens.length, wpm);
    expect(extra).toBeCloseTo(ends * blinkGapMs(wpm));
    expect(estimateMs(tk.tokens, 0, tk.tokens.length, { wpm, pauseStrength: 1 }, pace)).toBeCloseTo(spanMs(gapped, 0, tk.tokens.length, wpm));
    // Skimming reads the first sentence of each paragraph: one gap each.
    expect(skimMs(tk, gapped, 0, tk.tokens.length, wpm) - skimMs(tk, plain, 0, tk.tokens.length, wpm)).toBeCloseTo(2 * blinkGapMs(wpm));
    // Going back a fixed time covers fewer words once the gaps take some of it.
    const end = tk.tokens.length - 1;
    expect(rewindTarget(tk.tokens, gapped, end, 15000, wpm)).toBeGreaterThanOrEqual(rewindTarget(tk.tokens, plain, end, 15000, wpm));
  });
  it('adds nothing when off', () => {
    const tk = tokenize([{ title: 'T', paras: [{ text: 'One. Two.' }] }]);
    expect(paceFor(tk, DEFAULT_SETTINGS).gap).toBe(0);
    expect(Array.from(weightPrefix(tk.tokens, 1, paceFor(tk, DEFAULT_SETTINGS)))).toEqual(Array.from(weightPrefix(tk.tokens, 1)));
  });
});
