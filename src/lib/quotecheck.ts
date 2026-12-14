import type { Edition, Quote, Token } from './types';
import { quoteWords } from './locate';
import { citeAs } from './export';

// ---- Finding the quotations in an essay ----

/** A quotation found in an essay. */
export interface Quotation {
  /** The words inside the quote marks, as the essay has them. */
  text: string;
  /** Index of the opening mark in the essay. */
  start: number;
  /** Index just after the closing mark. */
  end: number;
  mark: 'double' | 'single';
}

const OPEN_BEFORE = /[\s([{—–\-/“"]/;
const CLOSE_AFTER = /[\s.,;:!?)\]}—–\-/”"…]/;
// What may follow an opening single quote.
const SINGLE_START = /[\p{L}\p{N}“"[(.…]/u;
const isBlank = (s: string) => /\n[ \t]*\n/.test(s);

/** Words in a quotation, not counting [insertions] or ellipses. */
export const wordCount = (quote: string) => parseQuotation(quote).words.length;

/**
 * Every quotation of three words or more in an essay: in “curly” or "straight" double quotes,
 * or in British ‘single’ quotes. An opening single quote must follow a space, bracket or dash
 * and a closing one must come before a space or punctuation, so apostrophes (don’t, Dickens’)
 * aren’t taken for quote marks. Quotes inside quotes stay part of the outer quotation.
 * A quotation never runs over a blank line.
 */
export function findQuotations(essay: string): Quotation[] {
  const out: Quotation[] = [];
  const n = essay.length;
  const prevOk = (i: number) => i === 0 || OPEN_BEFORE.test(essay[i - 1]);
  const nextOk = (i: number) => i + 1 >= n || CLOSE_AFTER.test(essay[i + 1]);
  let i = 0;
  while (i < n) {
    const c = essay[i];
    let close = -1;
    let mark: Quotation['mark'] = 'double';
    if (c === '“') {
      close = essay.indexOf('”', i + 1);
    } else if (c === '"' && prevOk(i) && i + 1 < n && !/\s/.test(essay[i + 1])) {
      close = essay.indexOf('"', i + 1);
    } else if ((c === '‘' || c === "'") && prevOk(i) && i + 1 < n && SINGLE_START.test(essay[i + 1])) {
      mark = 'single';
      close = singleClose(essay, i, c === '‘' ? '’' : "'", nextOk);
    }
    if (close > i && !isBlank(essay.slice(i, close))) {
      const text = essay.slice(i + 1, close);
      if (wordCount(text) >= 3) out.push({ text, start: i, end: close + 1, mark });
      i = close + 1;
      continue;
    }
    i++;
  }
  return out;
}

/**
 * Where a single quotation opened at `open` closes. A closing mark straight after an "s" and
 * before a word looks like a possessive (the Bennets’ house), so a later closing mark in the same
 * paragraph is preferred; it is used only if nothing better comes before the next opening quote.
 */
function singleClose(essay: string, open: number, mark: string, nextOk: (i: number) => boolean): number {
  const opener = mark === '’' ? '‘' : "'";
  let fallback = -1;
  for (let j = open + 1; j < essay.length; j++) {
    const c = essay[j];
    if (c === '\n' && /^\n[ \t]*\n/.test(essay.slice(j))) break;
    // The next quotation opens (‘poor fools’ because they ‘ate…’): the s’ before it closed this one.
    if (fallback >= 0 && c === opener && OPEN_BEFORE.test(essay[j - 1]) && SINGLE_START.test(essay[j + 1] ?? '')) break;
    if (c !== mark || /\s/.test(essay[j - 1]) || !nextOk(j)) continue;
    const possessive = /s/i.test(essay[j - 1]) && /^\s+\p{L}/u.test(essay.slice(j + 1, j + 4));
    if (!possessive) return j;
    if (fallback < 0) fallback = j;
  }
  return fallback;
}

// ---- Reading a quotation: words, ellipses and [insertions] ----

/** Something left out of a quotation: an ellipsis, or the reader’s own words in square brackets. */
export interface Gap {
  kind: 'ellipsis' | 'insert';
  /** How many of the book’s words it may stand for. */
  min: number;
  max: number;
  /** As the essay writes it: "…" or "[she]". */
  text: string;
}

export interface ParsedQuotation {
  /** Normalised words, the same way lib/locate.ts normalises them. */
  words: string[];
  /** The same words as the essay spells them. */
  raw: string[];
  /** gaps[i]: what was left out after word i. */
  gaps: (Gap | undefined)[];
}

/** How many words an ellipsis may skip. */
export const ELLIPSIS_SPAN = 300;
/** How many words a bracketed insertion may stand for. */
export const INSERT_SPAN = 3;

const ELLIPSIS = /^\s*(?:…|\.\s?\.\s?\.)\s*$/;
const PIECES = /(\[[^\]\n]*\]|…|\.\s?\.\s?\.)/;

/** The essay's spelling of each word, matching quoteWords() one for one. */
const rawWords = (s: string) =>
  s
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean);

export function parseQuotation(quote: string): ParsedQuotation {
  // Brackets inside a word only change a letter or an ending: "[T]he", "walk[ed]".
  const unwrapped = quote.replace(/(?<=\p{L})\[([\p{L}']{1,12})\]|\[([\p{L}']{1,12})\](?=\p{L})/gu, (_m, a, b) => a ?? b);
  const words: string[] = [];
  const raw: string[] = [];
  const gaps: (Gap | undefined)[] = [];
  let pending: Gap | undefined;
  for (const piece of unwrapped.split(PIECES)) {
    if (!piece) continue;
    let gap: Gap | undefined;
    if (ELLIPSIS.test(piece)) gap = { kind: 'ellipsis', min: 0, max: ELLIPSIS_SPAN, text: '…' };
    else if (piece.startsWith('[') && piece.endsWith(']')) {
      const inside = piece.slice(1, -1);
      if (ELLIPSIS.test(inside)) gap = { kind: 'ellipsis', min: 0, max: ELLIPSIS_SPAN, text: '[…]' };
      else if (/^\s*sic\.?\s*$/i.test(inside) || !inside.trim()) continue;
      else gap = { kind: 'insert', min: 0, max: INSERT_SPAN, text: piece };
    }
    if (gap) {
      pending = pending
        ? {
            kind: pending.kind === 'ellipsis' || gap.kind === 'ellipsis' ? 'ellipsis' : 'insert',
            min: 0,
            max: pending.max + gap.max,
            text: `${pending.text} ${gap.text}`,
          }
        : gap;
      continue;
    }
    const ws = quoteWords(piece);
    const rs = rawWords(piece);
    if (!ws.length) continue;
    if (pending && words.length) gaps[words.length - 1] = pending;
    pending = undefined;
    ws.forEach((w, k) => {
      words.push(w);
      raw.push(rs.length === ws.length ? rs[k] : w);
      gaps.push(undefined);
    });
  }
  return { words, raw, gaps };
}

// ---- The book, indexed once ----

export interface BookIndex {
  tokens: Token[];
  /** Every normalised word of the book, in order. */
  words: string[];
  /** The token each word came from. */
  tok: number[];
  /** The first word of each token, or -1 for a token with no words (a lone dash). */
  firstWord: number[];
  /** Where each word occurs. */
  pos: Map<string, number[]>;
}

/** Normalised words → positions, built once per book. */
export function indexBook(tokens: Token[]): BookIndex {
  const words: string[] = [];
  const tok: number[] = [];
  const firstWord: number[] = [];
  const pos = new Map<string, number[]>();
  tokens.forEach((t, i) => {
    const ws = quoteWords(t.text);
    firstWord.push(ws.length ? words.length : -1);
    for (const w of ws) {
      let l = pos.get(w);
      if (!l) pos.set(w, (l = []));
      l.push(words.length);
      words.push(w);
      tok.push(i);
    }
  });
  return { tokens, words, tok, firstWord, pos };
}

// ---- Checking one quotation ----

/** One step of lining a quotation up with the book. */
export interface Step {
  /** same: the words agree; near: a small spelling difference; sub: a different word;
   * extra: a book word the essay leaves out; missing: an essay word the book doesn’t have;
   * skip: a book word left out at an ellipsis or [insertion]. */
  k: 'same' | 'near' | 'sub' | 'extra' | 'missing' | 'skip';
  /** Index of the book word, when there is one. */
  b?: number;
  /** Index of the quotation word, when there is one. */
  q?: number;
  gap?: Gap;
}

export interface QuoteCheck {
  status: 'exact' | 'close' | 'missing';
  /** 1 for word for word; 0.7 or more counts as close. */
  score: number;
  /** First and last token of the passage in the book. */
  start?: number;
  end?: number;
  steps?: Step[];
}

/** The lowest score that still counts as the same passage. */
export const CLOSE_ENOUGH = 0.7;

interface Run {
  /** Index of the run's first word in the quotation. */
  from: number;
  words: string[];
}

function runsOf(p: ParsedQuotation): { runs: Run[]; between: Gap[] } {
  const runs: Run[] = [];
  const between: Gap[] = [];
  let cur: Run = { from: 0, words: [] };
  p.words.forEach((w, i) => {
    cur.words.push(w);
    const g = p.gaps[i];
    if (g && i < p.words.length - 1) {
      runs.push(cur);
      between.push(g);
      cur = { from: i + 1, words: [] };
    }
  });
  if (cur.words.length) runs.push(cur);
  return { runs, between };
}

const runAt = (idx: BookIndex, r: Run, at: number) => {
  if (at < 0 || at + r.words.length > idx.words.length) return false;
  for (let j = 0; j < r.words.length; j++) if (idx.words[at + j] !== r.words[j]) return false;
  return true;
};

/** Word for word: anchored on the rarest word, with ellipses and insertions allowed for. */
function exactMatch(idx: BookIndex, p: ParsedQuotation): Step[] | null {
  let rare = -1;
  let fewest = Infinity;
  for (let i = 0; i < p.words.length; i++) {
    const c = idx.pos.get(p.words[i])?.length ?? 0;
    if (!c) return null;
    if (c < fewest) [rare, fewest] = [i, c];
  }
  if (rare < 0) return null;
  const { runs, between } = runsOf(p);
  const home = runs.findIndex((r) => rare >= r.from && rare < r.from + r.words.length);
  for (const at of idx.pos.get(p.words[rare])!.slice(0, 20000)) {
    const placed: number[] = [];
    placed[home] = at - (rare - runs[home].from);
    if (!runAt(idx, runs[home], placed[home])) continue;
    let ok = true;
    for (let r = home + 1; r < runs.length && ok; r++) {
      const after = placed[r - 1] + runs[r - 1].words.length;
      ok = false;
      for (let s = after + between[r - 1].min; s <= after + between[r - 1].max; s++)
        if (runAt(idx, runs[r], s)) {
          placed[r] = s;
          ok = true;
          break;
        }
    }
    for (let r = home - 1; r >= 0 && ok; r--) {
      const before = placed[r + 1] - runs[r].words.length;
      ok = false;
      for (let s = before - between[r].min; s >= before - between[r].max; s--)
        if (runAt(idx, runs[r], s)) {
          placed[r] = s;
          ok = true;
          break;
        }
    }
    if (!ok) continue;
    const steps: Step[] = [];
    runs.forEach((r, ri) => {
      r.words.forEach((_w, j) => steps.push({ k: 'same', b: placed[ri] + j, q: r.from + j }));
      if (ri < runs.length - 1) {
        const gap = between[ri];
        for (let b = placed[ri] + r.words.length; b < placed[ri + 1]; b++) steps.push({ k: 'skip', b, gap });
      }
    });
    return steps;
  }
  return null;
}

/** Character edit distance, stopping early once it passes `cap`. */
function charDistance(a: string, b: string, cap: number): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Spelling variants and small slips (colour/color, honour/honor, acknowledged/acknowledge) cost half a word. */
function nearly(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) < 4) return false;
  return charDistance(a, b, b.length >= 8 ? 2 : 1) <= (b.length >= 8 ? 2 : 1);
}

