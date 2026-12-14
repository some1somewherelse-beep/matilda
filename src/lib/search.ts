import type { BookMeta, Chapter, Progress, Quote } from './types';

/** Lower case, accents off and curly quotes straightened, for matching titles and notes. */
export const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ');

/**
 * A pattern for finding the words of a query in running text: any case, any run of spaces or line breaks
 * between words (so a phrase can cross a verse line), and straight or curly quotes and dashes alike.
 */
export function queryPattern(q: string): RegExp | null {
  const term = q.trim();
  if (!term) return null;
  const src = Array.from(term)
    .map((ch) => {
      if (/\s/.test(ch)) return '\\s+';
      if (/['‘’`]/.test(ch)) return "['‘’`]";
      if (/["“”]/.test(ch)) return '["“”]';
      if (/[-‐–—]/.test(ch)) return '[-‐–—]';
      return ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    })
    .join('')
    .replace(/(\\s\+)+/g, '\\s+');
  return new RegExp(src, 'giu');
}

/** Which word of a paragraph (counted the way the reader counts them) the character at `at` falls in. */
export function wordIndexAt(text: string, at: number): number {
  const pre = text.slice(0, at);
  const n = pre.split(/\s+/).filter(Boolean).length;
  return /\S$/.test(pre) ? n - 1 : n;
}

const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length;
const flat = (s: string) => s.replace(/\s+/g, ' ');

export interface TextHit {
  chapter: number;
  /** Token index of the first word of the match, as the reader counts tokens. */
  at: number;
  before: string;
  hit: string;
  after: string;
}

/** Every place a query appears in a book's text, with a little of the text around it. Lists at most `limit`, counts them all. */
export function findInBook(chapters: Chapter[], q: string, limit = 5): { hits: TextHit[]; total: number } {
  const re = queryPattern(q);
  const hits: TextHit[] = [];
  let total = 0;
  if (!re || q.trim().length < 3) return { hits, total };
  let token = 0;
  chapters.forEach((ch, c) => {
    for (const p of ch.paras) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(p.text))) {
        if (m[0].length === 0) {
          re.lastIndex++;
          continue;
        }
        total++;
        if (hits.length < limit) {
          const a = m.index;
          const b = a + m[0].length;
          let before = p.text.slice(Math.max(0, a - 60), a);
          if (a > 60) before = '…' + before.replace(/^\S*\s/, '');
          let after = p.text.slice(b, b + 80);
          if (b + 80 < p.text.length) after = after.replace(/\s\S*$/, '') + '…';
          hits.push({ chapter: c, at: token + Math.max(0, wordIndexAt(p.text, a)), before: flat(before), hit: flat(m[0]), after: flat(after) });
        }
      }
      token += wordsIn(p.text);
    }
  });
  return { hits, total };
}

export interface BookHit {
  book: BookMeta;
  /** Share of the book read, 0 to 100. */
  pct: number;
}

/** Books whose title or author contains the query; titles that start with it come first. */
export function matchBooks(books: BookMeta[], progress: Record<string, Progress>, q: string): BookHit[] {
  const term = fold(q.trim());
  if (!term) return [];
  const starts = (b: BookMeta) =>
    fold(b.title)
      .replace(/^(the|a|an) /, '')
      .startsWith(term) || fold(b.title).startsWith(term)
      ? 0
      : 1;
  return books
    .filter((b) => fold(`${b.title} ${b.author ?? ''}`).includes(term))
    .sort((a, b) => starts(a) - starts(b))
    .map((book) => ({ book, pct: Math.min(100, Math.round(((progress[book.id]?.index ?? 0) / Math.max(1, book.wordCount)) * 100)) }));
}

export interface ChapterHit {
  book: BookMeta;
  chapter: number;
  title: string;
}

/** Chapters, across every book, whose titles contain the query. */
export function matchChapters(books: BookMeta[], titles: Record<string, string[]>, q: string, limit = 12): ChapterHit[] {
  const term = fold(q.trim());
  if (term.length < 2) return [];
  const out: ChapterHit[] = [];
  for (const book of books) {
    const list = titles[book.id] ?? [];
    for (let i = 0; i < list.length && out.length < limit; i++) if (fold(list[i]).includes(term)) out.push({ book, chapter: i, title: list[i] });
  }
  return out;
}

/** Saved quotes whose words, note or tags contain the query. */
export function matchQuotes(quotes: Quote[], q: string, limit = 8): Quote[] {
  const term = fold(q.trim());
  if (term.length < 2) return [];
  return quotes.filter((x) => [x.text, x.note, ...(x.tags ?? [])].some((s) => s && fold(s).includes(term))).slice(0, limit);
}

const wordKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, '');

/**
 * Where a saved quote starts among a book's tokens, looking between `from` and `to`, or -1.
 * Works for quotes of any length (a single saved word too); punctuation and case are ignored.
 */
export function quoteStart(tokens: { text: string }[], quote: string, from = 0, to = tokens.length): number {
  const want = quote.split(/\s+/).map(wordKey).filter(Boolean).slice(0, 8);
  if (!want.length) return -1;
  const end = Math.min(to, tokens.length);
  outer: for (let i = Math.max(0, from); i < end; i++) {
    if (wordKey(tokens[i].text) !== want[0]) continue;
    let j = i;
    for (const w of want) {
      while (j < tokens.length && wordKey(tokens[j].text) === '') j++;
      if (j >= tokens.length || wordKey(tokens[j].text) !== w) continue outer;
      j++;
    }
    return i;
  }
  return -1;
}

/**
 * The place to open a saved quote at: its saved word when that still matches, else the quote found
 * inside its chapter, else anywhere in the book; failing that the start of its chapter (`exact` false).
 */
export function quotePlace(
  tk: { tokens: { text: string }[]; chapterStart: number[] },
  chapterTitles: string[],
  q: Pick<Quote, 'text' | 'at' | 'chapterTitle'>,
): { index: number; exact: boolean } | null {
  const n = tk.tokens.length;
  if (q.at !== undefined && q.at >= 0 && q.at < n) {
    const i = quoteStart(tk.tokens, q.text, Math.max(0, q.at - 3), q.at + 4);
    if (i >= 0) return { index: i, exact: true };
  }
  const c = chapterTitles.indexOf(q.chapterTitle);
  if (c >= 0) {
    const i = quoteStart(tk.tokens, q.text, tk.chapterStart[c], tk.chapterStart[c + 1] ?? n);
    if (i >= 0) return { index: i, exact: true };
  }
  const anywhere = quoteStart(tk.tokens, q.text);
  if (anywhere >= 0) return { index: anywhere, exact: true };
  return c >= 0 ? { index: tk.chapterStart[c], exact: false } : null;
}
