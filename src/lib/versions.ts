/**
 * What changed between two versions of a document: a paragraph-level diff (added, removed, changed),
 * with word-level changes inside each changed paragraph. Pure, and fast enough for documents of a few
 * thousand paragraphs: common runs are trimmed, unique paragraphs anchor the rest (patience diff), and
 * only small gaps get a full longest-common-subsequence table.
 */

export type Run = { op: 'same' | 'del' | 'ins'; a: number; b: number; n: number };

/** Gaps up to this many cells (n × m) get an exact LCS; larger ones are split on unique anchors first. */
const EXACT = 250_000;
/** A gap with no anchors larger than this is reported as removed-then-added rather than solved exactly. */
const MAX_EXACT = 4_000_000;

/**
 * The edit script turning `a` into `b`, as runs of kept, removed (`del`, positions in `a`) and
 * added (`ins`, positions in `b`) items. Items are compared as strings.
 */
export function diffSeq(a: readonly string[], b: readonly string[]): Run[] {
  const ids = new Map<string, number>();
  const id = (s: string) => {
    let v = ids.get(s);
    if (v === undefined) ids.set(s, (v = ids.size));
    return v;
  };
  const A = Int32Array.from(a, id);
  const B = Int32Array.from(b, id);
  const out: Run[] = [];
  const push = (op: Run['op'], ai: number, bi: number, n: number) => {
    if (n <= 0) return;
    const last = out[out.length - 1];
    if (last && last.op === op && last.a + (op === 'ins' ? 0 : last.n) === ai && last.b + (op === 'del' ? 0 : last.n) === bi) last.n += n;
    else out.push({ op, a: ai, b: bi, n });
  };

  const solve = (a0: number, a1: number, b0: number, b1: number): void => {
    // Common start and end.
    let pre = 0;
    while (a0 + pre < a1 && b0 + pre < b1 && A[a0 + pre] === B[b0 + pre]) pre++;
    let suf = 0;
    while (a1 - suf > a0 + pre && b1 - suf > b0 + pre && A[a1 - suf - 1] === B[b1 - suf - 1]) suf++;
    push('same', a0, b0, pre);
    const s0 = a0 + pre;
    const s1 = a1 - suf;
    const t0 = b0 + pre;
    const t1 = b1 - suf;
    const n = s1 - s0;
    const m = t1 - t0;
    if (!n) push('ins', s0, t0, m);
    else if (!m) push('del', s0, t0, n);
    else if (n * m <= EXACT) lcs(s0, s1, t0, t1);
    else {
      const anchors = uniqueAnchors(s0, s1, t0, t1);
      if (!anchors.length) {
        if (n * m <= MAX_EXACT) lcs(s0, s1, t0, t1);
        else {
          push('del', s0, t0, n);
          push('ins', s1, t0, m);
        }
      } else {
        let pa = s0;
        let pb = t0;
        for (const [ai, bi] of anchors) {
          solve(pa, ai, pb, bi);
          push('same', ai, bi, 1);
          pa = ai + 1;
          pb = bi + 1;
        }
        solve(pa, s1, pb, t1);
      }
    }
    push('same', s1, t1, suf);
  };

  /** Items that appear exactly once on each side, paired, keeping the longest run in the same order. */
  const uniqueAnchors = (a0: number, a1: number, b0: number, b1: number): [number, number][] => {
    const count = new Map<number, { ca: number; cb: number; ia: number; ib: number }>();
    for (let i = a0; i < a1; i++) {
      const c = count.get(A[i]) ?? { ca: 0, cb: 0, ia: i, ib: -1 };
      c.ca++;
      count.set(A[i], c);
    }
    for (let j = b0; j < b1; j++) {
      const c = count.get(B[j]);
      if (!c) continue;
      c.cb++;
      c.ib = j;
    }
    const pairs: [number, number][] = [];
    for (const c of count.values()) if (c.ca === 1 && c.cb === 1) pairs.push([c.ia, c.ib]);
    pairs.sort((x, y) => x[0] - y[0]);
    // Longest increasing run of b positions (patience sorting).
    const tails: number[] = [];
    const prev = new Int32Array(pairs.length).fill(-1);
    for (let k = 0; k < pairs.length; k++) {
      const v = pairs[k][1];
      let lo = 0;
      let hi = tails.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (pairs[tails[mid]][1] < v) lo = mid + 1;
        else hi = mid;
      }
      if (lo > 0) prev[k] = tails[lo - 1];
      tails[lo] = k;
    }
    const chain: [number, number][] = [];
    for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) chain.push(pairs[k]);
    return chain.reverse();
  };

  /** Exact longest common subsequence for a small gap. */
  const lcs = (a0: number, a1: number, b0: number, b1: number) => {
    const n = a1 - a0;
    const m = b1 - b0;
    const w = m + 1;
    const L = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--) L[i * w + j] = A[a0 + i] === B[b0 + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (A[a0 + i] === B[b0 + j]) {
        push('same', a0 + i, b0 + j, 1);
        i++;
        j++;
      } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) {
        push('del', a0 + i, b0 + j, 1);
        i++;
      } else {
        push('ins', a0 + i, b0 + j, 1);
        j++;
      }
    }
    push('del', a0 + i, b0 + j, n - i);
    push('ins', a0 + n, b0 + j, m - j);
  };

  solve(0, A.length, 0, B.length);
  return out;
}

