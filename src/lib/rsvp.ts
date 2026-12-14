import type { Chapter, Settings, Stop, Token } from './types';

export interface Tokenized {
  tokens: Token[];
  /** First token index of each chapter. */
  chapterStart: number[];
  /** First token index of each global paragraph. */
  paraStart: number[];
  /** Paragraph texts in global order, with their chapter. */
  paras: { text: string; chapter: number; verse: boolean; heading: boolean; page?: string }[];
}

const CLAUSE = /[,;:–—)\]]["'’”»)]*$|[-–—]{2}$/;
const SENTENCE = /[.!?…]["'’”»)\]]*$/;
// Abbreviations that end with a full stop but don't end the sentence.
const ABBREV = /^(mr|mrs|ms|dr|st|prof|sr|jr|vs|etc|e\.g|i\.e|cf|vol|no|ch|pp|p|fig|mt|rev|gen|col|capt|lt|sgt|hon|esq)\.$/i;

export function tokenize(chapters: Chapter[]): Tokenized {
  const tokens: Token[] = [];
  const chapterStart: number[] = [];
  const paraStart: number[] = [];
  const paras: Tokenized['paras'] = [];
  chapters.forEach((ch, c) => {
    chapterStart.push(tokens.length);
    for (const p of ch.paras) {
      const pi = paras.length;
      paras.push({ text: p.text, chapter: c, verse: !!p.verse, heading: !!p.heading, page: p.page });
      paraStart.push(tokens.length);
      const lines = p.text.split('\n');
      let sentenceStart = true;
      lines.forEach((line, li) => {
        const words = line.split(/\s+/).filter(Boolean);
        words.forEach((w, wi) => {
          let stop: Stop = 0;
          if (SENTENCE.test(w) && !ABBREV.test(w)) stop = 2;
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

/** How many times longer than a plain word this token stays on screen. */
export function weight(t: Token, pauseStrength: number): number {
  const core = t.text.replace(/[^\p{L}\p{N}]/gu, '');
  let m = 1;
  if (core.length > 7) m += Math.min(0.8, (core.length - 7) * 0.12);
  if (/\d/.test(core)) m += 0.3;
  // Capitalised words mid-sentence are usually names: give them a beat.
  if (!t.sentenceStart && /^\p{Lu}/u.test(core) && core.length > 1) m += 0.15;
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

export function frameDelay(tokens: Token[], start: number, end: number, s: Pick<Settings, 'wpm' | 'pauseStrength'>): number {
  const base = 60000 / s.wpm;
  let total = 0;
  for (let i = start; i < end; i++) total += base * weight(tokens[i], s.pauseStrength);
  // Chunks read slightly faster per word than single words.
  if (end - start > 1) total *= 0.92;
  return total;
}

/** Estimated reading time in ms for a span of tokens. */
export function estimateMs(tokens: Token[], from: number, to: number, s: Pick<Settings, 'wpm' | 'pauseStrength'>): number {
  const base = 60000 / s.wpm;
  let total = 0;
  for (let i = from; i < to; i++) total += base * weight(tokens[i], s.pauseStrength);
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
export function weightPrefix(tokens: Token[], pauseStrength: number): Float64Array {
  const out = new Float64Array(tokens.length + 1);
  for (let i = 0; i < tokens.length; i++) out[i + 1] = out[i] + weight(tokens[i], pauseStrength);
  return out;
}

export const spanMs = (prefix: Float64Array, from: number, to: number, wpm: number) =>
  ((prefix[Math.min(to, prefix.length - 1)] - prefix[Math.max(0, from)]) * 60000) / wpm;

/** A chapter's plain text, paragraphs separated by blank lines. */
export const chapterText = (c: Chapter) => c.paras.map((p) => p.text).join('\n\n');
