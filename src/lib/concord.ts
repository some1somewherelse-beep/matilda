import type { Tokenized } from './rsvp';

// ---- Full-text search ---------------------------------------------------

export interface SearchHit {
  /** Global paragraph index. */
  para: number;
  chapter: number;
  /** Token index of the first word of the match. */
  index: number;
  before: string;
  hit: string;
  after: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A pattern for what the reader typed: case-insensitive, any run of spaces or line
 * breaks between words (verse keeps its line breaks), and straight or curly quotes alike.
 */
export function searchPattern(query: string): RegExp | null {
  const q = query.trim().replace(/\s+/g, ' ');
  if (!q) return null;
  const src = escapeRe(q).replace(/ /g, '\\s+').replace(/['‘’]/g, "['‘’]").replace(/["“”]/g, '["“”]').replace(/[-–—]/g, '[-–—]');
  return new RegExp(src, 'giu');
}

/** Which token of the paragraph a character offset falls in (counting words as the tokenizer does). */
function wordCounter(text: string) {
  let pos = 0;
  let words = 0;
  return (at: number) => {
    for (; pos < at; pos++) if (!/\s/.test(text[pos]) && (pos === 0 || /\s/.test(text[pos - 1]))) words++;
    // Inside a word: that word, which was counted when it started.
    return at > 0 && !/\s/.test(text[at - 1]) ? words - 1 : words;
  };
}

/** Every match of a query in the book, in book order, up to `limit`. */
export function searchBook(tk: Tokenized, query: string, limit = 2000): { hits: SearchHit[]; more: boolean } {
  const re = searchPattern(query);
  const hits: SearchHit[] = [];
  if (!re) return { hits, more: false };
  for (let p = 0; p < tk.paras.length; p++) {
    const para = tk.paras[p];
    re.lastIndex = 0;
    let wordAt: ((at: number) => number) | null = null;
    let m: RegExpExecArray | null;
    while ((m = re.exec(para.text))) {
      if (!m[0]) {
        re.lastIndex++;
        continue;
      }
      if (hits.length >= limit) return { hits, more: true };
      wordAt ??= wordCounter(para.text);
      const at = m.index;
      const end = at + m[0].length;
      const flat = (s: string) => s.replace(/\s+/g, ' ');
      hits.push({
        para: p,
        chapter: para.chapter,
        index: tk.paraStart[p] + Math.max(0, wordAt(at)),
        // Snippets start and end on whole words.
        before: at > 60 ? '…' + flat(para.text.slice(at - 60, at)).replace(/^\S*\s/, '') : flat(para.text.slice(0, at)),
        hit: flat(m[0]),
        after: end + 80 < para.text.length ? flat(para.text.slice(end, end + 80)).replace(/\s\S*$/, '') + '…' : flat(para.text.slice(end)),
      });
    }
  }
  return { hits, more: false };
}

// ---- Tracing a word -----------------------------------------------------

/** A word as it is compared: lower case, without surrounding punctuation or a possessive. */
export function coreWord(raw: string): string {
  return raw
    .replace(/[‘’]/g, "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
    .replace(/'s$/i, '')
    .toLowerCase();
}

const VOWEL = /[aeiou]/;

/** The plain forms a word could come from: lights → light, lighted → light, moving → move, stopped → stop, carried → carry. */
export function baseForms(word: string): Set<string> {
  const w = word.toLowerCase();
  const out = new Set<string>([w]);
  const add = (stem: string, alsoE = true) => {
    if (stem.length < 3 || !VOWEL.test(stem.replace(/y$/, 'i'))) return;
    out.add(stem);
    if (alsoE && !stem.endsWith('e')) out.add(stem + 'e');
    // stopped → stopp → stop
    if (stem.length >= 4 && stem.at(-1) === stem.at(-2) && !/[aeiouls]/.test(stem.at(-1)!)) out.add(stem.slice(0, -1));
  };
  if (/ies$|ied$/.test(w)) add(w.slice(0, -3) + 'y', false);
  if (/iest$/.test(w)) add(w.slice(0, -4) + 'y', false);
  if (/ier$/.test(w)) add(w.slice(0, -3) + 'y', false);
  if (/ily$/.test(w)) add(w.slice(0, -3) + 'y', false);
  if (/[^s]s$/.test(w)) add(w.slice(0, -1), false);
  if (/(?:s|x|z|ch|sh|o)es$/.test(w)) add(w.slice(0, -2), false);
  if (/ed$/.test(w)) add(w.slice(0, -2));
  if (/ing$/.test(w)) add(w.slice(0, -3));
  if (/er$/.test(w)) add(w.slice(0, -2));
  if (/est$/.test(w)) add(w.slice(0, -3));
  if (/ly$/.test(w)) add(w.slice(0, -2), false);
  return out;
}

/** Whether two words look like forms of each other. */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const fa = baseForms(a);
  for (const x of baseForms(b)) if (fa.has(x)) return true;
  return false;
}

export interface Trace {
  word: string;
  /** Token index of each use, in book order. */
  hits: number[];
  /** Uses per chapter. */
  perChapter: number[];
  chaptersWithUse: number;
  /** The forms found, most used first (just the word itself without other forms). */
  forms: { form: string; count: number }[];
}

/** Every use of a single word in the book, optionally counting other forms of it too. */
export function traceWord(tk: Tokenized, word: string, otherForms = false): Trace {
  const w = coreWord(word);
  const perChapter = tk.chapterStart.map(() => 0);
  const hits: number[] = [];
  const forms = new Map<string, number>();
  const verdict = new Map<string, boolean>();
  if (w)
    tk.tokens.forEach((t, i) => {
      // A hyphenated or dashed token ("sea-grey", "fog—and") can hold the word as one part.
      for (const part of t.text.split(/[-–—/]+/)) {
        const c = coreWord(part);
        if (!c) continue;
        let ok = verdict.get(c);
        if (ok === undefined) {
          ok = c === w || (otherForms && sameWord(c, w));
          verdict.set(c, ok);
        }
        if (ok) {
          hits.push(i);
          perChapter[t.chapter]++;
          forms.set(c, (forms.get(c) ?? 0) + 1);
          break;
        }
      }
    });
  return {
    word: w,
    hits,
    perChapter,
    chaptersWithUse: perChapter.filter((n) => n > 0).length,
    forms: [...forms].map(([form, count]) => ({ form, count })).sort((a, b) => b.count - a.count),
  };
}

/** Whether a search query is a single word worth tracing. */
export function isSingleWord(q: string): boolean {
  return /^[\p{L}][\p{L}'’-]*[\p{L}]$/u.test(q.trim()) && q.trim().length >= 3;
}
