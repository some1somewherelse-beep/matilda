import { useMemo } from 'react';
import type { Settings } from '../lib/types';
import { weightPrefix, type Tokenized } from '../lib/rsvp';
import { blinkGapUnits, rareWords } from '../lib/pace';

/**
 * The book's running word weights with the pace extras (rare words, blink gap), so time-left
 * figures, skimming, Back 15 seconds and chapter times all agree with the reading itself.
 */
export function useWeightPrefix(tk: Tokenized, settings: Settings): Float64Array;
export function useWeightPrefix(tk: Tokenized | null, settings: Settings): Float64Array | null;
export function useWeightPrefix(tk: Tokenized | null, settings: Settings): Float64Array | null {
  const { pauseStrength, rareWordPause, blinkGap, pageMode, wpm } = settings;
  // In word units the gap only changes with the speed above about 675 wpm, where its 40 ms floor applies.
  const gap = blinkGap && !pageMode ? blinkGapUnits(wpm) : 0;
  return useMemo(
    () => (tk ? weightPrefix(tk.tokens, pauseStrength, { mult: rareWordPause ? rareWords(tk) : null, gap }) : null),
    [tk, pauseStrength, rareWordPause, gap],
  );
}

/** Per-token time multipliers for rare words, or null when off or none. */
export function useRareWords(tk: Tokenized, on: boolean): Float32Array | null {
  return useMemo(() => (on ? rareWords(tk) : null), [tk, on]);
}