const subCost = (a: string, b: string) => (a === b ? 0 : nearly(a, b) ? 0.5 : 1);

/**
 * Word-level edit distance between the quotation and a stretch of the book: the quotation must be
 * used in full, the book stretch may start and end anywhere. Book words left out at an ellipsis
 * cost nothing; at an [insertion], up to three cost nothing.
 */
function align(idx: BookIndex, p: ParsedQuotation, lo: number, hi: number): { cost: number; steps: Step[] } | null {
  const q = p.words;
  const m = q.length;
  const n = hi - lo;
  if (n <= 0) return null;
  const W = n + 1;
  const D = new Float32Array((m + 1) * W);
  const base = new Float32Array((m + 1) * W);
  // Pointers: 0 start, 1 diagonal, 2 missing (up), 3 extra (left), 4 skip one (left, free), 5..7 skip 1..3 from base.
  const bptr = new Uint8Array((m + 1) * W);
  const dptr = new Uint8Array((m + 1) * W);
  for (let i = 1; i <= m; i++) {
    const gap = i < m ? p.gaps[i - 1] : undefined;
    const row = i * W;
    const up = (i - 1) * W;
    base[row] = D[up] + 1;
    bptr[row] = 2;
    D[row] = base[row];
    dptr[row] = 2;
    for (let j = 1; j <= n; j++) {
      const diag = D[up + j - 1] + subCost(q[i - 1], idx.words[lo + j - 1]);
      const miss = D[up + j] + 1;
      const free = gap?.kind === 'ellipsis';
      const left = D[row + j - 1] + (free ? 0 : 1);
      let v = diag;
      let ptr = 1;
      if (miss < v) [v, ptr] = [miss, 2];
      if (left < v) [v, ptr] = [left, free ? 4 : 3];
      base[row + j] = v;
      bptr[row + j] = ptr;
      D[row + j] = v;
      dptr[row + j] = ptr;
      if (gap?.kind === 'insert')
        for (let t = 1; t <= Math.min(gap.max, j); t++)
          if (base[row + j - t] < D[row + j]) {
            D[row + j] = base[row + j - t];
            dptr[row + j] = 4 + t;
          }
    }
  }
  let bestJ = -1;
  let cost = Infinity;
  for (let j = 1; j <= n; j++)
    // On a tie, end on a word lined up with the book rather than on a word the book lacks.
    if (D[m * W + j] < cost || (D[m * W + j] === cost && dptr[m * W + j] === 1 && dptr[m * W + bestJ] !== 1)) {
      cost = D[m * W + j];
      bestJ = j;
    }
  if (bestJ < 0) return null;
  const steps: Step[] = [];
  let i = m;
  let j = bestJ;
  let onBase = false;
  while (i > 0) {
    const at = i * W + j;
    const ptr = onBase ? bptr[at] : dptr[at];
    onBase = false;
    const gap = i < m ? p.gaps[i - 1] : undefined;
    if (ptr === 1) {
      const a = q[i - 1];
      const b = idx.words[lo + j - 1];
      steps.push({ k: a === b ? 'same' : nearly(a, b) ? 'near' : 'sub', b: lo + j - 1, q: i - 1 });
      i--;
      j--;
    } else if (ptr === 2) {
      steps.push({ k: 'missing', q: i - 1 });
      i--;
    } else if (ptr === 3) {
      steps.push({ k: 'extra', b: lo + j - 1 });
      j--;
    } else if (ptr === 4) {
      steps.push({ k: 'skip', b: lo + j - 1, gap });
      j--;
    } else {
      for (let t = 0; t < ptr - 4; t++) steps.push({ k: 'skip', b: lo + j - 1 - t, gap });
      j -= ptr - 4;
      onBase = true;
    }
  }
  steps.reverse();
  // An alignment never starts or ends on a skipped or extra word.
  while (steps.length && (steps[0].k === 'skip' || steps[0].k === 'extra')) steps.shift();
  return { cost, steps };
}

