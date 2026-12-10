import { useCallback, useEffect, useRef, useState } from 'react';
import type { Settings } from '../lib/types';
import { frameDelay, frameEnd, sentenceStartBefore, type Tokenized } from '../lib/rsvp';

export type Interrupt = null | { kind: 'chapter-end'; chapter: number } | { kind: 'break' } | { kind: 'finished' };

export function useReader(book: Tokenized, settings: Settings, initialIndex: number) {
  const { tokens, chapterStart } = book;
  const [index, setIndex] = useState(() => Math.min(initialIndex, Math.max(0, tokens.length - 1)));
  const [playing, setPlaying] = useState(false);
  const [interrupt, setInterrupt] = useState<Interrupt>(null);

  const s = useRef(settings);
  s.current = settings;
  const idx = useRef(index);
  idx.current = index;
  const timer = useRef<number | undefined>(undefined);
  const ramp = useRef(0);
  const playStarted = useRef(0);
  const stats = useRef({ words: 0, ms: 0 });

  const chunkEnd = useCallback((i: number) => frameEnd(tokens, i, s.current.chunk), [tokens]);

  const stop = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setPlaying(false);
  }, []);

  const tick = useCallback(() => {
    const i = idx.current;
    const end = chunkEnd(i);
    const cfg = s.current;
    let delay = frameDelay(tokens, i, end, cfg);
    if (cfg.rampUp && ramp.current < 10) {
      delay /= 0.55 + 0.045 * ramp.current;
      ramp.current++;
    }
    timer.current = window.setTimeout(() => {
      stats.current.words += end - i;
      stats.current.ms += delay;
      if (end >= tokens.length) {
        stop();
        setInterrupt({ kind: 'finished' });
        return;
      }
      const crossing = chapterStart.indexOf(end);
      if (crossing > 0 && s.current.pauseAtChapterEnd) {
        setIndex(end);
        stop();
        setInterrupt({ kind: 'chapter-end', chapter: crossing - 1 });
        return;
      }
      const mins = s.current.breakMinutes;
      if (mins > 0 && Date.now() - playStarted.current > mins * 60000 && tokens[end].sentenceStart) {
        setIndex(end);
        stop();
        setInterrupt({ kind: 'break' });
        return;
      }
      idx.current = end;
      setIndex(end);
      tick();
    }, delay);
  }, [chunkEnd, tokens, chapterStart, stop]);

  const play = useCallback(() => {
    if (timer.current !== undefined || !tokens.length) return;
    setInterrupt(null);
    let i = idx.current;
    if (i >= tokens.length - 1) i = 0;
    // Step back a few words so the thread of the sentence is picked up again.
    const back = s.current.autoRewind;
    if (back > 0 && i > 0) {
      const floor = Math.max(sentenceStartBefore(tokens, i), chapterStart.filter((c) => c <= i).pop() ?? 0);
      i = Math.max(floor, i - back);
    }
    idx.current = i;
    setIndex(i);
    ramp.current = 0;
    playStarted.current = Date.now();
    setPlaying(true);
    tick();
  }, [tokens, chapterStart, tick]);

  const toggle = useCallback(() => (timer.current !== undefined ? stop() : play()), [play, stop]);

  const seek = useCallback(
    (i: number, keepPlaying = false) => {
      const was = timer.current !== undefined;
      window.clearTimeout(timer.current);
      timer.current = undefined;
      const clamped = Math.max(0, Math.min(tokens.length - 1, i));
      idx.current = clamped;
      setIndex(clamped);
      setInterrupt(null);
      if (was && keepPlaying) {
        ramp.current = 4;
        tick();
      } else setPlaying(false);
    },
    [tokens.length, tick],
  );

  const prevSentence = useCallback(() => {
    const i = idx.current;
    let start = sentenceStartBefore(tokens, i);
    // Already at a sentence start (or just past it): go to the one before.
    if (i - start <= 1 && start > 0) start = sentenceStartBefore(tokens, start - 1);
    seek(start, true);
  }, [tokens, seek]);

  const nextSentence = useCallback(() => {
    let j = idx.current + 1;
    while (j < tokens.length && !tokens[j].sentenceStart) j++;
    seek(j, true);
  }, [tokens, seek]);

  const step = useCallback((n: number) => seek(idx.current + n, true), [seek]);

  const chapterOf = useCallback((i: number) => tokens[i]?.chapter ?? 0, [tokens]);

  const goChapter = useCallback((c: number) => seek(chapterStart[Math.max(0, Math.min(chapterStart.length - 1, c))]), [chapterStart, seek]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Keep the screen awake while reading.
  useEffect(() => {
    if (!playing || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    navigator.wakeLock.request('screen').then((l) => (lock = l)).catch(() => {});
    return () => void lock?.release().catch(() => {});
  }, [playing]);

  const takeStats = useCallback(() => {
    const out = { ...stats.current };
    stats.current = { words: 0, ms: 0 };
    return out;
  }, []);

  return { index, playing, interrupt, setInterrupt, play, stop, toggle, seek, prevSentence, nextSentence, step, chapterOf, goChapter, chunkEnd, takeStats };
}
