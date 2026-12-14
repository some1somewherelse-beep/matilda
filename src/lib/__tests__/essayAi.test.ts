import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkArgument, comparePassagesAi, planPrompt, verifyPoints } from '../essayAi';

const a = 'Sing to me of the man, Muse, the man of twists and turns driven time and again off course.';
const b = 'Tell me about a complicated man. Muse, tell me how he wandered and was lost.';

describe('verifyPoints', () => {
  it('keeps phrases found word for word and drops the rest', () => {
    const r = verifyPoints(
      {
        points: [
          {
            aspect: 'language',
            kind: 'different',
            point: 'Wilson is plainer.',
            first: '“the man of twists and turns”',
            second: 'Tell me about a complicated man',
          },
          { aspect: 'theme', kind: 'alike', point: 'Both invoke the Muse.', first: 'man of many ways', second: 'tell me how he wandered' },
          { aspect: 'nonsense', kind: 'x', point: 'Odd shape.', first: '', second: '' },
          { point: '' },
        ],
      },
      a,
      b,
    );
    expect(r.points).toHaveLength(3);
    expect(r.points[0]).toMatchObject({ first: 'the man of twists and turns', second: 'Tell me about a complicated man' });
    expect(r.points[1].first).toBeUndefined();
    expect(r.points[1].second).toBe('tell me how he wandered');
    expect(r.points[2]).toMatchObject({ aspect: 'theme', kind: 'alike' });
    expect(r.dropped).toBe(1);
  });

  it('copes with an answer in the wrong shape', () => {
    expect(verifyPoints(null, a, b)).toEqual({ points: [], dropped: 0 });
  });
});

describe('planPrompt', () => {
  it('numbers paragraphs and keeps long quotes short', () => {
    const s = planPrompt({ question: 'Q?', argument: '', paras: [{ point: 'P', quotes: [{ text: 'word '.repeat(400), ref: 'Homer, "Odyssey"' }] }] });
    expect(s).toContain('<paragraph n="1">');
    expect(s).toContain('ref="Homer, \'Odyssey\'"');
    expect(s).toContain('(none given)');
    expect(s.length).toBeLessThan(1200);
  });
});

describe('refusing cloud AI for books kept on this device', () => {
  afterEach(() => vi.restoreAllMocks());
  it('never sends a confidential quote to Gemini', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    const k = { provider: 'gemini' as const, apiKey: 'AIzaX', model: 'm' };
    await expect(checkArgument(k, { question: '', argument: '', paras: [] }, true)).rejects.toThrow(/kept on this device only/);
    await expect(comparePassagesAi(k, { ref: '', text: a }, { ref: '', text: b }, true)).rejects.toThrow(/A quote here comes from a book/);
    expect(f).not.toHaveBeenCalled();
  });
});