/** Near matches: line the quotation up around each place its rarest words occur, and keep the best. */
function closeMatch(idx: BookIndex, p: ParsedQuotation): { score: number; steps: Step[] } | null {
  const m = p.words.length;
  const seen = new Set<string>();
  const anchors = p.words
    .map((w, i) => ({ w, i, n: idx.pos.get(w)?.length ?? 0 }))
    .filter((a) => a.n > 0 && !seen.has(a.w) && seen.add(a.w))
    .sort((a, b) => a.n - b.n)
    .slice(0, 4);
  if (!anchors.length) return null;
  const spanBefore = (k: number) => p.gaps.slice(0, k).reduce((s, g) => s + (g?.max ?? 0), 0);
  const spanAfter = (k: number) => p.gaps.slice(k).reduce((s, g) => s + (g?.max ?? 0), 0);
  const slack = Math.ceil(m * 0.3) + 2;
  const bucket = Math.max(4, Math.ceil(m / 2));
  const tried = new Set<number>();
  let best: { score: number; steps: Step[] } | null = null;
  let windows = 0;
  for (const a of anchors) {
    const places = idx.pos.get(a.w)!;
    for (const at of places.length > 400 ? places.slice(0, 400) : places) {
      const key = Math.round((at - a.i) / bucket);
      if (tried.has(key)) continue;
      tried.add(key);
      if (++windows > 160) break;
      const lo = Math.max(0, at - a.i - slack - spanBefore(a.i));
      const hi = Math.min(idx.words.length, at + (m - a.i) + slack + spanAfter(a.i));
      const r = align(idx, p, lo, hi);
      if (!r) continue;
      const score = Math.max(0, 1 - r.cost / m);
      if (!best || score > best.score) best = { score, steps: r.steps };
      if (score === 1) return best;
    }
  }
  return best;
}