/** Text as compared: curly and straight quotes, dashes and spacing don't count as changes. */
export const normalise = (s: string) =>
  s
    .replace(/[‘’‛′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐‑‒–—―]/g, '-')
    .replace(/­/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const words = (s: string) => s.split(/\s+/).filter(Boolean);

/** How alike two paragraphs are, 0 to 1: shared words (Dice coefficient on word counts, ignoring case and punctuation). */
export const similarity = (a: string, b: string): number => dice(bag(a), bag(b));

function bag(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of words(s.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, ''))) m.set(w, (m.get(w) ?? 0) + 1);
  return m;
}

function dice(x: Map<string, number>, y: Map<string, number>): number {
  let nx = 0;
  let ny = 0;
  let both = 0;
  for (const v of x.values()) nx += v;
  for (const v of y.values()) ny += v;
  if (!nx && !ny) return 1;
  if (!nx || !ny) return 0;
  const [small, big] = x.size < y.size ? [x, y] : [y, x];
  for (const [w, v] of small) both += Math.min(v, big.get(w) ?? 0);
  return (2 * both) / (nx + ny);
}

/** A piece of a changed paragraph: kept, removed or added words. */
export interface Part {
  kind: 'same' | 'del' | 'ins';
  text: string;
}

/** The word-level changes between two versions of a paragraph. */
export function wordDiff(a: string, b: string): Part[] {
  const wa = words(a);
  const wb = words(b);
  const out: Part[] = [];
  for (const r of diffSeq(wa.map(normalise), wb.map(normalise))) {
    const text = (r.op === 'ins' ? wb.slice(r.b, r.b + r.n) : wa.slice(r.a, r.a + r.n)).join(' ');
    out.push({ kind: r.op, text });
  }
  return out;
}

export type Change =
  | { kind: 'same'; a: number; b: number }
  | { kind: 'added'; b: number }
  | { kind: 'removed'; a: number }
  | { kind: 'changed'; a: number; b: number; parts: Part[]; similarity: number };

export interface VersionDiff {
  /** Every paragraph of both versions in reading order, unchanged ones included. */
  items: Change[];
  counts: { added: number; removed: number; changed: number; same: number };
}

/** Removed and added paragraphs at least this alike are shown as one changed paragraph. */
export const PAIR_AT = 0.5;
/** Blocks bigger than this (removed × added) are paired by a quick look-ahead instead of the best alignment. */
const PAIR_CELLS = 40_000;

/**
 * Compare two versions, each a list of paragraph texts, oldest first.
 */
