import type { Para } from './types';
import { fillLineNos } from './lines';

// Text clean-up for reading: the things that trip up a word-by-word reader.

const LIGATURES: Record<string, string> = {
  ﬀ: 'ff',
  ﬁ: 'fi',
  ﬂ: 'fl',
  ﬃ: 'ffi',
  ﬄ: 'ffl',
  ﬅ: 'st',
  ﬆ: 'st',
};

/** Normalise characters that render oddly or split words. */
export function normalizeChars(s: string): string {
  return s
    .replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c] ?? c)
    .replace(/[­​‌‍⁠﻿]/g, '') // soft hyphen, zero-width
    .replace(/ | | /g, ' ')
    .replace(/\r\n?/g, '\n');
}

export interface CleanOptions {
  removeLineNumbers: boolean;
  removeFootnoteMarkers: boolean;
}

const TRAILING_NUM = /^(.*\S)\s{1,}(\d{1,4})\s*$/;
const LEADING_NUM = /^\s*(\d{1,4})\s{1,}(\S.*)$/;

/**
 * Detect margin line numbers that verse translations print every 5 or 10
 * lines (e.g. Emily Wilson's Odyssey). Only true when the pattern is clear,
 * so ordinary numbers in prose are left alone.
 */
export function hasLineNumbers(lines: string[]): boolean {
  let candidates = 0;
  let fives = 0;
  for (const l of lines) {
    const t = l.match(TRAILING_NUM);
    const h = t ? null : l.match(LEADING_NUM);
    const n = t ? Number(t[2]) : h ? Number(h[1]) : null;
    if (n === null) continue;
    candidates++;
    if (n % 5 === 0) fives++;
  }
  return candidates >= 6 && fives / candidates >= 0.6 && candidates / Math.max(1, lines.length) > 0.03;
}

const LONE_NUM = /^\s*(\d{1,4}|[ivxlc]{1,6})\s*$/;

/**
 * Clean one line: with margin line numbers, strip the number. Returns null
 * for a line that is only a margin number. Other lines that are only a number
 * are kept here (table figures, years, numbered headings); page numbers are
 * found from their context by stripPageNumbers.
 */
export function stripLineNumber(line: string, numbered: boolean): string | null {
  return splitLineNumber(line, numbered).text;
}

/** A line and the margin number printed beside it, if any. */
function splitLineNumber(line: string, numbered: boolean): { text: string | null; n?: number } {
  if (!numbered) return { text: line };
  const lone = line.match(LONE_NUM);
  if (lone) return /^\d+$/.test(lone[1]) && Number(lone[1]) % 5 === 0 ? { text: null, n: Number(lone[1]) } : { text: line };
  const t = line.match(TRAILING_NUM);
  if (t && Number(t[2]) % 5 === 0) return { text: t[1], n: Number(t[2]) };
  const h = line.match(LEADING_NUM);
  if (h && Number(h[1]) % 5 === 0) return { text: h[2], n: Number(h[1]) };
  return { text: line };
}

export function stripLineNumbers(lines: string[]): string[] {
  const numbered = hasLineNumbers(lines);
  return lines.map((l) => stripLineNumber(l, numbered)).filter((l): l is string => l !== null);
}

function romanToNumber(s: string): number {
  const v: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  let total = 0;
  for (let i = 0; i < s.length; i++) total += v[s[i]] < (v[s[i + 1]] ?? 0) ? -v[s[i]] : v[s[i]];
  return total;
}

/**
 * Lines that are only a number and sit where page numbers would: a run of at
 * least three going up by one or two, a page's worth of words apart.
 * Headings, table figures, years and numbered sections are left alone.
 * Returns the lines to drop as "paragraph:line" keys, counting through all the
 * given lists in order.
 */
