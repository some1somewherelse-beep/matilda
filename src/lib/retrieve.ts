import type { Tokenized } from './rsvp';

/**
 * Finding the parts of a book that answer a question, without an AI: BM25 ranking over
 * short passages. Long paragraphs (verse books often arrive as one paragraph a chapter)
 * are cut into passages of about 120 to 220 words at line or sentence ends.
 */

export interface Chunk {
  /** "p12": the id the AI cites the passage by. */
  id: string;
  chapter: number;
  /** First and last token (inclusive). */
  start: number;
  end: number;
  text: string;
  words: number;
  page?: string;
}

const STOP = new Set(
  `a about above after again against all am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yourself yourselves shall upon unto thee thou thy thine ye hath doth also may might must us let like get got one`.split(
    ' ',
  ),
);

/** Lower case, stop words out, plural s folded ("ships" and "ship" match). */
export function terms(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!raw || STOP.has(raw)) continue;
    let w = raw;
    if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is')) w = w.slice(0, -1);
    out.push(w);
  }
  return out;
}

const MIN = 120;
const MAX = 220;

/** The book cut into passages for retrieval, in book order. */
export function chunksOf(tk: Tokenized): Chunk[] {
  const out: Chunk[] = [];
  const push = (a: number, b: number) => {
    let text = '';
    for (let i = a; i <= b; i++) {
      const t = tk.tokens[i];
      text += t.text + (i === b ? '' : t.lineEnd || t.para !== tk.tokens[i + 1].para ? '\n' : ' ');
    }
    out.push({ id: `p${out.length}`, chapter: tk.tokens[a].chapter, start: a, end: b, text, words: b - a + 1, page: tk.tokens[a].page });
  };
  tk.paraStart.forEach((s, p) => {
    const e = (tk.paraStart[p + 1] ?? tk.tokens.length) - 1;
    if (e < s || tk.paras[p].heading) return;
    let a = s;
    for (let i = s; i <= e; i++) {
      const n = i - a + 1;
      const t = tk.tokens[i];
      const goodBreak = t.stop >= 2 || (t.lineEnd && t.stop >= 1);
      if (i < e && (n >= MAX || (n >= MIN && goodBreak)) && e - i > 40) {
        push(a, i);
        a = i + 1;
      }
    }
    push(a, e);
  });
  return out;
}

export interface Index {
  chunks: Chunk[];
  tf: Map<string, number>[];
  len: number[];
  avg: number;
  df: Map<string, number>;
  words: number;
}

const cache = new WeakMap<Tokenized, Index>();

/** Built once per book and kept in memory. */
export function indexOf(tk: Tokenized): Index {
  let ix = cache.get(tk);
  if (ix) return ix;
  const chunks = chunksOf(tk);
  const df = new Map<string, number>();
  const tf = chunks.map((c) => {
    const m = new Map<string, number>();
    for (const w of terms(c.text)) m.set(w, (m.get(w) ?? 0) + 1);
    for (const w of m.keys()) df.set(w, (df.get(w) ?? 0) + 1);
    return m;
  });
  const len = tf.map((m) => [...m.values()].reduce((a, b) => a + b, 0));
  ix = { chunks, tf, len, avg: len.reduce((a, b) => a + b, 0) / Math.max(1, len.length), df, words: tk.tokens.length };
  cache.set(tk, ix);
  return ix;
}

/** Passages ranked by BM25 for a question, best first; only those sharing a term with it. */
export function rank(ix: Index, question: string, k1 = 1.2, b = 0.75): { chunk: number; score: number }[] {
  const q = [...new Set(terms(question))];
  const N = ix.chunks.length;
  const out: { chunk: number; score: number }[] = [];
  ix.tf.forEach((m, i) => {
    let score = 0;
    for (const w of q) {
      const f = m.get(w);
      if (!f) continue;
      const n = ix.df.get(w) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += (idf * (f * (k1 + 1))) / (f + k1 * (1 - b + (b * ix.len[i]) / ix.avg));
    }
    if (score > 0) out.push({ chunk: i, score });
  });
  return out.sort((a, b) => b.score - a.score || a.chunk - b.chunk);
}

/** Words of text each AI can take for a question about a document. */
export function askBudget(provider: string | undefined): number {
  return provider === 'local' ? 1800 : provider === 'ollama' ? 12000 : 20000;
}

