import { describe, expect, it } from 'vitest';
import { comparePassages, isContent, pieces, wordKey } from '../compare';

describe('compare: words', () => {
  it('folds plurals and possessives together', () => {
    expect(wordKey('Gods')).toBe('god');
    expect(wordKey('god’s')).toBe('god');
    expect(wordKey('stories')).toBe('story');
    expect(wordKey('wishes')).toBe('wish');
    expect(wordKey('glass')).toBe('glass');
    expect(wordKey('chaos')).toBe('chaos');
  });

  it('leaves out stop words, old pronouns, numbers and tiny words', () => {
    expect(isContent('the')).toBe(false);
    expect(isContent('Thou')).toBe(false);
    expect(isContent('upon')).toBe(false);
    expect(isContent('1813')).toBe(false);
    expect(isContent('ox')).toBe(false);
    expect(isContent('ocean')).toBe(true);
  });

  it('keeps every character when cutting a passage into pieces', () => {
    const text = 'The sea-nymph’s song, “O sing!”\nAgain.';
    const ps = pieces(text);
    expect(ps.map((p) => p.text).join('')).toBe(text);
    expect(ps.filter((p) => p.key).map((p) => p.key)).toEqual(['sea', 'nymph', 'song', 'sing']);
  });
});

describe('compare: two passages', () => {
  const a = 'The wine-dark sea lay calm, and the gods watched the sea from Olympus while Odysseus wept.';
  const b = 'Upon the grey sea the god sent a storm; Odysseus clung to the raft and the sea rose.';

  it('finds shared content words, most used first', () => {
    const c = comparePassages(a, b);
    expect(c.sharedWords).toEqual(['sea', 'Odysseus', 'gods']);
    expect([...c.shared].sort()).toEqual(['god', 'odysseus', 'sea'].sort());
  });

  it('lists the words only one passage uses', () => {
    const c = comparePassages(a, b);
    expect(c.onlyFirst).toContain('Olympus');
    expect(c.onlyFirst).toContain('wept');
    expect(c.onlyFirst).not.toContain('sea');
    expect(c.onlySecond).toContain('storm');
    expect(c.onlySecond).not.toContain('upon');
  });

  it('caps each list', () => {
    const c = comparePassages(a, b, 2);
    expect(c.sharedWords).toHaveLength(2);
    expect(c.onlyFirst).toHaveLength(2);
  });

  it('keeps the capitals of names but not of sentence openings', () => {
    const c = comparePassages('Western poems. The Odyssey sings.\nRivers run', 'nothing');
    expect(c.onlyFirst).toEqual(expect.arrayContaining(['western', 'Odyssey', 'rivers']));
    // A name that opens a sentence keeps its capital once it is seen mid-sentence.
    expect(comparePassages('Muse, sing. Then the Muse spoke', 'x').onlyFirst).toContain('Muse');
  });

  it('copes with empty passages', () => {
    const c = comparePassages('', 'Something here');
    expect(c.sharedWords).toEqual([]);
    expect(c.onlySecond).toEqual(['something']);
  });
});