export function pageNumberLines(paras: Para[]): Set<string> {
  const cands: { key: string; v: number; roman: boolean; w: number }[] = [];
  let words = 0;
  paras.forEach((p, pi) => {
    p.text.split('\n').forEach((l, li) => {
      const m = !p.heading && l.match(LONE_NUM);
      if (m) {
        const roman = !/^\d/.test(m[1]);
        cands.push({ key: `${pi}:${li}`, v: roman ? romanToNumber(m[1]) : Number(m[1]), roman, w: words });
      } else words += l.split(/\s+/).filter(Boolean).length;
    });
  });
  const out = new Set<string>();
  const linked = (a: (typeof cands)[number], b: (typeof cands)[number]) =>
    a.roman === b.roman && b.v - a.v >= 1 && b.v - a.v <= 2 && b.w - a.w >= 60 && b.w - a.w <= 1500;
  let run: typeof cands = [];
  const end = () => {
    // Years (1914, 1915…) need a longer run before they count as pages.
    if (run.length >= 3 && (run[0].v < 1000 || run.length >= 6)) for (const c of run) out.add(c.key);
    run = [];
  };
  for (const c of cands) {
    if (run.length && !linked(run[run.length - 1], c)) end();
    run.push(c);
  }
  end();
  return out;
}