export function diffVersions(older: readonly string[], newer: readonly string[]): VersionDiff {
  const na = older.map(normalise);
  const nb = newer.map(normalise);
  const items: Change[] = [];
  const runs = diffSeq(na, nb);
  // Removed and added paragraphs between two unchanged ones form a block; pair alike ones as changes.
  let dels: number[] = [];
  let inss: number[] = [];
  const flush = () => {
    if (dels.length || inss.length) items.push(...pairBlock(dels, inss, na, nb));
    dels = [];
    inss = [];
  };
  for (const r of runs) {
    if (r.op === 'same') {
      flush();
      for (let k = 0; k < r.n; k++) items.push({ kind: 'same', a: r.a + k, b: r.b + k });
    } else if (r.op === 'del') for (let k = 0; k < r.n; k++) dels.push(r.a + k);
    else for (let k = 0; k < r.n; k++) inss.push(r.b + k);
  }
  flush();
  const counts = { added: 0, removed: 0, changed: 0, same: 0 };
  for (const c of items) counts[c.kind]++;
  return { items, counts };
}

function pairBlock(dels: number[], inss: number[], na: readonly string[], nb: readonly string[]): Change[] {
  const p = dels.length;
  const q = inss.length;
  const pairs: [number, number, number][] = [];
  if (p && q) {
    const ba = dels.map((i) => bag(na[i]));
    const bb = inss.map((j) => bag(nb[j]));
    if (p * q <= PAIR_CELLS) {
      // Best order-keeping alignment: the most similarity in total, from pairs over the threshold.
      const sim = new Float64Array(p * q);
      for (let i = 0; i < p; i++) for (let j = 0; j < q; j++) sim[i * q + j] = dice(ba[i], bb[j]);
      const w = q + 1;
      const S = new Float64Array((p + 1) * w);
      for (let i = p - 1; i >= 0; i--)
        for (let j = q - 1; j >= 0; j--) {
          const s = sim[i * q + j];
          S[i * w + j] = Math.max(S[(i + 1) * w + j], S[i * w + j + 1], s >= PAIR_AT ? S[(i + 1) * w + j + 1] + s : -1);
        }
      let i = 0;
      let j = 0;
      while (i < p && j < q) {
        const s = sim[i * q + j];
        if (s >= PAIR_AT && S[i * w + j] === S[(i + 1) * w + j + 1] + s) {
          pairs.push([i, j, s]);
          i++;
          j++;
        } else if (S[i * w + j] === S[(i + 1) * w + j]) i++;
        else j++;
      }
    } else {
      // Quick: each removed paragraph looks a few added ones ahead for its match.
      let j = 0;
      for (let i = 0; i < p && j < q; i++) {
        let best = -1;
        let bestS = PAIR_AT;
        for (let k = j; k < Math.min(q, j + 8); k++) {
          const s = dice(ba[i], bb[k]);
          if (s >= bestS) [best, bestS] = [k, s];
        }
        if (best >= 0) {
          pairs.push([i, best, bestS]);
          j = best + 1;
        }
      }
    }
  }
  const out: Change[] = [];
  let i = 0;
  let j = 0;
  for (const [pi, pj, s] of [...pairs, [p, q, 0] as [number, number, number]]) {
    while (i < pi) out.push({ kind: 'removed', a: dels[i++] });
    while (j < pj) out.push({ kind: 'added', b: inss[j++] });
    if (pi < p && pj < q) {
      out.push({ kind: 'changed', a: dels[pi], b: inss[pj], parts: [], similarity: s });
      i = pi + 1;
      j = pj + 1;
    }
  }
  return out;
}

/** Word-level changes for each changed paragraph, filled in (kept apart so huge diffs can show counts first). */
export function withWordChanges(d: VersionDiff, older: readonly string[], newer: readonly string[]): VersionDiff {
  return { ...d, items: d.items.map((c) => (c.kind === 'changed' && !c.parts.length ? { ...c, parts: wordDiff(older[c.a], newer[c.b]) } : c)) };
}

