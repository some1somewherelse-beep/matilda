import type { Para } from './types';

// Text clean-up for reading: the things that trip up a word-by-word reader.

const LIGATURES: Record<string, string> = {
  'ﬀ': 'ff', 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬃ': 'ffi', 'ﬄ': 'ffl', 'ﬅ': 'st', 'ﬆ': 'st',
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

/**
 * Clean one line. Returns null for lines that are only a number (page or
 * line numbers, lower-case roman page numbers); upper-case roman numerals are
 * kept because they head chapters.
 */
export function stripLineNumber(line: string, numbered: boolean): string | null {
  if (/^\s*(\d{1,4}|[ivxlc]{1,6})\s*$/.test(line)) return null;
  if (!numbered) return line;
  const t = line.match(TRAILING_NUM);
  if (t && Number(t[2]) % 5 === 0) return t[1];
  const h = line.match(LEADING_NUM);
  if (h && Number(h[1]) % 5 === 0) return h[2];
  return line;
}

export function stripLineNumbers(lines: string[]): string[] {
  const numbered = hasLineNumbers(lines);
  return lines.map((l) => stripLineNumber(l, numbered)).filter((l): l is string => l !== null);
}

/** Remove footnote/endnote markers: "word.12", "word[3]", "word*", "word†". */
export function stripFootnoteMarkers(s: string): string {
  return s
    .replace(/\[(\d{1,3}|[a-z])\]/g, '')
    .replace(/([a-zÀ-ɏ][.,;:!?’”"')]?)(\d{1,3})(?=\s|$)/g, '$1')
    .replace(/([\p{L}.,;:!?’”"')])[*†‡§¹²³⁴⁵⁶⁷⁸⁹⁰]+(?=\s|$)/gu, '$1');
}

/** Join words broken across lines: "compli-\ncated" → "complicated". */
export function joinHyphenation(s: string): string {
  return s.replace(/(\p{Ll})[-‐]\n\s*(\p{Ll})/gu, '$1$2');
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
  return pages.map((p) =>
    p.filter((l, i) => !(bad.has(key(l)) && (i < 2 || i >= p.length - 2))),
  );
}

export function cleanParagraph(s: string, o: CleanOptions): string {
  let t = normalizeChars(s);
  if (o.removeFootnoteMarkers) t = stripFootnoteMarkers(t);
  return t.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
}

/** Document-wide clean-up applied to every importer's output. */
export function cleanParas(paras: Para[], o: CleanOptions): Para[] {
  let out = paras.map((p) => ({ ...p, text: cleanParagraph(p.text, o) }));
  if (o.removeLineNumbers) {
    // Look at every line in the book at once so the "every five lines"
    // pattern is visible, then clean each paragraph's lines.
    const numbered = hasLineNumbers(out.flatMap((p) => p.text.split('\n')));
    out = out.map((p) => {
      const lines = p.text.split('\n');
      const keep = lines.map((l) => stripLineNumber(l, numbered));
      const pages = p.linePages?.filter((_, i) => keep[i] !== null);
      return {
        ...p,
        text: keep.filter((l): l is string => l !== null).join('\n').trim(),
        linePages: pages,
      };
    });
  }
  return out.filter((p) => p.text.length > 0);
}
