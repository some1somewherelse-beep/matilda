import type { Chapter, Para, Quote } from './types';

/* ---------- Passages ---------- */

export interface Passage {
  chapter: number;
  /** Unit range within the chapter, end exclusive. */
  start: number;
  end: number;
}

/**
 * A paragraph, or a slice of a long verse paragraph. Imported verse often
 * comes as one paragraph of hundreds of lines, far too long to study at once.
 */
export interface Unit extends Para {
  /** Paragraph within the chapter this came from. */
  para: number;
  /** Words in that paragraph before this slice. */
  wordFrom: number;
}

const words = (p: Para) => p.text.split(/\s+/).filter(Boolean).length;
const lines = (p: Para) => p.text.split('\n').length;
const SLICE = 24;

const cache = new WeakMap<Chapter, Unit[]>();
export function unitsOf(ch: Chapter): Unit[] {
  let u = cache.get(ch);
  if (u) return u;
  u = [];
  ch.paras.forEach((p, para) => {
    const ls = p.text.split('\n');
    if (!p.verse || ls.length <= SLICE + 6) {
      u!.push({ ...p, para, wordFrom: 0 });
      return;
    }
    let wordFrom = 0;
    for (let i = 0; i < ls.length; i += SLICE) {
      // Avoid a tiny last slice.
      const end = ls.length - (i + SLICE) < 6 ? ls.length : i + SLICE;
      const text = ls.slice(i, end).join('\n');
      u!.push({ ...p, text, page: p.linePages?.[i] ?? p.page, linePages: p.linePages?.slice(i, end), para, wordFrom });
      wordFrom += words({ text } as Para);
      if (end === ls.length) break;
    }
  });
  cache.set(ch, u);
  return u;
}

/** The unit holding word `word` of paragraph `para`. */
export function unitAt(ch: Chapter, para: number, word = 0): number {
  const u = unitsOf(ch);
  let best = 0;
  u.forEach((x, i) => {
    if (x.para < para || (x.para === para && x.wordFrom <= word)) best = i;
  });
  return best;
}

/** A study-sized passage from unit `start`: about 220 words of prose or 24 lines of verse. */
export function passageFrom(chapters: Chapter[], chapter: number, start: number): Passage {
  const paras = unitsOf(chapters[chapter]);
  start = Math.max(0, Math.min(paras.length - 1, start));
  // Begin on real text, not a heading, unless the heading is all there is.
  let end = start;
  let w = 0;
  let l = 0;
  while (end < paras.length) {
    const p = paras[end];
    w += words(p);
    l += p.verse ? lines(p) : 0;
    end++;
    if (p.verse ? l >= 24 || w >= 260 : w >= 220) break;
  }
  return { chapter, start, end };
}

export function nextPassage(chapters: Chapter[], p: Passage): Passage | null {
  if (p.end < unitsOf(chapters[p.chapter]).length) return passageFrom(chapters, p.chapter, p.end);
  if (p.chapter + 1 < chapters.length) return passageFrom(chapters, p.chapter + 1, 0);
  return null;
}

export function prevPassage(chapters: Chapter[], p: Passage): Passage | null {
  let chapter = p.chapter;
  let end = p.start;
  if (end === 0) {
    if (chapter === 0) return null;
    chapter--;
    end = unitsOf(chapters[chapter]).length;
  }
  // Walk back roughly one passage's worth, then build forward from there.
  const paras = unitsOf(chapters[chapter]);
  let start = end;
  let w = 0;
  while (start > 0 && w < 200) w += words(paras[--start]);
  const q = passageFrom(chapters, chapter, start);
  return { ...q, end: Math.min(q.end, end) };
}

export const passageParas = (chapters: Chapter[], p: Passage): Unit[] => unitsOf(chapters[p.chapter]).slice(p.start, p.end);
export const passageText = (chapters: Chapter[], p: Passage) =>
  passageParas(chapters, p)
    .map((x) => x.text)
    .join('\n\n');
export const passageKey = (p: Passage) => `${p.chapter}:${p.start}`;

