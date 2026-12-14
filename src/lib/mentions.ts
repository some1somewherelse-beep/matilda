import { sentenceEndAfter, sentenceStartBefore, type Tokenized } from './rsvp';

/** A token's word with its case kept: no surrounding punctuation, no possessive. */
export function nameCore(raw: string): string {
  return raw
    .replace(/[‘’]/g, "'")
    .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')
    .replace(/'s?$/i, '');
}

const capitalised = (w: string) => /^\p{Lu}\p{Ll}/u.test(w) || /^\p{Lu}$/u.test(w);

/**
 * Whether a word reads as a name in this book: it appears with a capital letter in the
 * middle of a sentence and seldom, if ever, in lower case.
 */
export function isName(tk: Tokenized, word: string): boolean {
  const w = nameCore(word);
  if (w.length < 2 || !capitalised(w)) return false;
  const low = w.toLowerCase();
  let mid = 0;
  let lower = 0;
  for (const t of tk.tokens) {
    const c = nameCore(t.text);
    if (c === w && !t.sentenceStart) mid++;
    else if (c === low) lower++;
  }
  return mid > 0 && lower <= mid / 4;
}

/** Whether the name never appears in lower case, so it's unlikely to be in a dictionary. */
export function neverLowerCase(tk: Tokenized, word: string): boolean {
  const low = nameCore(word).toLowerCase();
  return !tk.tokens.some((t) => nameCore(t.text) === low);
}

export interface Mention {
  /** Token index of the name. */
  index: number;
  chapter: number;
  page?: string;
  sentence: string;
}

/** Token indices where the name appears (case-sensitive, possessives included). */
export function mentionsOf(tk: Tokenized, word: string): number[] {
  const w = nameCore(word);
  const out: number[] = [];
  if (!w) return out;
  tk.tokens.forEach((t, i) => {
    if (nameCore(t.text) === w) out.push(i);
  });
  return out;
}

/** The sentence around a token, trimmed to about 40 words around it. */
export function sentenceAround(tk: Tokenized, i: number, max = 40): string {
  let a = sentenceStartBefore(tk.tokens, i);
  let b = sentenceEndAfter(tk.tokens, i);
  const lead = a < i - max / 2;
  const tail = b > i + max / 2;
  if (lead) a = i - max / 2;
  if (tail) b = i + max / 2;
  const text = tk.tokens
    .slice(a, b + 1)
    .map((t) => t.text)
    .join(' ');
  return (lead ? '… ' : '') + text + (tail ? ' …' : '');
}

/**
 * "Earlier in the book": the first mention of a name and the two most recent before
 * the reader's place, skipping the sentence the reader is in.
 */
export function earlierMentions(tk: Tokenized, word: string, before: number): { total: number; picks: Mention[] } {
  const cut = sentenceStartBefore(tk.tokens, Math.min(before, tk.tokens.length - 1));
  const all = mentionsOf(tk, word).filter((i) => i < cut);
  // One mention per sentence: a name repeated within a sentence is the same moment.
  const seen = new Set<number>();
  const uniq = all.filter((i) => {
    const s = sentenceStartBefore(tk.tokens, i);
    if (seen.has(s)) return false;
    seen.add(s);
    return true;
  });
  const chosen = uniq.length <= 3 ? uniq : [uniq[0], ...uniq.slice(-2)];
  return {
    total: uniq.length,
    picks: chosen.map((i) => ({ index: i, chapter: tk.tokens[i].chapter, page: tk.tokens[i].page, sentence: sentenceAround(tk, i) })),
  };
}

/** Tracker notes that mention this name, latest chapter first, from chapters up to `upTo`. */
export function trackerNotes(
  trackers: ({ characters: { name: string; note: string }[] } | undefined)[],
  word: string,
  upTo: number,
): { chapter: number; name: string; note: string }[] {
  const w = nameCore(word).toLowerCase();
  const out: { chapter: number; name: string; note: string }[] = [];
  for (let c = Math.min(upTo, trackers.length - 1); c >= 0; c--) {
    for (const x of trackers[c]?.characters ?? []) {
      const parts = x.name
        .toLowerCase()
        .split(/[^\p{L}'’]+/u)
        .map((s) => s.replace(/['’]s?$/, ''));
      if (parts.includes(w)) out.push({ chapter: c, name: x.name, note: x.note });
    }
  }
  return out;
}

/** "Book 3, page 41", or just "Book 3" when the book has no printed pages. */
export function placeLabel(book: { chapters: { title: string }[] }, tk: Tokenized, i: number): string {
  const t = tk.tokens[i];
  const title = book.chapters[t?.chapter ?? 0]?.title ?? '';
  return t?.page ? `${title}, page ${t.page}` : title;
}