/**
 * The passages to send with a question: the best matches, each with its neighbours,
 * up to a word budget, in book order. The whole book when it fits.
 */
export function retrieve(tk: Tokenized, question: string, budget: number): { chunks: Chunk[]; whole: boolean } {
  const ix = indexOf(tk);
  const total = ix.chunks.reduce((a, c) => a + c.words, 0);
  if (total <= budget) return { chunks: ix.chunks, whole: true };
  const picked = new Set<number>();
  let used = 0;
  const add = (i: number) => {
    const c = ix.chunks[i];
    if (!c || picked.has(i) || used + c.words > budget) return false;
    picked.add(i);
    used += c.words;
    return true;
  };
  for (const { chunk } of rank(ix, question)) {
    if (used >= budget) break;
    if (!add(chunk) && !picked.has(chunk)) continue;
    // Neighbours in the same chapter give the context around a hit.
    for (const n of [chunk - 1, chunk + 1]) if (ix.chunks[n]?.chapter === ix.chunks[chunk].chapter) add(n);
  }
  return { chunks: [...picked].sort((a, b) => a - b).map((i) => ix.chunks[i]), whole: false };
}

/**
 * Keep only the references that check out, renumber them in order, and fix the [n]
 * markers in the answer to match: markers for dropped references are removed.
 */
export function renumber<T>(answer: string, cites: T[], ok: (c: T) => boolean): { answer: string; refs: T[]; dropped: number } {
  const map = new Map<number, number>();
  const refs: T[] = [];
  cites.forEach((c, i) => {
    if (ok(c)) {
      refs.push(c);
      map.set(i + 1, refs.length);
    }
  });
  const fixed = answer
    .replace(/\s*\[(\d+(?:\s*[,–-]\s*\d+)*)\]/g, (_m, list: string) => {
      const nums = list
        .split(/\s*,\s*/)
        .flatMap((x) => {
          const r = x.split(/\s*[–-]\s*/).map(Number);
          return r.length === 2 ? Array.from({ length: Math.max(0, r[1] - r[0] + 1) }, (_, k) => r[0] + k) : r;
        })
        .map((n) => map.get(n))
        .filter((n): n is number => n !== undefined);
      return nums.length ? ` [${[...new Set(nums)].join(', ')}]` : '';
    })
    .trim();
  return { answer: fixed, refs, dropped: cites.length - refs.length };
}

/** Words of text each AI is sent for a briefing on a whole document (the theme finder's budgets for the cloud models). */
export function briefBudget(provider: string | undefined): number {
  return provider === 'claude' ? 100000 : provider === 'gemini' ? 150000 : provider === 'ollama' ? 12000 : 1800;
}

const cut = (t: string, n: number) => {
  const w = t.split(/\s+/).filter(Boolean);
  return w.length > n ? `${w.slice(0, n).join(' ')}…` : w.join(' ');
};

/**
 * What to send for a briefing: every section in full when the cloud models can take it all;
 * otherwise an outline of titles with existing summaries, or each section's first words,
 * trimmed so the whole outline fits the budget. Sections are numbered from 1.
 */
export function briefSections(chapters: { title: string; text: string }[], summaries: (string | undefined)[], provider: string | undefined) {
  const budget = briefBudget(provider);
  const count = (t: string) => t.split(/\s+/).filter(Boolean).length;
  const total = chapters.reduce((a, c) => a + count(c.text), 0);
  const cloud = provider === 'gemini' || provider === 'claude';
  if (cloud && total <= budget) return { outline: false, sections: chapters.map((c, i) => ({ n: i + 1, title: c.title, text: c.text })).filter((s) => s.text.trim()) };
  const each = Math.max(12, Math.min(100, Math.floor((budget * 0.9) / Math.max(1, chapters.length))));
  let used = 0;
  const sections = chapters.map((c, i) => {
    const s = summaries[i]?.trim();
    // A summary may run a little longer than an opening, since it covers the whole section.
    const text = s ? cut(s, Math.round(each * 1.3)) : cut(c.text, each);
    const n = count(text) + count(c.title);
    if (used + n > budget) return { n: i + 1, title: c.title, text: '' };
    used += n;
    return { n: i + 1, title: c.title, text };
  });
  return { outline: true, sections };
}
