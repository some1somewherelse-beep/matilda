import { useMemo } from 'react';
import type { Settings } from '../lib/types';
import { weightPrefix, type Tokenized } from '../lib/rsvp';
import { blinkGapUnits, rareWords } from '../lib/pace';
import { LABEL_BEAT_MS } from '../lib/drama';

/**
 * The book's running word weights with the pace extras (rare words, blink gap, speaker labels in
 * a play), so time-left figures, skimming, Back 15 seconds and chapter times all agree with the reading itself.
 */
export function useWeightPrefix(tk: Tokenized, settings: Settings, labels?: Uint8Array | null): Float64Array;
export function useWeightPrefix(tk: Tokenized | null, settings: Settings, labels?: Uint8Array | null): Float64Array | null;
export function useWeightPrefix(tk: Tokenized | null, settings: Settings, labels?: Uint8Array | null): Float64Array | null {
  const { pauseStrength, rareWordPause, blinkGap, pageMode, wpm } = settings;
  // In word units the gap only changes with the speed above about 675 wpm, where its 40 ms floor applies.
  const gap = blinkGap && !pageMode ? blinkGapUnits(wpm) : 0;
  // A label's fixed beat is fewer word units the slower the reading, so with labels the speed matters.
  const labelUnits = labels ? (LABEL_BEAT_MS * wpm) / 60000 : 0;
  return useMemo(
    () => (tk ? weightPrefix(tk.tokens, pauseStrength, { mult: rareWordPause ? rareWords(tk) : null, gap, labels, labelUnits }) : null),
    [tk, pauseStrength, rareWordPause, gap, labels, labelUnits],
  );
}

/** Per-token time multipliers for rare words, or null when off or none. */
export function useRareWords(tk: Tokenized, on: boolean): Float32Array | null {
  return useMemo(() => (on ? rareWords(tk) : null), [tk, on]);
}
