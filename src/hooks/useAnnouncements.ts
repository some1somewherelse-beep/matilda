import { useEffect, useRef } from 'react';
import { announce, pausedText, placeName, sentenceText } from '../lib/announce';
import type { Tokenized } from '../lib/rsvp';

/**
 * What a screen reader hears in the reader: where pausing left you, and, while paused, each sentence you move to
 * (← →, the back and forward buttons, a pedal or a controller), so a book can be read sentence by sentence in the
 * screen reader's own voice. Nothing is said while words are moving, or over an interruption card (it speaks for itself).
 */
export function useAnnouncements(tk: Tokenized, titles: string[], index: number, playing: boolean, interrupted: boolean): void {
  const last = useRef({ index, playing });
  useEffect(() => {
    const was = last.current;
    last.current = { index, playing };
    if (playing || interrupted || !tk.tokens.length) return;
    if (was.playing) return announce(pausedText(tk, titles, index));
    if (was.index === index) return;
    const t = tk.tokens[index];
    // A move within a sentence (a word step, a tapped word) says the word; a move to a sentence says the sentence.
    const sentence = !!t?.sentenceStart || index === 0;
    const text = sentence ? sentenceText(tk, index) : (t?.text ?? '');
    // A jump to another chapter says where it landed first.
    const moved = tk.tokens[was.index]?.chapter !== t?.chapter;
    announce(moved ? `${placeName(tk, titles, index)}: ${text}` : text);
  }, [tk, titles, index, playing, interrupted]);
}
