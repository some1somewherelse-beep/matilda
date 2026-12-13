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
 * Where a quotation starts in the book, as a token index, or -1 if the words
 * aren't there. Punctuation and spacing are ignored; the words must match.
 */
export function locateQuote(tk: Tokenized, quote: string, from = 0, to = tk.tokens.length): number {
  const want = norm(quote).split(' ').filter(Boolean);
  if (want.length < 3) return -1;
  // Match on the first eight words (long quotes may cross a paragraph or a verse line).
  const head = want.slice(0, Math.min(8, want.length));
  const words = tk.tokens.map((t) => norm(t.text));
  outer: for (let i = from; i <= to - head.length; i++) {
    if (words[i] !== head[0]) continue;
    let j = i;
    for (const w of head) {
      while (j < to && words[j] === '') j++;
      if (words[j] !== w) continue outer;
      j++;
    }
    return i;
  }
  return -1;
}

/** Whether the words of a quotation appear, in order and unbroken, in a text (ignoring punctuation and case). */
export function quoteInText(quote: string, text: string): boolean {
  const q = norm(quote);
  return q.split(' ').length >= 3 && ` ${norm(text)} `.includes(` ${q} `);
}