/**
 * Check one quotation against a book: word for word first, then a near match whose
 * score is 0.7 or better, else it isn’t in this book.
 */
export function checkQuotation(idx: BookIndex, quote: string): QuoteCheck {
  const p = parseQuotation(quote);
  if (p.words.length < 1 || !idx.words.length) return { status: 'missing', score: 0 };
  const exact = exactMatch(idx, p);
  const found = exact ? { score: 1, steps: exact } : closeMatch(idx, p);
  if (!found || found.score < CLOSE_ENOUGH) return { status: 'missing', score: found?.score ?? 0 };
  const bs = found.steps.filter((s) => s.b !== undefined).map((s) => s.b!);
  if (!bs.length) return { status: 'missing', score: 0 };
  const clean = found.steps.every((s) => s.k === 'same' || s.k === 'skip');
  return {
    status: clean ? 'exact' : 'close',
    score: clean ? 1 : found.score,
    start: idx.tok[Math.min(...bs)],
    end: idx.tok[Math.max(...bs)],
    steps: found.steps,
  };
}

// ---- Showing the book’s wording ----

export interface WordingPart {
  /** same: as the essay has it; differs: the book’s words where the essay differs; essay: the essay’s own words there, not the book’s; gap: an ellipsis or [insertion]. */
  kind: 'same' | 'differs' | 'essay' | 'gap';
  text: string;
}

