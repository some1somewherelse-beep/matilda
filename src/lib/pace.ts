import type { Settings, Token } from './types';
import type { Pace, Tokenized } from './rsvp';
import { nameCore } from './mentions';
import { MIN_BOOK_WORDS, family, roots } from './preview';

/**
 * Pace: small timing touches on top of the word weights in lib/rsvp.ts.
 * Rare words get a little longer; a blink gap can follow each sentence.
 */

/** Extra share of a word's own time for a word rare in this book. */
export const RARE_EXTRA = 0.35;
/** Rare words are slowed on this many of their first appearances. */
const RARE_TIMES = 2;
/** Used at most this often in the whole book to count as rare. */
const RARE_MAX_USES = 2;

// Speech and asides start with a capital after a quotation mark or a dash.
const OPENS = /^[“"‘'«([—–-]/;

/** Where a capital letter is expected anyway: a sentence start, a verse or broken line start, after a quotation mark or a colon. */
function capitalExpected(tokens: Token[], i: number, verse: boolean): boolean {
  const t = tokens[i];
  const prev = tokens[i - 1];
  if (t.sentenceStart || !prev || OPENS.test(t.text) || /[:;]$/.test(prev.text)) return true;
  return prev.para !== t.para || (verse && prev.lineEnd);
}

const cache = new WeakMap<Token[], Float32Array | null>();

/**
 * For each token, how much longer its word stays: 1 for most, 1 + RARE_EXTRA on the first
 * two appearances of a word rare in this book. Rare means six letters or more, used at most
 * twice in a book of 15,000 words or more, never capitalised mid-sentence (so not a name),
 * and not an everyday word in disguise (its family, or a word it's built from, is common
 * here), the same test as the chapter preview's rare words. Null when nothing is slowed.
 */
export function rareWords(tk: Pick<Tokenized, 'tokens' | 'paras'>): Float32Array | null {
  const { tokens, paras } = tk;
  const hit = cache.get(tokens);
  if (hit !== undefined) return hit;
  let out: Float32Array | null = null;
  if (tokens.length >= MIN_BOOK_WORDS) {
    const lower = new Map<string, number>();
    const fam = new Map<string, number>();
    const named = new Set<string>();
    const cores: (string | null)[] = new Array(tokens.length).fill(null);
    tokens.forEach((t, i) => {
      const para = paras[t.para];
      if (para?.heading) return;
      const c = nameCore(t.text);
      if (!c) return;
      const l = c.toLowerCase();
      lower.set(l, (lower.get(l) ?? 0) + 1);
      const f = family(l);
      fam.set(f, (fam.get(f) ?? 0) + 1);
      if (/^\p{Lu}/u.test(c) && !capitalExpected(tokens, i, !!para?.verse)) named.add(l);
      // Plain letters only (no digits, hyphens or apostrophes), in lower case or with a capital where one is expected.
      if (/^\p{Ll}{6,}$/u.test(c) || (/^\p{Lu}\p{Ll}{5,}$/u.test(c) && capitalExpected(tokens, i, !!para?.verse))) cores[i] = l;
    });
    const rare = new Map<string, boolean>();
    const isRare = (l: string) => {
      let r = rare.get(l);
      if (r === undefined) {
        r = (lower.get(l) ?? 0) <= RARE_MAX_USES && !named.has(l) && ![l, ...roots(l)].some((w) => (fam.get(family(w)) ?? 0) > RARE_MAX_USES);
        rare.set(l, r);
      }
      return r;
    };
    const seen = new Map<string, number>();
    cores.forEach((l, i) => {
      if (!l || !isRare(l)) return;
      const n = (seen.get(l) ?? 0) + 1;
      seen.set(l, n);
      if (n > RARE_TIMES) return;
      out ??= new Float32Array(tokens.length).fill(1);
      out[i] = 1 + RARE_EXTRA;
    });
  }
  cache.set(tokens, out);
  return out;
}

/** The blank after a sentence: about 90 ms at 300 wpm, shorter as the speed goes up, never under 40 ms. */
export const blinkGapMs = (wpm: number) => Math.max(40, Math.round(27000 / Math.max(1, wpm)));

/** The same blank in plain-word units, for the weight prefix. */
export const blinkGapUnits = (wpm: number) => (blinkGapMs(wpm) * wpm) / 60000;

/** Whether a blink gap follows the frame ending at token `last`. Not in guided page mode, where the eyes are free. */
export const blinkAfter = (t: Token | undefined, s: Pick<Settings, 'blinkGap' | 'pageMode'>) => !!t && s.blinkGap && !s.pageMode && t.stop >= 2;

/** The pace extras for this book and these settings, for weightPrefix and estimateMs. */
export function paceFor(tk: Pick<Tokenized, 'tokens' | 'paras'>, s: Pick<Settings, 'rareWordPause' | 'blinkGap' | 'pageMode' | 'wpm'>): Pace {
  return { mult: s.rareWordPause ? rareWords(tk) : null, gap: s.blinkGap && !s.pageMode ? blinkGapUnits(s.wpm) : 0 };
}
