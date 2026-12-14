import type { Tokenized } from './rsvp';

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Normalised words: "sea-nymph," gives "sea" and "nymph", and quote marks at either end
 * of a word are dropped, the same way for the quotation and for the book.
 */
export const quoteWords = (s: string) =>
  norm(s)
    .split(' ')
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean);

/** Every word of the book, flattened from its tokens, with the token each came from. Built once per book. */
const flat = new WeakMap<Tokenized, { words: string[]; tok: number[] }>();
function wordsOf(tk: Tokenized) {
  let f = flat.get(tk);
  if (!f) {
    const words: string[] = [];
    const tok: number[] = [];
    tk.tokens.forEach((t, i) => {
      for (const w of quoteWords(t.text)) {
        words.push(w);
        tok.push(i);
      }
    });
    f = { words, tok };
    flat.set(tk, f);
  }
  return f;
}

export interface QuoteMatch {
  /** First and last token of the match (inclusive). */
  start: number;
  end: number;
  /** The book's own words for the quotation. */
  text: string;
}

/**
 * Where a quotation is in the book, checked word for word: every word must match, in order,
 * ignoring only punctuation, case and spacing. Returns null if the words aren't there.
 */
export function matchQuote(tk: Tokenized, quote: string, from = 0, to = tk.tokens.length): QuoteMatch | null {
  const want = quoteWords(quote);
  if (want.length < 3) return null;
  const { words, tok } = wordsOf(tk);
  // The first word at or after token `from`.
  let lo = 0;
  let hi = tok.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tok[mid] < from) lo = mid + 1;
    else hi = mid;
  }
  outer: for (let i = lo; i <= words.length - want.length && tok[i] < to; i++) {
    for (let j = 0; j < want.length; j++) if (words[i + j] !== want[j]) continue outer;
    const start = tok[i];
    const end = tok[i + want.length - 1];
    if (end >= to) return null;
    const text = tk.tokens
      .slice(start, end + 1)
      .map((t) => t.text)
      .join(' ');
    return { start, end, text };
  }
  return null;
}

/**
 * Where a quotation starts in the book, as a token index, or -1 if the words
 * aren't there. Punctuation and spacing are ignored; every word must match.
 */
export function locateQuote(tk: Tokenized, quote: string, from = 0, to = tk.tokens.length): number {
  return matchQuote(tk, quote, from, to)?.start ?? -1;
}

/** Whether the words of a quotation appear, in order and unbroken, in a text (ignoring punctuation and case). */
export function quoteInText(quote: string, text: string): boolean {
  const q = quoteWords(quote).join(' ');
  return q.split(' ').length >= 3 && ` ${quoteWords(text).join(' ')} `.includes(` ${q} `);
}