/** Remove footnote/endnote markers: "word.12", "word[3]", "word*", "word†". */
export function stripFootnoteMarkers(s: string): string {
  return (
    s
      .replace(/\[(\d{1,3}|[a-z])\]/g, '')
      // Digits glued after a word's closing punctuation: "sea.12 Then", "argues,3 that".
      // Never after abbreviations that take a number ("p.12", "No.5", "s.12", "l.23"), and
      // never digits glued to letters ("mp3", "covid19", "year2").
      .replace(/(\p{L}*\p{Ll})([.!?,;:]["'’”)]*)(\d{1,3})(?=\s|$)/gu, (m, word: string, punct: string, _d: string, at: number, all: string) => {
        if (ABBREVIATIONS.has(word.toLowerCase())) return m;
        const next = all.slice(at + m.length).match(/^\s*(\S)?/)?.[1];
        if (/^[.!?]/.test(punct) && next && !/[\p{Lu}“‘"'(\[]/u.test(next)) return m;
        return word + punct;
      })
      .replace(/([\p{L}.,;:!?’”"')])[*†‡§]+(?=\s|$)/gu, '$1')
      // Superscript note numbers; ² and ³ after a unit or symbol stay ("km²", "mc²", "x³").
      .replace(/(\p{L}*)([.,;:!?’”"')]?)([¹²³⁴⁵⁶⁷⁸⁹⁰]+)(?=\s|$|[.,;:!?)])/gu, (m, word: string, punct: string, sup: string) => {
        if (!word && !punct) return m;
        if (!punct && /^[²³]$/.test(sup) && word.length <= 3) return m;
        return word + punct;
      })
  );
}

const ABBREVIATIONS = new Set(
  'p pp no nos s ss l ll v vv vol vols ch chap chs fig figs art arts para paras sec secs n nn ed eds col cols eq eqs op cap tab pl pt pts bk sc ver f ff r rr ps cl reg ex'.split(
    ' ',
  ),
);

/** Join words broken across lines: "compli-\ncated" → "complicated". */
export function joinHyphenation(s: string): string {
  return s.replace(/(\p{Ll})[-‐]\n\s*(\p{Ll})/gu, '$1$2');
}

/** What the rest of a book says about hyphenated words, for rejoining words split at a line end. */
export interface HyphenWords {
  /** Hyphenated words seen inside a line ("drawing-room"), lower case. */
  compounds: Set<string>;
  /** Plain words seen inside a line, lower case. */
  words: Set<string>;
  /** Keep every line-end hyphen (texts wrapped between words, like Project Gutenberg's). */
  keepAll?: boolean;
}

export function hyphenWords(text: string, keepAll = false): HyphenWords {
  const compounds = new Set<string>();
  const words = new Set<string>();
  for (const line of text.split('\n')) {
    // The last word of a line may be a broken half: leave it out.
    const ws = line.trim().split(/\s+/).slice(0, -1);
    for (const raw of ws) {
      const w = raw.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
      if (!w) continue;
      if (/^\p{L}+(?:[-‐]\p{L}+)+$/u.test(w)) compounds.add(w.replace(/‐/g, '-'));
      else if (/^\p{L}+$/u.test(w)) words.add(w);
    }
  }
  return { compounds, words, keepAll };
}

const SUSPENDED = new Set(['and', 'or', 'nor', 'to', 'but', 'as', 'versus', 'vs', 'than']);

/**
 * Join a line ending in a hyphen to the next: "compli-" + "cated" →
 * "complicated", but "drawing-" + "room" → "drawing-room" when the book
 * writes it that way (or both halves are words), and "pre-" + "and post-war"
 * keeps its suspended hyphen.
 */
export function joinBroken(left: string, right: string, hw?: HyphenWords): string {
  const a = left.match(/(\p{L}+)[-‐]$/u)?.[1];
  const b = right.match(/^\p{L}+/u)?.[0];
  if (!a || !b || !/^\p{Ll}/u.test(b)) return left + ' ' + right;
  const lb = b.toLowerCase();
  if (SUSPENDED.has(lb) || /^\p{L}+[-‐]\p{L}/u.test(right)) return left + ' ' + right;
  const la = a.toLowerCase();
  const keep = () => left.replace(/‐$/, '-') + right;
  if (!hw) return left.slice(0, -1) + right;
  if (hw.keepAll || hw.compounds.has(`${la}-${lb}`)) return keep();
  if (hw.words.has(la + lb)) return left.slice(0, -1) + right;
  if (la.length >= 3 && lb.length >= 3 && hw.words.has(la) && hw.words.has(lb)) return keep();
  return left.slice(0, -1) + right;
}

/** Lines repeated on many pages (running heads, footers) are removed. */
export function stripRunningHeads(pages: string[][]): string[][] {
  if (pages.length < 4) return pages;
  const key = (l: string) => l.trim().toLowerCase().replace(/\d+/g, '#');
  const counts = new Map<string, number>();
  for (const p of pages) {
    const edge = new Set([...p.slice(0, 2), ...p.slice(-2)].map(key));
    for (const k of edge) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const limit = Math.max(4, pages.length * 0.3);
  const bad = new Set([...counts].filter(([k, n]) => n >= limit && k.length > 0 && k.length < 60).map(([k]) => k));
  return pages.map((p) => p.filter((l, i) => !(bad.has(key(l)) && (i < 2 || i >= p.length - 2))));
}

export function cleanParagraph(s: string, o: CleanOptions): string {
  let t = normalizeChars(s);
  if (o.removeFootnoteMarkers) t = stripFootnoteMarkers(t);
  return t
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .trim();
}

/** Document-wide clean-up applied to every importer's output. */
export function cleanParas(paras: Para[], o: CleanOptions): Para[] {
  let out = paras.map((p) => ({ ...p, text: cleanParagraph(p.text, o) }));
  if (o.removeLineNumbers) {
    const pages = pageNumberLines(out);
    // Look at every line at once so the "every five lines" pattern is
    // visible, then clean each paragraph's lines. Headings keep their numbers ("BOOK 10").
    const numbered = hasLineNumbers(out.flatMap((p) => (p.heading ? [] : p.text.split('\n'))));
    out = out.map((p, pi) => {
      if (p.heading) return p;
      const text: string[] = [];
      const linePages: (string | undefined)[] = [];
      const lineNos: (number | undefined)[] = [];
      p.text.split('\n').forEach((l, li) => {
        if (pages.has(`${pi}:${li}`)) return;
        const r = splitLineNumber(l, numbered);
        if (r.text === null) {
          // A margin number on a line of its own belongs to the line before.
          if (r.n !== undefined && text.length && lineNos[text.length - 1] === undefined) lineNos[text.length - 1] = r.n;
          return;
        }
        text.push(r.text);
        linePages.push(p.linePages?.[li]);
        lineNos[text.length - 1] = r.n;
      });
      const next: Para = { ...p, text: text.join('\n').trim(), linePages: p.linePages ? linePages : undefined };
      if (numbered && lineNos.some((n) => n !== undefined)) next.lineNos = text.map((_, i) => lineNos[i]);
      else delete next.lineNos;
      if (!next.linePages) delete next.linePages;
      return next;
    });
    if (numbered) out = fillLineNos(out);
  }
  return out.filter((p) => p.text.length > 0);
}
