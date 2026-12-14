import type { Chapter, ParaNote, Settings, Stop, Token } from './types';

export interface Tokenized {
  tokens: Token[];
  /** First token index of each chapter. */
  chapterStart: number[];
  /** First token index of each global paragraph. */
  paraStart: number[];
  /** Paragraph texts in global order, with their chapter. */
  paras: { text: string; chapter: number; verse: boolean; heading: boolean; page?: string; notes?: ParaNote[] }[];
}

const CLAUSE = /[,;:–—)\]]["'’”»)]*$|[-–—]{2}$/;
const SENTENCE = /[.!?…]["'’”»)\]]*$/;
// Abbreviations that end with a full stop but don't end the sentence.
const ABBREV = /^(mr|mrs|ms|dr|st|prof|sr|jr|vs|etc|e\.g|i\.e|cf|vol|ch|fig|mt|rev|gen|col|capt|lt|sgt|hon|esq)\.$/i;
// "No. 5", "p. 12": abbreviations only when a number follows; "She said no." ends a sentence.
const NUMBER_ABBREV = /^\(?(no|nos|p|pp)\.$/i;
function numberAbbrev(w: string, next = ''): boolean {
  const m = NUMBER_ABBREV.exec(w);
  if (!m) return false;
  if (/^\(?\d/.test(next)) return true;
  // Pages can be roman numerals ("p. xiv"), but "no. I" is a sentence end.
  return /^p/i.test(m[1]) && /^[ivxlc]+[.,;:)]*$/.test(next);
}

export function tokenize(chapters: Chapter[]): Tokenized {
  const tokens: Token[] = [];
  const chapterStart: number[] = [];
  const paraStart: number[] = [];
  const paras: Tokenized['paras'] = [];
  chapters.forEach((ch, c) => {
    chapterStart.push(tokens.length);
    for (const p of ch.paras) {
      const pi = paras.length;
      paras.push({ text: p.text, chapter: c, verse: !!p.verse, heading: !!p.heading, page: p.page, ...(p.notes?.length ? { notes: p.notes } : {}) });
      paraStart.push(tokens.length);
      const lines = p.text.split('\n');
      let sentenceStart = true;
      lines.forEach((line, li) => {
        const words = line.split(/\s+/).filter(Boolean);
        words.forEach((w, wi) => {
          let stop: Stop = 0;
          if (SENTENCE.test(w) && !ABBREV.test(w) && !numberAbbrev(w, words[wi + 1] ?? lines[li + 1]?.split(/\s+/).find(Boolean))) stop = 2;
          else if (CLAUSE.test(w)) stop = 1;
          const lastInLine = wi === words.length - 1;
          const lastInPara = lastInLine && li === lines.length - 1;
          if (lastInPara) stop = p.heading ? 4 : 3;
          tokens.push({
            text: w,
            chapter: c,
            para: pi,
            stop,
            lineEnd: lastInLine && !lastInPara && (!!p.verse || line.length < 50),
            sentenceStart,
            page: p.linePages?.[li] ?? p.page,
            line: p.lineNos?.[li],
          });
          sentenceStart = stop >= 2;
        });
      });
    }
  });
  return { tokens, chapterStart, paraStart, paras };
}

/** Optimal recognition point: the letter the eye should land on. */
export function pivotIndex(word: string): number {
  const lead = word.match(/^[^\p{L}\p{N}]*/u)?.[0].length ?? 0;
  const core = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  const n = core.length;
  let i = 0;
  if (n <= 1) i = 0;
  else if (n <= 5) i = 1;
  else if (n <= 9) i = 2;
  else if (n <= 13) i = 3;
  else i = 4;
  return Math.min(word.length - 1, lead + i);
}

export function splitAtPivot(word: string): [string, string, string] {
  const i = pivotIndex(word);
  return [word.slice(0, i), word.charAt(i), word.slice(i + 1)];
}

/**
 * Per-book timing extras on top of weight(): `mult` scales a token's own time (not its pause),
 * as lib/pace.ts does for rare words; `gap` is a blank, in plain-word units, after each sentence end.
 */
export interface Pace {
  mult?: ArrayLike<number> | null;
  gap?: number;
  /** Play mode: speaker labels as in lib/drama.ts (1 first word, 2 later words), which pass as one short beat. */
  labels?: ArrayLike<number> | null;
  /** That beat in plain-word units (LABEL_BEAT_MS at the reading speed). */
  labelUnits?: number;
}

/** How many times longer than a plain word this token stays on screen. `mult` scales the word's own time, not its pause. */
export function weight(t: Token, pauseStrength: number, mult = 1): number {
  const core = t.text.replace(/[^\p{L}\p{N}]/gu, '');
  let m = 1;
  if (core.length > 7) m += Math.min(0.8, (core.length - 7) * 0.12);
  if (/\d/.test(core)) m += 0.3;
  // Capitalised words mid-sentence are usually names: give them a beat.
  if (!t.sentenceStart && /^\p{Lu}/u.test(core) && core.length > 1) m += 0.15;
  m *= mult;
  const k = pauseStrength;
  const extra = [0, 0.7, 1.4, 2.2, 2.6][t.stop] ?? 0;
  m += extra * k;
  if (t.lineEnd && t.stop < 2) m += 0.6 * k;
  return m;
}

/** Group up to `chunk` words into one flash, never across a pause. */
export function frameEnd(tokens: Token[], start: number, chunk: number, isHeading?: (para: number) => boolean): number {
  // A short heading ("BOOK 1", "Chapter IV") shows whole, so it reads as a title rather than stray words.
  const para = tokens[start]?.para;
  if (isHeading?.(para) && (start === 0 || tokens[start - 1].para !== para)) {
    let e = start;
    while (e < tokens.length && tokens[e].para === para) e++;
    const len = tokens.slice(start, e).reduce((a, t) => a + t.text.length + 1, 0);
    if (e - start > 1 && e - start <= 4 && len <= 24) return e;
  }
  let end = start + 1;
  while (end - start < chunk && end < tokens.length) {
    const prev = tokens[end - 1];
    if (prev.stop > 0 || prev.lineEnd || tokens[end].para !== prev.para) break;
    // Keep chunks short enough to take in at a glance.
    const len = tokens.slice(start, end + 1).reduce((a, t) => a + t.text.length + 1, 0);
    if (len > 18) break;
    end++;
  }
  return end;
}

// Small words that lean on the word after them: a frame never ends on one when it can help it.
const FUNCTION_WORDS = new Set(
  (
    'a an the this that these those my your his her its our their whose which what some any no every each either neither ' +
    'of to in on at by for from with into onto upon over under about above below across after against along among around ' +
    'before behind beneath beside besides between beyond during except inside near off outside since through throughout ' +
    'till toward towards until unto within without via per than as like ' +
    'and but or nor yet so if though although because unless whether while whilst when where whereas once lest ' +
    'i he she we they who ' +
    'is am are was were be been being has have had do does did will would shall should can could may might must ' +
    'not very too more most less such quite rather thy thine thee ye o’er ’tis'
  ).split(' '),
);
// Where a phrase can start: a frame that already holds a content word breaks before one of these.
const PHRASE_STARTS = new Set(
  (
    'of to in on at by for from with into onto upon over under about above below across after against along among around ' +
    'before behind beneath beside besides between beyond during except inside near outside since through throughout till ' +
    'toward towards until unto within without and but or nor yet so if though although because unless whether while whilst ' +
    'when where whereas lest than'
  ).split(' '),
);
const bare = (w: string) =>
  w
    .toLowerCase()
    .replace(/^[^\p{L}]+|[^\p{L}’']+$/gu, '')
    .replace(/'/g, '’');
export const isFunctionWord = (w: string) => FUNCTION_WORDS.has(bare(w));

/**
 * Like frameEnd, but cuts frames at phrase boundaries: never ends a frame on a small word
 * ("the", "of", "his") when it can help it, and starts a new frame at a preposition or
 * conjunction once the frame has a word of its own. Stays inside frameEnd's limits.
 */
export function phraseEnd(tokens: Token[], start: number, chunk: number, isHeading?: (para: number) => boolean): number {
  const max = frameEnd(tokens, start, chunk, isHeading);
  if (max - start <= 1 || isHeading?.(tokens[start].para)) return max;
  let end = start + 1;
  let content = !isFunctionWord(tokens[start].text);
  while (end < max) {
    if (content && PHRASE_STARTS.has(bare(tokens[end].text))) break;
    if (!isFunctionWord(tokens[end].text)) content = true;
    end++;
  }
  // Don't leave a small word dangling at the end of the frame.
  let e = end;
  while (e - start > 1 && isFunctionWord(tokens[e - 1].text) && tokens[e - 1].stop === 0 && !tokens[e - 1].lineEnd) e--;
  return e;
}

/**
 * Skimming: after a frame that ends just before `next`, where to carry on. Headings and the
 * first sentence of each paragraph are read; the rest of the paragraph is skipped. In very
 * long paragraphs (a book of verse can be one block) a sentence is read every ~100 words.
 * Never goes past the start of the next paragraph, so never past a chapter start.
 */
export function glanceNext(book: Pick<Tokenized, 'tokens' | 'paraStart' | 'paras'>, next: number): number {
  const { tokens, paraStart, paras } = book;
  if (next <= 0 || next >= tokens.length) return next;
  const t = tokens[next];
  if (t.para !== tokens[next - 1].para || paras[t.para]?.heading || !t.sentenceStart) return next;
  const paraEnd = paraStart[t.para + 1] ?? tokens.length;
  if (paraEnd - next <= 200) return paraEnd;
  let j = Math.min(paraEnd, next + 100);
  while (j < paraEnd && !tokens[j].sentenceStart) j++;
  return j;
}

/** Reading time from `from` to `to` when skimming: only the words that are shown count. */
export function skimMs(book: Pick<Tokenized, 'tokens' | 'paraStart' | 'paras'>, prefix: Float64Array, from: number, to: number, wpm: number): number {
  const { tokens } = book;
  let total = 0;
  let i = from;
  while (i < to) {
    let e = i + 1;
    while (e < to && !tokens[e].sentenceStart && tokens[e].para === tokens[i].para) e++;
    total += spanMs(prefix, i, e, wpm);
    i = e >= to ? to : Math.max(e, glanceNext(book, e));
  }
  return total;
}

/**
 * The speed needed to read text that takes `ms` at `wpm` within `minutes`, with a little
 * headroom, rounded up to 10 and kept between 200 and 1000. `fits` is false when even
 * 1000 words a minute is too slow.
 */
export function speedFor(ms: number, wpm: number, minutes: number): { wpm: number; fits: boolean } {
  const needed = ((ms * wpm) / (minutes * 60000)) * 1.05;
  const rounded = Math.ceil(needed / 10) * 10;
  return { wpm: Math.max(200, Math.min(1000, rounded)), fits: rounded <= 1000 };
}

/** About `ms` of reading back from `i`, at a sentence start, never before `floor`. */
export function rewindTarget(tokens: Token[], prefix: Float64Array, i: number, ms: number, wpm: number, floor = 0): number {
  const want = prefix[Math.min(i, prefix.length - 1)] - (ms * wpm) / 60000;
  // The last index whose running weight is at or below the target.
  let lo = floor;
  let hi = Math.max(floor, i);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (prefix[mid] <= want) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(floor, sentenceStartBefore(tokens, lo));
}

/** How long a frame stays on screen. `mult` as in Pace; a blink gap after it is shown separately. */
export function frameDelay(tokens: Token[], start: number, end: number, s: Pick<Settings, 'wpm' | 'pauseStrength'>, mult?: ArrayLike<number> | null): number {
  const base = 60000 / s.wpm;
  let total = 0;
  for (let i = start; i < end; i++) total += base * weight(tokens[i], s.pauseStrength, mult?.[i] ?? 1);
  // Chunks read slightly faster per word than single words.
  if (end - start > 1) total *= 0.92;
  return total;
}

/** A token's weight with the book's pace extras: its own time, and any blink gap after it. */
const paced = (tokens: Token[], i: number, pauseStrength: number, pace?: Pace) => {
  // A speaker label is one beat, with no pause or blink after it, as the player shows it.
  const l = pace?.labels?.[i];
  if (l) return l === 1 ? (pace?.labelUnits ?? 0) : 0;
  return weight(tokens[i], pauseStrength, pace?.mult?.[i] ?? 1) + (pace?.gap && tokens[i].stop >= 2 ? pace.gap : 0);
};

/** Estimated reading time in ms for a span of tokens. */
export function estimateMs(tokens: Token[], from: number, to: number, s: Pick<Settings, 'wpm' | 'pauseStrength'>, pace?: Pace): number {
  const base = 60000 / s.wpm;
  let total = 0;
  for (let i = from; i < to; i++) total += base * paced(tokens, i, s.pauseStrength, pace);
  return total;
}

export function sentenceStartBefore(tokens: Token[], i: number): number {
  let j = Math.min(i, tokens.length - 1);
  while (j > 0 && !tokens[j].sentenceStart) j--;
  return j;
}

export function sentenceEndAfter(tokens: Token[], i: number): number {
  let j = i;
  while (j < tokens.length - 1 && tokens[j].stop < 2) j++;
  return j;
}

export function formatDuration(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Running total of word weights, so any span's reading time is one subtraction. */
export function weightPrefix(tokens: Token[], pauseStrength: number, pace?: Pace): Float64Array {
  const out = new Float64Array(tokens.length + 1);
  for (let i = 0; i < tokens.length; i++) out[i + 1] = out[i] + paced(tokens, i, pauseStrength, pace);
  return out;
}

export const spanMs = (prefix: Float64Array, from: number, to: number, wpm: number) =>
  ((prefix[Math.min(to, prefix.length - 1)] - prefix[Math.max(0, from)]) * 60000) / wpm;

/** A chapter's plain text, paragraphs separated by blank lines. */
export const chapterText = (c: Chapter) => c.paras.map((p) => p.text).join('\n\n');