/** Where each word of a token starts and ends, matching quoteWords() one for one. */
function wordSpans(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}'‘’`]+/gu)) {
    const lead = m[0].length - m[0].replace(/^['‘’`]+/, '').length;
    const core = m[0].replace(/^['‘’`]+|['‘’`]+$/g, '');
    if (core) out.push([m.index + lead, m.index + lead + core.length]);
  }
  return out;
}

const LEAD = /^[“"‘'([{]+/;
const TRAIL = /[”"’'),;:\]}]+$/;

/**
 * The book’s wording for a checked quotation, token by token, with the differences marked.
 * Words left out at an ellipsis or [insertion] show as the essay wrote them.
 */
export function wordingParts(idx: BookIndex, check: QuoteCheck, essayQuote: string): WordingPart[] {
  if (check.start === undefined || check.end === undefined || !check.steps) return [];
  const raw = parseQuotation(essayQuote).raw;
  const status = new Map<number, Step['k']>();
  const skipGap = new Map<number, Gap>();
  const missingBefore = new Map<number, string[]>();
  let pendingMissing: string[] = [];
  for (const s of check.steps) {
    if (s.k === 'missing') {
      pendingMissing.push(raw[s.q!] ?? '');
      continue;
    }
    const b = s.b!;
    if (pendingMissing.length) missingBefore.set(b, pendingMissing);
    pendingMissing = [];
    status.set(b, s.k);
    if (s.k === 'skip' && s.gap) skipGap.set(b, s.gap);
    if ((s.k === 'sub' || s.k === 'near') && s.q !== undefined) missingBefore.set(b, [...(missingBefore.get(b) ?? []), raw[s.q] ?? '']);
  }
  const parts: WordingPart[] = [];
  const push = (kind: WordingPart['kind'], text: string) => {
    const last = parts.at(-1);
    if (last && last.kind === kind && kind !== 'gap') last.text += ' ' + text;
    else parts.push({ kind, text });
  };
  let gapOpen: Gap | undefined;
  for (let t = check.start; t <= check.end; t++) {
    const fw = idx.firstWord[t];
    const ws: number[] = [];
    if (fw >= 0) for (let w = fw; w < idx.words.length && idx.tok[w] === t; w++) ws.push(w);
    const kinds = ws.map((w) => status.get(w)).filter(Boolean) as Step['k'][];
    const skipped = kinds.length > 0 && kinds.every((k) => k === 'skip');
    if (skipped) {
      const g = ws.map((w) => skipGap.get(w)).find(Boolean);
      if (!gapOpen || (g && g !== gapOpen)) {
        gapOpen = g ?? gapOpen;
        push('gap', gapOpen?.text ?? '…');
      }
      continue;
    }
    gapOpen = undefined;
    for (const w of ws) {
      const miss = missingBefore.get(w);
      if (miss) push('essay', miss.join(' '));
    }
    let text = idx.tokens[t].text;
    // A token can hold words outside the passage ("wives—except"): cut it at the passage's edge.
    if (t === check.end) {
      const last = ws.findLastIndex((w) => status.has(w));
      const span = wordSpans(text)[last];
      if (last >= 0 && last < ws.length - 1 && span) text = text.slice(0, span[1]);
    }
    if (t === check.start) {
      const first = ws.findIndex((w) => status.has(w));
      const span = wordSpans(text)[first];
      if (first > 0 && span) text = text.slice(span[0]);
    }
    if (t === check.start) text = text.replace(LEAD, '');
    if (t === check.end) text = text.replace(TRAIL, '');
    if (!text) continue;
    push(kinds.some((k) => k === 'sub' || k === 'near' || k === 'extra') ? 'differs' : 'same', text);
  }
  if (pendingMissing.length) push('essay', pendingMissing.join(' '));
  return parts;
}

/** The book’s words for a quotation, ready to paste: ellipses and [insertions] kept as the essay has them. */
export function bookWording(parts: WordingPart[], mark: Quotation['mark'] = 'double'): string {
  const text = parts
    .filter((p) => p.kind !== 'essay')
    .map((p) => p.text)
    .join(' ')
    .replace(/\s+([,;:.!?])/g, '$1');
  // Inside a double-quoted quotation, the book’s own double quotes become single.
  return mark === 'double' ? text.replace(/“/g, '‘').replace(/”/g, '’') : text;
}

// ---- References ----

/** A Quote for a passage, as the notebook would save it. */
export function quoteFor(
  idx: BookIndex,
  check: QuoteCheck,
  book: { id: string; title: string; author?: string; chapters: { title: string }[] },
  text: string,
  lines?: string,
): Omit<Quote, 'id' | 'createdAt'> {
  const t = idx.tokens[check.start ?? 0];
  return {
    bookId: book.id,
    bookTitle: book.title,
    author: book.author,
    chapterTitle: book.chapters[t?.chapter ?? 0]?.title ?? '',
    text,
    page: t?.page,
    ...(lines ? { lines } : {}),
    at: check.start,
  };
}

/** An in-text reference: "(Austen 42)" in MLA, "(Austen, 1813, p. 42)" in Harvard. */
export function inTextReference(
  q: Pick<Quote, 'author' | 'bookTitle' | 'page' | 'lines' | 'chapterTitle'>,
  style: 'mla' | 'harvard',
  edition?: Edition,
): string {
  const full = citeAs({ id: '', bookId: '', createdAt: 0, text: '', ...q }, style, edition);
  const at = full.indexOf('” (');
  return at < 0 ? '' : full.slice(at + 2);
}

/** Whether a reference already follows the quotation that ends at `end`: "(Austen 42)", "(42)", "(p. 42)". */
export function hasReference(essay: string, end: number, who?: string): boolean {
  const m = /^[.,;:!?]?\s*\(([^()\n]{1,80})\)/.exec(essay.slice(end));
  if (!m) return false;
  const inside = m[1];
  return /\d|\bp\.|\bpp\.|\b[ivxlc]+\b/i.test(inside) || (!!who && inside.toLowerCase().includes(who.toLowerCase()));
}

/**
 * The essay with a reference after each verified quotation that lacks one. A reference is
 * not added when the same one already follows later in the sentence (“a” and “b” (Austen 4)).
 */
export function addReferences(essay: string, refs: { quote: Quotation; ref?: string; who?: string }[]): string {
  let out = '';
  let from = 0;
  for (const { quote, ref, who } of [...refs].sort((a, b) => a.quote.start - b.quote.start)) {
    if (!ref || hasReference(essay, quote.end, who)) continue;
    const rest = essay.slice(quote.end);
    const sentence = rest.slice(0, rest.search(/[.!?](?:\s|$)|\n/) + 1 || rest.length);
    if (sentence.includes(ref)) continue;
    // MLA and Harvard put the reference before the full stop or comma: “…wife” (Austen 1), also
    // when it sits inside a quote within the quote: ‘…to die.”’ becomes ‘…to die”’ (Wilson 45).
    const inner = /[^.]([.,])([”’"']*)$/.exec(quote.text);
    const at = quote.end - 1 - (inner?.[2].length ?? 0) - 1;
    if (inner && !/^[.,;:!?]/.test(rest)) out += essay.slice(from, at) + essay.slice(at + 1, quote.end) + ' ' + ref + inner[1];
    // A quotation that ends the sentence with its own ! or ? keeps it, and the reference gets the full stop: “…gods!” (Wilson 32).
    else if (/[!?][”’"']*$/.test(quote.text) && /^(?:\s*$|\s*\n|\s+[“"‘'(]?\p{Lu})/u.test(rest)) out += essay.slice(from, quote.end) + ' ' + ref + '.';
    else out += essay.slice(from, quote.end) + ' ' + ref;
    from = quote.end;
  }
  return out + essay.slice(from);
}

/** Whether two quotations are the same words (for not saving a quote twice). */
export const sameWords = (a: string, b: string) => quoteWords(a).join(' ') === quoteWords(b).join(' ');