/** Plain-language summary: "3 paragraphs changed, 1 added, 2 removed". */
export function summary(c: VersionDiff['counts']): string {
  const bits: string[] = [];
  if (c.changed) bits.push(`${c.changed} paragraph${c.changed === 1 ? '' : 's'} changed`);
  if (c.added) bits.push(`${c.added}${bits.length ? '' : ` paragraph${c.added === 1 ? '' : 's'}`} added`);
  if (c.removed) bits.push(`${c.removed}${bits.length ? '' : ` paragraph${c.removed === 1 ? '' : 's'}`} removed`);
  if (!bits.length) return 'No changes: the two versions have the same text.';
  return bits.join(', ').replace(/, ([^,]*)$/, ' and $1') + '.';
}

/** One version's paragraphs in reading order (the order the reader counts them), with the chapter each is in. */
export function flatten(chapters: readonly { title: string; paras: readonly { text: string }[] }[]): { texts: string[]; chapter: number[] } {
  const texts: string[] = [];
  const chapter: number[] = [];
  chapters.forEach((c, ci) =>
    c.paras.forEach((p) => {
      texts.push(p.text);
      chapter.push(ci);
    }),
  );
  return { texts, chapter };
}

/** Only the changes, numbered from 1, each with where it is. */
export const changesOnly = (d: VersionDiff) => d.items.filter((c): c is Exclude<Change, { kind: 'same' }> => c.kind !== 'same');

const KIND_LABEL = { changed: 'changed', added: 'added', removed: 'removed' } as const;

/**
 * The changes as chapters of a document to read at speed: one chapter per change, holding the new text
 * (and, for a changed paragraph, the words taken out). `where` names the place of a change, e.g. its chapter.
 */
export function changesChapters(
  d: VersionDiff,
  older: readonly string[],
  newer: readonly string[],
  where?: (c: Exclude<Change, { kind: 'same' }>) => string | undefined,
): { title: string; paras: { text: string }[] }[] {
  const list = changesOnly(d);
  return list.map((c, k) => {
    const place = where?.(c);
    const title = `Change ${k + 1} of ${list.length}: ${KIND_LABEL[c.kind]}${place ? `, ${place}` : ''}`;
    if (c.kind === 'added') return { title, paras: [{ text: newer[c.b] }] };
    if (c.kind === 'removed') return { title, paras: [{ text: `Removed: ${older[c.a]}` }] };
    const parts = c.parts.length ? c.parts : wordDiff(older[c.a], newer[c.b]);
    const gone = parts.filter((p) => p.kind === 'del').map((p) => p.text);
    const paras = [{ text: newer[c.b] }];
    if (gone.length) paras.push({ text: `Taken out: ${gone.join(' … ')}` });
    return { title, paras };
  });
}

/** Whether two versions have exactly the same paragraphs (quotes, dashes and spacing aside). */
export function sameParagraphs(
  a: readonly { title: string; paras: readonly { text: string }[] }[],
  b: readonly { title: string; paras: readonly { text: string }[] }[],
): boolean {
  const x = flatten(a).texts;
  const y = flatten(b).texts;
  return x.length === y.length && x.every((t, i) => normalise(t) === normalise(y[i]));
}

/**
 * The title for the older copy when both versions are kept: "Title (earlier version)", or
 * "(earlier version 2)" and on when that is taken, so the two books can be told apart.
 */
export function earlierTitle(title: string, taken: readonly string[]): string {
  const base = title.replace(/\s*\(earlier version(?: \d+)?\)$/, '');
  const used = new Set(taken);
  for (let n = 1; ; n++) {
    const t = `${base} (earlier version${n > 1 ? ` ${n}` : ''})`;
    if (!used.has(t)) return t;
  }
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/**
 * When a book was added, to tell versions apart: "added 14 December 2026", with the time too
 * when another of `others` was added the same day.
 */
export function addedLabel(at: number, others: readonly number[] = []): string {
  const d = new Date(at);
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const clash = others.some((o) => o !== at && sameDay(o, at));
  return clash ? `added ${day}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : `added ${day}`;
}
