import { useCallback, useEffect, useRef, useState } from 'react';
import type { Settings } from '../lib/types';
import { frameDelay, frameEnd, glanceNext, phraseEnd, sentenceStartBefore, type Tokenized } from '../lib/rsvp';
import { LABEL_BEAT_MS, labelEnd } from '../lib/drama';
import { blinkAfter, blinkGapMs, rareWords } from '../lib/pace';

export type Interrupt =
  | null
  | { kind: 'chapter-end'; chapter: number }
  | { kind: 'break' }
  | { kind: 'finished' }
  /** A timed sitting is over: how long it was, and the words read in it. */
  | { kind: 'sitting'; minutes: number; words: number; ms: number };

/** Sections shorter than this (title pages, "Maps", part dividers) don't stop reading at their end. */
export const SHORT_SECTION = 150;
/** A pause this long counts as a rest, so the rest reminder starts again. */
const REST_MS = 5 * 60000;

/**
 * `labels` (play mode): speaker labels, marked as in lib/drama.ts, pass as one short beat
 * instead of being shown word by word. The tokens and their indices don't change.
 */
export function useReader(book: Tokenized, settings: Settings, initialIndex: number, labels?: Uint8Array | null) {
  const { tokens, chapterStart } = book;
  const [index, setIndex] = useState(() => Math.min(initialIndex, Math.max(0, tokens.length - 1)));
  const [playing, setPlaying] = useState(false);
  /** The blink gap after a sentence: the stage shows nothing. Only ever true while playing. */
  const [blank, setBlank] = useState(false);
  // Opening a book at its last word shows the end, rather than starting again.
  const [interrupt, setInterrupt] = useState<Interrupt>(() => (tokens.length > 1 && initialIndex >= tokens.length - 1 ? { kind: 'finished' } : null));
  const [skim, setSkimState] = useState(false);
  const skimRef = useRef(false);
  /** A timed sitting: its length, and the reading time and words so far (only while words move). */
  const sitting = useRef<{ minutes: number; limit: number; ms: number; words: number } | null>(null);
  const [sittingOn, setSittingOn] = useState(0);
  const [speechFailed, setSpeechFailed] = useState(0);
  const tickRef = useRef<() => void>(() => {});

  const s = useRef(settings);
  s.current = settings;
  const idx = useRef(index);
  idx.current = index;
  const timer = useRef<number | undefined>(undefined);
  const ramp = useRef(0);
  /** Reading time since the last rest, for the rest reminder. */
  const readMs = useRef(0);
  const stoppedAt = useRef(0);
  const stats = useRef({ words: 0, ms: 0 });
  /** True while reading, whether driven by the timer or by the voice. */
  const active = useRef(false);
  const speech = useRef<{ utter: SpeechSynthesisUtterance; tick?: number } | null>(null);
  /** Rare words stay a little longer (lib/pace.ts). */
  const rare = useRef<Float32Array | null>(null);
  rare.current = settings.rareWordPause ? rareWords(book) : null;

  const chunkEnd = useCallback(
    (i: number) =>
      labels?.[i]
        ? labelEnd(labels, i)
        : (s.current.phraseChunks && s.current.chunk > 1 ? phraseEnd : frameEnd)(tokens, i, s.current.chunk, (p) => !!book.paras[p]?.heading),
    [tokens, book.paras, labels],
  );
  /** Where reading goes after a frame that ends at `end`: the next word, or further on when skimming. */
  const after = useCallback((end: number) => (skimRef.current && !labels?.[end - 1] ? glanceNext(book, end) : end), [book, labels]);
  /** Count words that were actually shown, for the stats, the sitting and the rest reminder. */
  const count = useCallback((words: number, ms: number) => {
    stats.current.words += words;
    stats.current.ms += ms;
    readMs.current += ms;
    if (sitting.current) {
      sitting.current.words += words;
      sitting.current.ms += ms;
    }
  }, []);

  const stopSpeech = useCallback(() => {
    const sp = speech.current;
    speech.current = null;
    if (sp) {
      window.clearInterval(sp.tick);
      sp.utter.onend = sp.utter.onboundary = sp.utter.onerror = null;
      speechSynthesis.cancel();
    }
  }, []);

  const stop = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    stopSpeech();
    active.current = false;
    setPlaying(false);
    setBlank(false);
    stoppedAt.current = Date.now();
  }, [stopSpeech]);

  /**
   * After a frame or sentence ends at `end`: stop for the end of the book,
   * a chapter end or a rest break. Returns true if reading should carry on.
   */
  const carryOn = useCallback(
    (end: number) => {
      const halt = (at: number, it: Interrupt) => {
        idx.current = at;
        setIndex(at);
        stop();
        setInterrupt(it);
        return false;
      };
      if (end >= tokens.length) {
        // Rest on the last word, so the place reads as 100%.
        sitting.current = null;
        setSittingOn(0);
        return halt(tokens.length - 1, { kind: 'finished' });
      }
      const sit = sitting.current;
      if (sit && sit.ms >= sit.limit && tokens[end].sentenceStart) {
        sitting.current = null;
        setSittingOn(0);
        return halt(end, { kind: 'sitting', minutes: sit.minutes, words: sit.words, ms: sit.ms });
      }
      const crossing = chapterStart.indexOf(end);
      // Title pages, maps and part dividers are too short to stop for.
      if (crossing > 0 && (s.current.pauseAtChapterEnd || s.current.chapterPreview) && end - chapterStart[crossing - 1] >= SHORT_SECTION) {
        return halt(end, { kind: 'chapter-end', chapter: crossing - 1 });
      }
      const mins = s.current.breakMinutes;
      if (mins > 0 && readMs.current > mins * 60000 && tokens[end].sentenceStart) {
        readMs.current = 0;
        return halt(end, { kind: 'break' });
      }
      return true;
    },
    [tokens, chapterStart, stop],
  );

  /** Listen along: speak a sentence at a time and move the word with the voice. */
  const speakFrom = useCallback(
    (i: number) => {
      const cfg = s.current;
      // A sentence, but never across a chapter and never too long for the voice.
      const nextChapter = chapterStart.find((c) => c > i) ?? tokens.length;
      let j = i + 1;
      while (j < nextChapter && j - i < 60 && !tokens[j].sentenceStart) j++;
      const offsets: number[] = [];
      let text = '';
      for (let k = i; k < j; k++) {
        offsets.push(text.length);
        text += tokens[k].text + (tokens[k].stop >= 3 || tokens[k].lineEnd ? '\n' : ' ');
      }
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = document.documentElement.lang || 'en-GB';
      const voice = cfg.voice ? speechSynthesis.getVoices().find((v) => v.voiceURI === cfg.voice) : undefined;
      if (voice) utter.voice = voice;
      // Voices speak about 180 words a minute at rate 1, and sound wrong much past 2.
      const rate = Math.min(2, Math.max(0.6, cfg.wpm / 180));
      utter.rate = rate;
      const started = Date.now();
      let heard = false;
      const show = (k: number) => {
        const at = Math.min(j - 1, Math.max(i, k));
        if (at > idx.current || at === i) {
          idx.current = at;
          setIndex(at);
        }
      };
      const entry: { utter: SpeechSynthesisUtterance; tick?: number } = { utter };
      utter.onboundary = (e) => {
        if (e.name && e.name !== 'word') return;
        heard = true;
        window.clearInterval(entry.tick);
        let k = 0;
        while (k + 1 < offsets.length && offsets[k + 1] <= e.charIndex) k++;
        show(i + k);
      };
      utter.onend = () => {
        if (speech.current !== entry) return;
        window.clearInterval(entry.tick);
        speech.current = null;
        count(j - i, Date.now() - started);
        const next = after(j);
        if (!carryOn(next)) return;
        idx.current = next;
        setIndex(next);
        speakFrom(next);
      };
      utter.onerror = (e) => {
        if (speech.current !== entry || e.error === 'interrupted' || e.error === 'canceled') return;
        // The device couldn't speak: carry on silently rather than stall.
        window.clearInterval(entry.tick);
        speech.current = null;
        setSpeechFailed(Date.now());
        tickRef.current();
      };
      // Some voices never report word boundaries: then move at the voice's pace.
      const perWord = 60000 / (rate * 180);
      entry.tick = window.setInterval(() => {
        if (!heard && Date.now() - started > 400) show(idx.current + 1);
      }, perWord);
      speech.current = entry;
      show(i);
      speechSynthesis.speak(utter);
    },
    [tokens, chapterStart, carryOn, count, after],
  );

  const listening = () => s.current.listen && typeof speechSynthesis !== 'undefined';

  const tick = useCallback(() => {
    const i = idx.current;
    const end = chunkEnd(i);
    const cfg = s.current;
    const beat = !!labels?.[i];
    let delay = beat ? LABEL_BEAT_MS : frameDelay(tokens, i, end, cfg, rare.current);
    if (!beat && cfg.rampUp && ramp.current < 10) {
      delay /= 0.55 + 0.045 * ramp.current;
      ramp.current++;
    }
    timer.current = window.setTimeout(() => {
      count(end - i, delay);
      const next = after(end);
      if (!carryOn(next)) return;
      idx.current = next;
      setIndex(next);
      // A blink after a sentence: the place moves on, but the stage stays empty for a moment.
      const gap = !beat && blinkAfter(tokens[end - 1], s.current) ? blinkGapMs(s.current.wpm) : 0;
      if (!gap) return tick();
      setBlank(true);
      timer.current = window.setTimeout(() => {
        count(0, gap);
        setBlank(false);
        tick();
      }, gap);
    }, delay);
  }, [chunkEnd, tokens, carryOn, count, after, labels]);

  tickRef.current = tick;
  const run = useCallback(() => (listening() ? speakFrom(idx.current) : tick()), [speakFrom, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const play = useCallback(() => {
    if (active.current || !tokens.length) return;
    let i = idx.current;
    // At the very end: show the end rather than starting the book again over the saved place.
    if (i >= tokens.length - 1 && tokens.length > 1) {
      setInterrupt({ kind: 'finished' });
      return;
    }
    setInterrupt(null);
    // Step back a few words so the thread of the sentence is picked up again.
    const back = s.current.autoRewind;
    if (back > 0 && i > 0) {
      const floor = Math.max(sentenceStartBefore(tokens, i), chapterStart.filter((c) => c <= i).pop() ?? 0);
      i = Math.max(floor, i - back);
    }
    idx.current = i;
    setIndex(i);
    ramp.current = 0;
    // A long pause is a rest: the rest reminder counts from here.
    if (stoppedAt.current && Date.now() - stoppedAt.current > REST_MS) readMs.current = 0;
    active.current = true;
    setPlaying(true);
    run();
  }, [tokens, chapterStart, run]);

  const toggle = useCallback(() => (active.current ? stop() : play()), [play, stop]);

  const seek = useCallback(
    (i: number, keepPlaying = false) => {
      const was = active.current;
      window.clearTimeout(timer.current);
      timer.current = undefined;
      stopSpeech();
      const clamped = Math.max(0, Math.min(tokens.length - 1, i));
      idx.current = clamped;
      setIndex(clamped);
      setBlank(false);
      setInterrupt(null);
      if (was && keepPlaying) {
        ramp.current = 4;
        run();
      } else {
        active.current = false;
        setPlaying(false);
      }
    },
    [tokens.length, run, stopSpeech],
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

  // Past the first or last chapter there is nowhere to go: stay put.
  const goChapter = useCallback((c: number) => (c >= 0 && c < chapterStart.length ? seek(chapterStart[c]) : undefined), [chapterStart, seek]);

  const setSkim = useCallback((on: boolean) => {
    skimRef.current = on;
    setSkimState(on);
  }, []);

  /**
   * Read for a set time, counting only time while words move. `minutes` 0 ends the sitting.
   * `more` carries on from a sitting that just ended ("Five more minutes").
   */
  const startSitting = useCallback((minutes: number, more?: { minutes: number; words: number; ms: number }) => {
    sitting.current = !minutes
      ? null
      : more
        ? { minutes: more.minutes + minutes, limit: more.ms + minutes * 60000, ms: more.ms, words: more.words }
        : { minutes, limit: minutes * 60000, ms: 0, words: 0 };
    setSittingOn(sitting.current?.limit ?? 0);
  }, []);
  const sittingLeft = useCallback(() => (sitting.current ? Math.max(0, sitting.current.limit - sitting.current.ms) : null), []);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      stopSpeech();
    },
    [stopSpeech],
  );

  // Switching the voice on or off mid-read restarts from the current word.
  const wasListening = useRef(settings.listen);
  useEffect(() => {
    if (wasListening.current === settings.listen) return;
    wasListening.current = settings.listen;
    if (!active.current) return;
    window.clearTimeout(timer.current);
    timer.current = undefined;
    stopSpeech();
    setBlank(false);
    run();
  }, [settings.listen, run, stopSpeech]);

  // Keep the screen awake while reading.
  // The browser drops the lock when the page is hidden (listening carries on), so ask again on return.
  // A lock that arrives after reading stopped is let go at once.
  useEffect(() => {
    if (!playing || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    let done = false;
    const ask = () => {
      if (done || document.hidden || (lock && !lock.released)) return;
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (done) void l.release().catch(() => {});
          else lock = l;
        })
        .catch(() => {});
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release().catch(() => {});
    };
  }, [playing]);

  const takeStats = useCallback(() => {
    const out = { ...stats.current };
    stats.current = { words: 0, ms: 0 };
    return out;
  }, []);

  return {
    index,
    playing,
    /** The stage is blank for a blink between sentences. */
    blank: playing && blank,
    interrupt,
    setInterrupt,
    play,
    stop,
    toggle,
    seek,
    prevSentence,
    nextSentence,
    step,
    chapterOf,
    goChapter,
    chunkEnd,
    takeStats,
    speechFailed,
    skim,
    setSkim,
    sittingOn,
    startSitting,
    sittingLeft,
  };
}
