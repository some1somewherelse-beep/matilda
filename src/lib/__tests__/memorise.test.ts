import { describe, expect, it } from 'vitest';
import { cue, markAttempt, recallScore } from '../memorise';

const show = (t: string, s: number) =>
  cue(t, s)
    .map((p) => p.text)
    .join('');

describe('cues', () => {
  it('shows the quotation whole at the first step', () => {
    expect(show('Tell me about a complicated man.', 0)).toBe('Tell me about a complicated man.');
  });
  it('cuts every other word to its first letter, keeping punctuation', () => {
    expect(show('“Badly done, Emma, badly done!”', 1)).toBe('“Badly d, Emma, b done!”');
  });
  it('shows first letters only, keeping line breaks', () => {
    expect(show('Tell me about\na complicated man.', 2)).toBe('T m a\na c m.');
    expect(cue('rosy-fingered Dawn', 2).map((p) => p.text)).toEqual(['r', ' ', 'D']);
  });
});

describe('marking an attempt', () => {
  const q = 'Tell me about a complicated man.';
  it('gives full marks for a perfect recall, ignoring case and punctuation', () => {
    const m = markAttempt(q, 'tell me about a complicated man');
    expect(m.every((x) => x.kind === 'right')).toBe(true);
    expect(recallScore(m)).toEqual({ right: 6, total: 6, score: 100, perfect: true });
  });
  it('marks missing, wrong and extra words', () => {
    const m = markAttempt(q, 'Tell me of a very complicated woman');
    expect(m.map((x) => x.kind)).toEqual(['right', 'right', 'wrong', 'right', 'extra', 'right', 'wrong']);
    expect(m[2]).toEqual({ kind: 'wrong', want: 'about', got: 'of' });
    const missing = markAttempt(q, 'Tell me a man');
    expect(missing.filter((x) => x.kind === 'missing').map((x) => x.want)).toEqual(['about', 'complicated']);
    const s = recallScore(m);
    expect(s.perfect).toBe(false);
    expect(s.score).toBe(Math.round(((4 - 1) / 6) * 100));
  });
  it('scores an empty attempt as nothing right', () => {
    expect(recallScore(markAttempt(q, ''))).toMatchObject({ right: 0, score: 0, perfect: false });
  });
});
