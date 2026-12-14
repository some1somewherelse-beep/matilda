/**
 * Learning a quotation by heart: cues that fade step by step, then marking a
 * typed attempt word by word against the quotation.
 */

export const STEPS = ['Read it through', 'Every other word cut to its first letter', 'First letters only', 'Type it from memory'] as const;

export interface CuePart {
  text: string;
  /** Shortened to its first letter. */
  cut: boolean;
}

/** First letter of a word, keeping punctuation around it: "“Badly," → "“B,". */
function initial(w: string): string {
  const m = w.match(/^([^\p{L}\p{N}]*)([\p{L}\p{N}])[\p{L}\p{N}'’-]*(.*)$/u);
  return m ? `${m[1]}${m[2]}${m[3].replace(/[\p{L}\p{N}]/gu, '')}` : w;
}

/** The quotation as shown at a step: 0 whole, 1 every other word cut, 2 first letters only. Spacing and line breaks are kept. */
export function cue(text: string, step: number): CuePart[] {
  let n = 0;
  return text.split(/(\s+)/).map((t) => {
    if (!t || /^\s+$/.test(t) || !/[\p{L}\p{N}]/u.test(t)) return { text: t, cut: false };
    const i = n++;
    const cut = step >= 2 || (step === 1 && i % 2 === 1);
    return cut ? { text: initial(t), cut: true } : { text: t, cut: false };
  });
}

const norm = (w: string) =>
  w
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, '')
    .replace(/^'+|'+$/g, '');

/** Words for comparison: case, punctuation and dashes don't count. */
export const recallWords = (s: string) =>
  s
    .split(/[\s—–-]+/)
    .map((w) => ({ raw: w, n: norm(w) }))
    .filter((w) => w.n);

export interface Mark {
  kind: 'right' | 'missing' | 'wrong' | 'extra';
  /** The word from the quotation (right, missing, wrong). */
  want?: string;
  /** The word typed (right, wrong, extra). */
  got?: string;
}

/**
 * Mark an attempt against the quotation with a longest-common-subsequence alignment:
 * matched words are right; between matches, typed words stand in for wanted words as
 * wrong, and whatever is left over is missing (not typed) or extra (typed, not in the quote).
 */
export function markAttempt(target: string, attempt: string): Mark[] {
  const a = recallWords(target);
  const b = recallWords(attempt);
  const m = a.length;
  const n = b.length;
  const L: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = a[i].n === b[j].n ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: Mark[] = [];
  let gapA: string[] = [];
  let gapB: string[] = [];
  const flush = () => {
    const k = Math.min(gapA.length, gapB.length);
    for (let x = 0; x < k; x++) out.push({ kind: 'wrong', want: gapA[x], got: gapB[x] });
    for (let x = k; x < gapA.length; x++) out.push({ kind: 'missing', want: gapA[x] });
    for (let x = k; x < gapB.length; x++) out.push({ kind: 'extra', got: gapB[x] });
    gapA = [];
    gapB = [];
  };
  let i = 0;
  let j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && a[i].n === b[j].n) {
      flush();
      out.push({ kind: 'right', want: a[i].raw, got: b[j].raw });
      i++;
      j++;
    } else if (j < n && (i === m || L[i][j + 1] >= L[i + 1][j])) gapB.push(b[j++].raw);
    else gapA.push(a[i++].raw);
  }
  flush();
  return out;
}

/** Score out of 100: words right, less anything typed that isn't in the quotation. */
export function recallScore(marks: Mark[]): { right: number; total: number; score: number; perfect: boolean } {
  const right = marks.filter((x) => x.kind === 'right').length;
  const total = marks.filter((x) => x.kind !== 'extra').length;
  const extra = marks.filter((x) => x.kind === 'extra').length;
  const score = total ? Math.max(0, Math.round(((right - extra) / total) * 100)) : 0;
  return { right, total, score, perfect: total > 0 && right === total && extra === 0 };
}
