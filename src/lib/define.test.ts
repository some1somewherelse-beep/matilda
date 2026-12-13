import { describe, expect, it } from 'vitest';
import { headword } from './define';

describe('headword', () => {
  it('strips punctuation, quotes and possessives', () => {
    expect(headword('“Odysseus’s')).toBe('odysseus');
    expect(headword('wine-dark,')).toBe('wine-dark');
    expect(headword('(Troy).')).toBe('troy');
    expect(headword('—')).toBe('');
  });
});
