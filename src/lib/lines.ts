import type { Para, Token } from './types';

// Printed line numbers for verse: the margin numbers an edition prints every
// five or ten lines, filled in for the lines between them.

/** A line that can carry a number: a line of verse, or a short one-line paragraph between verse. */
const countable = (p: Para) => !p.heading && (p.verse || (!p.text.includes('\n') && p.text.trim().length <= 80));

type Unit = { p: number; l: number; len: number; n?: number };

/**
 * Fill in the line numbers between the printed ones in one chapter. Each
 * paragraph's lineNos holds the printed numbers that were found (one entry per
 * line, undefined elsewhere). Between two printed numbers the lines are
 * numbered exactly when the count matches. When there is a line too many, a
 * verse line split in two (a speech starting mid-line) shares one number;
 * failing that, counting goes on from the earlier number and stops short of
 * the later one. Lines before the first printed number count back from it,
 * lines after the last count on, both stopping at prose.
 */
export function fillLineNos(paras: Para[]): Para[] {
  // Every countable line in order; prose paragraphs are breaks.
  const units: (Unit | null)[] = [];
  paras.forEach((p, pi) => {
    if (!countable(p)) {
      if (!p.heading) units.push(null);
      return;
    }
    p.text.split('\n').forEach((line, li) => units.push({ p: pi, l: li, len: line.trim().length, n: p.lineNos?.[li] }));
  });
  // Printed numbers, kept only while they go up.
  const anchors: number[] = [];
  units.forEach((u, i) => {
    if (u?.n === undefined) return;
    const prev = anchors.length ? units[anchors[anchors.length - 1]]!.n! : 0;
    if (u.n > prev) anchors.push(i);
    else u.n = undefined;
  });
  if (!anchors.length) return paras.map((p) => (p.lineNos ? { ...p, lineNos: undefined } : p));
  const lens = (units.filter(Boolean) as Unit[]).map((u) => u.len).sort((x, y) => x - y);
  const typical = lens[Math.floor(lens.length / 2)] || 40;
  const textOf = (u: Unit) => paras[u.p].text.split('\n')[u.l].trim();

  /** Number a run of lines whose ends carry known numbers; true when it came out exact. */
  const exact = (run: Unit[], from: number, to: number): boolean => {
    const extra = run.length - 1 - (to - from);
    if (extra < 0) return false;
    // Pairs of short lines that together make one verse line.
    const shared = new Set<number>();
    if (extra > 0) {
      const cands: { k: number; score: number }[] = [];
      // The made-up line 0 before a chapter's first line can't share.
      for (let k = run[0].p < 0 ? 2 : 1; k < run.length; k++) {
        const score = run[k - 1].len + run[k].len;
        const split = /[.,;:!?’”—–-]$/.test(textOf(run[k - 1])) || /^[\p{Lu}“‘"']/u.test(textOf(run[k]));
        if (split && score <= typical * 1.25) cands.push({ k, score });
      }
      cands.sort((x, y) => x.score - y.score);
      for (const c of cands) {
        if (shared.size === extra) break;
        if (shared.has(c.k - 1) || shared.has(c.k + 1)) continue;
        shared.add(c.k);
      }
      if (shared.size !== extra) return false;
    }
    let v = from;
    run.forEach((u, k) => {
      if (k > 0 && !shared.has(k)) v++;
      if (k > 0 && k < run.length - 1) u.n = v;
      else if (k === 0 && u.n === undefined) u.n = v;
    });
    return true;
  };

  // Between printed numbers.
  for (let k = 0; k + 1 < anchors.length; k++) {
    const run = units.slice(anchors[k], anchors[k + 1] + 1).filter(Boolean) as Unit[];
    const from = run[0].n!;
    const to = run[run.length - 1].n!;
    if (exact(run, from, to)) continue;
    run.slice(1, -1).forEach((u, j) => {
      if (from + j + 1 < to) u.n = from + j + 1;
    });
  }
  // Before the first: from line 1, or count back from the printed number.
  {
    const first = anchors[0];
    let start = first;
    while (start > 0 && units[start - 1]) start--;
    const run = [{ p: -1, l: -1, len: 0, n: 0 } as Unit, ...(units.slice(start, first + 1) as Unit[])];
    if (!exact(run, 0, units[first]!.n!)) {
      let v = units[first]!.n!;
      for (let i = first - 1; i >= start && v > 1; i--) units[i]!.n = --v;
    }
  }
  // After the last: count on to the end of the verse.
  {
    const last = anchors[anchors.length - 1];
    let v = units[last]!.n!;
    for (let i = last + 1; i < units.length && units[i]; i++) units[i]!.n = ++v;
  }

  const out = paras.map((p) => ({ ...p, lineNos: undefined as (number | undefined)[] | undefined }));
  for (const u of units) {
    if (!u || u.n === undefined) continue;
    const p = out[u.p];
    if (!p.lineNos) p.lineNos = p.text.split('\n').map(() => undefined);
    p.lineNos[u.l] = u.n;
  }
  return out.map((p) => {
    if (p.lineNos) return p;
    const { lineNos: _drop, ...rest } = p;
    void _drop;
    return rest;
  });
}

/** "505–512" for the words a..b, or undefined when their lines aren't numbered. */
export function lineSpan(tokens: Token[], a: number, b: number): string | undefined {
  let lo: number | undefined;
  let hi: number | undefined;
  for (let i = Math.max(0, a); i <= b && i < tokens.length; i++) {
    const l = tokens[i].line;
    if (l === undefined) continue;
    if (lo === undefined || l < lo) lo = l;
    if (hi === undefined || l > hi) hi = l;
  }
  if (lo === undefined || hi === undefined) return undefined;
  return lo === hi ? String(lo) : `${lo}–${hi}`;
}

const NUMBER_WORDS = [
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
  'twenty-one',
  'twenty-two',
  'twenty-three',
  'twenty-four',
];

function romanValue(s: string): number | undefined {
  if (!/^[IVXLC]+$/i.test(s)) return undefined;
  const v: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  const u = s.toUpperCase();
  let total = 0;
  for (let i = 0; i < u.length; i++) {
    const c = v[u[i]];
    const nx = v[u[i + 1]] ?? 0;
    total += c < nx ? -c : c;
  }
  return total > 0 ? total : undefined;
}

/**
 * The division number of a numbered book, canto or similar ("Book 1: The Boy
 * and the Goddess" → "1", "Canto IV" → "4"), for verse citations like
 * (Homer 1.25–30). Undefined for anything else.
 */
export function divisions(chapterTitle: string): string | undefined {
  const t = chapterTitle.trim();
  const m = t.match(/^(?:book|canto|part|act|fit|song|eclogue|georgic|idyll|ode|elegy|satire|epistle)\s+([\w-]+?)(?=$|[\s:.,—–-])/i);
  if (!m) return undefined;
  const first = numberOf(m[1]);
  if (!first) return undefined;
  // Drama: "Act I, Scene 2" → "1.2".
  const scene = /^act\b/i.test(t) ? t.match(/\bscene\s+([\w-]+?)(?=$|[\s:.,—–-])/i) : null;
  const second = scene ? numberOf(scene[1]) : undefined;
  return second ? `${first}.${second}` : first;
}

function numberOf(raw: string): string | undefined {
  if (/^\d{1,3}$/.test(raw)) return String(Number(raw));
  const w = NUMBER_WORDS.indexOf(raw.toLowerCase());
  if (w >= 0) return String(w + 1);
  const r = romanValue(raw);
  return r !== undefined && r < 200 ? String(r) : undefined;
}