/** Lines for the metre view: verse lines, or sentences for prose. */
export function passageLines(chapters: Chapter[], p: Passage): string[] {
  const paras = passageParas(chapters, p).filter((x) => !x.heading);
  if (paras.some((x) => x.verse))
    return paras
      .flatMap((x) => x.text.split('\n'))
      .filter((x) => x.trim())
      .slice(0, 30);
  return paras
    .flatMap((x) => x.text.match(/[^.!?]+[.!?]+["'’”]*|[^.!?]+$/g) ?? [])
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 12);
}

/* ---------- Translation compare ---------- */

const num = (t: string) => {
  const m = t.match(/\b(?:book|chapter|canto|part|act|scene)\s+([0-9]+|[ivxlc]+)\b/i) ?? t.match(/^([0-9]+|[ivxlc]+)\b/i);
  if (!m) return null;
  const v = m[1].toLowerCase();
  if (/^\d+$/.test(v)) return Number(v);
  const r: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  let n = 0;
  for (let i = 0; i < v.length; i++) n += r[v[i]] < (r[v[i + 1]] ?? 0) ? -r[v[i]] : r[v[i]];
  return n;
};

/** The other book's chapter that matches ours: same numbered book or chapter, else the same share of the way through. */
export function matchChapter(ours: Chapter[], chapter: number, theirs: Chapter[]): number {
  const n = num(ours[chapter].title);
  if (n !== null) {
    const hit = theirs.findIndex((c) => num(c.title) === n);
    if (hit >= 0) return hit;
  }
  const title = ours[chapter].title.toLowerCase();
  const same = theirs.findIndex((c) => c.title.toLowerCase() === title);
  if (same >= 0) return same;
  return Math.min(theirs.length - 1, Math.round((chapter / Math.max(1, ours.length - 1)) * (theirs.length - 1)));
}

/** The passage in the other book at the same share of the way through the matching chapter. */
export function matchPassage(ours: Chapter[], p: Passage, theirs: Chapter[]): Passage {
  const c = matchChapter(ours, p.chapter, theirs);
  const before = (u: Unit[], i: number) => u.slice(0, i).reduce((n, x) => n + words(x), 0);
  const a = unitsOf(ours[p.chapter]);
  const b = unitsOf(theirs[c]);
  const target = (before(a, p.start) / Math.max(1, before(a, a.length))) * before(b, b.length);
  let acc = 0;
  let k = 0;
  while (k < b.length - 1 && acc + words(b[k]) <= target) acc += words(b[k++]);
  return passageFrom(theirs, c, k);
}

/* ---------- Flashcards ---------- */

export type Grade = 0 | 1 | 2 | 3; // again, hard, good, easy
const DAY = 86_400_000;

/** SM-2 style scheduling. Returns the new review state. */
export function schedule(prev: Quote['review'], grade: Grade, now = Date.now()): NonNullable<Quote['review']> {
  const ease = Math.max(1.3, (prev?.ease ?? 2.5) + [-0.2, -0.15, 0, 0.15][grade]);
  let interval: number;
  if (grade === 0) interval = 0;
  else if (!prev || prev.interval === 0) interval = grade === 1 ? 1 : grade === 2 ? 1 : 3;
  else interval = Math.round(prev.interval * (grade === 1 ? 1.2 : grade === 2 ? ease : ease * 1.3));
  // "Again" comes back in ten minutes; everything else at the start of a day.
  const due = grade === 0 ? now + 10 * 60_000 : now + interval * DAY;
  return { due, interval, ease };
}

export const isDue = (q: Quote, now = Date.now()) => !q.review || q.review.due <= now;

/** Hide the most telling words of a quote: the longest uncommon ones. */
export function cloze(text: string, count = 2): { parts: { text: string; hidden: boolean }[] } {
  const COMMON = new Set('which there their would could should about these those where while after before other because through between'.split(' '));
  const tokens = text.split(/(\s+)/);
  const ranked = tokens
    .map((t, i) => ({ i, w: t.replace(/[^\p{L}’'-]/gu, '') }))
    .filter((x) => x.w.length >= 5 && !COMMON.has(x.w.toLowerCase()))
    .sort((a, b) => b.w.length - a.w.length)
    .slice(0, Math.max(1, Math.min(count, Math.floor(tokens.length / 12) + 1)))
    .map((x) => x.i);
  const hide = new Set(ranked);
  return { parts: tokens.map((t, i) => ({ text: t, hidden: hide.has(i) })) };
}

/* ---------- Where a new book starts ---------- */

const FRONT =
  /^(opening( pages)?|cover|title( page)?|half[- ]title|copyright|imprint|contents|table of contents|dedication|epigraph|also by\b|by the same author|praise for\b|about the (author|publisher)|frontispiece|maps?)$/i;

/**
 * An editor's or translator's matter rather than the work itself: introductions, notes, glossaries and the like,
 * which have no events of the story in them. Only the whole title counts, so "Notes from Underground" is the work.
 */
const APPARATUS = new RegExp(
  '^(' +
    [
      "(editor|translator)[’'s]* (introduction|note|preface)",
      '(general |critical )?introduction',
      '(a )?notes? on (the )?(text|translation|translator|sources|names|pronunciation|spelling|editions?)',
      'foreword',
      'afterword',
      '(explanatory |textual |editorial |end)?notes',
      'glossary( of names)?',
      'acknowledg(e)?ments?',
      '(select(ed)? )?bibliography',
      '(suggestions for )?further reading',
      'index( of names)?',
      'appendix|appendices',
      'chronology',
      'maps?|list of (maps|illustrations)',
      'about the (author|translator|editor)',
      '(a )?(guide to )?pronunciation( guide)?',
      'family trees?|genealog(y|ies)',
    ].join('|') +
    ')(\\s+([ivxlc]+|\\d+|[a-z]))?\\s*([:.,–—-].*)?$',
  'i',
);
export const isApparatus = (title: string) => APPARATUS.test(title.replace(/\s+/g, ' ').trim());

/** The first chapter worth reading: skips the cover, copyright page, contents and the like. */
export function firstRealChapter(chapters: Chapter[]): number {
  for (let i = 0; i < chapters.length; i++) if (!FRONT.test(chapters[i].title.trim())) return i;
  return 0;
}
