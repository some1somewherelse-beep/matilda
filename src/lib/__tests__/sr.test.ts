import { describe, expect, it } from 'vitest';
import { tokenize } from '../rsvp';
import { pausedText, sentenceText, spokenDuration, whereText } from '../announce';
import { heldControls, padPresses, PAD_KEYS, type PadLike } from '../gamepad';

const tk = tokenize([
  { title: 'Book 1', paras: [{ text: 'Tell me about a complicated man. Muse, tell me how he wandered.', page: '12' }] },
  { title: '', paras: [{ text: 'Sing to me of the man.' }] },
]);

describe('screen-reader announcements', () => {
  it('says the sentence around a word', () => {
    expect(sentenceText(tk, 3)).toBe('Tell me about a complicated man.');
    expect(sentenceText(tk, 7)).toBe('Muse, tell me how he wandered.');
  });
  it('says where pausing left you', () => {
    expect(pausedText(tk, ['Book 1', ''], 2)).toBe('Paused. Book 1, page 12: Tell me about a complicated man.');
    expect(pausedText(tk, ['Book 1', ''], tk.chapterStart[1])).toBe('Paused. Chapter 2: Sing to me of the man.');
  });
  it('says where you are in the book', () => {
    expect(whereText(tk, 0, 2 * 3600000)).toBe('Chapter 1 of 2, page 12, 0% through, about 2 hours left');
    expect(whereText(tk, tk.tokens.length - 1, 0)).toBe('Chapter 2 of 2, 100% through');
  });
  it('reads durations in full', () => {
    expect(spokenDuration(20000)).toBe('under a minute');
    expect(spokenDuration(60000)).toBe('1 minute');
    expect(spokenDuration(12 * 60000)).toBe('12 minutes');
    expect(spokenDuration(61 * 60000)).toBe('1 hour 1 minute');
    expect(spokenDuration(150 * 60000)).toBe('2 hours 30 minutes');
  });
});

const pad = (index: number, down: number[], mapping = 'standard', axes: number[] = [0, 0, 0, 0]): PadLike => ({
  index,
  mapping,
  axes,
  buttons: Array.from({ length: 17 }, (_, b) => ({ pressed: down.includes(b), value: down.includes(b) ? 1 : 0 })),
});

describe('game controller presses', () => {
  it('maps the standard layout', () => {
    expect([...heldControls(pad(0, [0, 1, 2, 3, 12, 13, 14, 15])).values()]).toEqual([
      'toggle',
      'back',
      'quote',
      'bookmark',
      'faster',
      'slower',
      'back',
      'forward',
    ]);
  });
  it('falls back to the first two buttons on other controllers', () => {
    expect([...heldControls(pad(0, [0, 1, 2, 3, 12], '')).values()]).toEqual(['toggle', 'back']);
  });
  it('treats the left stick as a d-pad', () => {
    expect([...heldControls(pad(0, [], 'standard', [-0.9, 0.8])).values()]).toEqual(['back', 'slower']);
    expect(heldControls(pad(0, [], 'standard', [0.3, -0.2])).size).toBe(0);
  });
  it('fires once per press, not while held', () => {
    const prev = new Map<number, Set<string>>();
    expect(padPresses(prev, [pad(0, [])])).toEqual([]);
    expect(padPresses(prev, [pad(0, [0])])).toEqual(['toggle']);
    expect(padPresses(prev, [pad(0, [0])])).toEqual([]);
    expect(padPresses(prev, [pad(0, [])])).toEqual([]);
    expect(padPresses(prev, [pad(0, [0, 15])])).toEqual(['toggle', 'forward']);
  });
  it('ignores a button already down when the controller first appears', () => {
    const prev = new Map<number, Set<string>>();
    expect(padPresses(prev, [pad(1, [0])])).toEqual([]);
    expect(padPresses(prev, [pad(1, [])])).toEqual([]);
    expect(padPresses(prev, [pad(1, [0])])).toEqual(['toggle']);
  });
  it('keeps each controller apart and forgets ones that went', () => {
    const prev = new Map<number, Set<string>>();
    padPresses(prev, [pad(0, []), pad(1, [])]);
    expect(padPresses(prev, [pad(0, [0]), null, pad(1, [3])])).toEqual(['toggle', 'bookmark']);
    padPresses(prev, [pad(0, [0])]);
    expect(prev.has(1)).toBe(false);
  });
  it('counts a d-pad press and a stick tilt the same way as one press', () => {
    const prev = new Map<number, Set<string>>();
    padPresses(prev, [pad(0, [])]);
    expect(padPresses(prev, [pad(0, [15], 'standard', [0.9, 0])])).toEqual(['forward']);
  });
  it('has a reader key for every action', () => {
    expect(PAD_KEYS).toEqual({ toggle: ' ', back: 'ArrowLeft', forward: 'ArrowRight', faster: 'ArrowUp', slower: 'ArrowDown', quote: 'q', bookmark: 'b' });
  });
});
