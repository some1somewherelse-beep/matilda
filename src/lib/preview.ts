import type { Tokenized } from './rsvp';
import { nameCore, sentenceAround } from './mentions';
import { isApparatus } from './study';

export interface PreviewName {
  name: string;
  /** Mentions in the chapter. */
  count: number;
  /** Not mentioned anywhere before this chapter. */
  isNew: boolean;
}

export interface PreviewWord {
  word: string;
  /** Token index of its first use in the chapter. */
  at: number;
  sentence: string;
}

export interface ChapterPreview {
  names: PreviewName[];
  words: PreviewWord[];
}

/** Hard words are only picked out of books long enough for "rare in this book" to mean something. */
export const MIN_BOOK_WORDS = 15000;
const MAX = 8;

// Capitalised mid-sentence, but titles, days and months rather than names.
const NOT_NAMES = new Set(
  (
    'Mr Mrs Ms Miss Dr Sir Madam Madame Mme Mlle Monsieur Messrs St Esq Prof Rev Lord Lady ' +
    'Monday Tuesday Wednesday Thursday Friday Saturday Sunday ' +
    'January February March April May June July August September October November December ' +
    'Chapter Book Part Canto Act Scene Volume ' +
    // Words always or often capitalised that are never names: the pronoun I, O, and words that open a line of verse or a speech.
    'I O Oh Ah Alas Ay Aye Nay Yes No But And Or Nor For Yet So Then Upon Thus Now Here There The A An This That These Those ' +
    'What When Where Why How Who Whom Whose Which If Though Although As At By In On Of To With From Thou Thee Thy Thine ' +
    'He She It We You They Me Him Her Us Them My His Its Our Your Their'
  ).split(' '),
);
// "I’ll", "I’m", "I’ve", "I’d": the pronoun I is capitalised wherever it falls.
const PRONOUN_I = /^I'(ll|m|ve|d|s)$/;

const capitalised = (w: string) => /^\p{Lu}\p{Ll}+$/u.test(w.replace(/['’-]/g, ''));
// Speech and asides start with a capital after a quotation mark or a dash.
const OPENS = /^[“"‘'«([—–-]/;

interface BookCounts {
  /** Case-kept word core: uses anywhere in the book. */
  exact: Map<string, number>;
  /** Lower-case core: uses in any case. */
  lower: Map<string, number>;
  /** Rough word family (wander, wandered, wandering): uses in any case. */
  family: Map<string, number>;
  /** Case-kept word core: token index of its first use. */
  first: Map<string, number>;
}

const cache = new WeakMap<Tokenized, BookCounts>();

/** A rough stem, so "wandered" counts with "wander" and "wanderings". */
export function family(w: string): string {
  const s = w.replace(/(ingly|edly|nesses|ness|ments|ment|ings|ing|ies|ied|ed|es|(?<=[^sui])s|ly)$/, '');
  return (s.length >= 4 ? s : w).replace(/e$/, '');
}

const PREFIX = /^(under|over|dis|mis|non|out|un|in|im|re)(?=\p{L}{4})/u;
const SUFFIX =
  /(nesses|ness|ments|ment|fully|ful|lessly|less|ations|ation|tions|tion|ities|ity|ably|able|ibly|ible|ously|ous|ively|ive|ally|al|ly|ings|ing|ed|es|s)$/;

/** Shorter words a long word is built from: "unwillingness" from "willing", "friendless" from "friend". */
export function roots(w: string): string[] {
  const out: string[] = [];
  const put = (x: string) => x.length >= 4 && x !== w && !out.includes(x) && out.push(x);
  // "steadily" from "steady", "worshipping" from "worship".
  const add = (x: string) => {
    put(x);
    if (x.endsWith('i')) put(x.slice(0, -1) + 'y');
    if (/([^aeiouls])\1$/.test(x)) put(x.slice(0, -1));
  };
  for (const base of [w, w.replace(PREFIX, '')]) {
    add(base);
    const once = base.replace(SUFFIX, '');
    add(once);
    add(once.replace(SUFFIX, ''));
  }
  return out;
}

function counts(tk: Tokenized): BookCounts {
  const hit = cache.get(tk);
  if (hit) return hit;
  const exact = new Map<string, number>();
  const lower = new Map<string, number>();
  const fam = new Map<string, number>();
  const first = new Map<string, number>();
  tk.tokens.forEach((t, i) => {
    if (tk.paras[t.para]?.heading) return;
    const c = nameCore(t.text);
    if (!c) return;
    const l = c.toLowerCase();
    if (!exact.has(c)) first.set(c, i);
    exact.set(c, (exact.get(c) ?? 0) + 1);
    lower.set(l, (lower.get(l) ?? 0) + 1);
    const f = family(l);
    fam.set(f, (fam.get(f) ?? 0) + 1);
  });
  const out = { exact, lower, family: fam, first };
  cache.set(tk, out);
  return out;
}

/** Whether token i starts a verse line (or any short broken line, as in letters). */
function lineStart(tk: Tokenized, i: number): boolean {
  const prev = tk.tokens[i - 1];
  return !prev || prev.para !== tk.tokens[i].para || prev.lineEnd;
}

/**
 * Before you start a chapter: the names you'll meet (capitalised mid-sentence, at least two
 * mentions in the chapter, marked new when not seen before) and the words rare in this book
 * (lower case, six letters or more, used at most twice in the whole book), each with its sentence.
 */
export function chapterPreview(tk: Tokenized, chapter: number, title?: string): ChapterPreview {
  // An introduction or notes names critics, editions and places in the play ("First Folio", "Arden"), not people to meet.
  const noNames = !!title && isApparatus(title);
  const start = tk.chapterStart[chapter];
  if (start === undefined) return { names: [], words: [] };
  const end = tk.chapterStart[chapter + 1] ?? tk.tokens.length;
  const book = counts(tk);

  // Names: count every use in the chapter, but only words seen capitalised mid-sentence qualify.
  const inChapter = new Map<string, { count: number; first: number }>();
  const midSentence = new Set<string>();
  const lowerHere = new Map<string, { at: number; word: string }>();
  for (let i = start; i < end; i++) {
    const t = tk.tokens[i];
    const para = tk.paras[t.para];
    if (para?.heading) continue;
    const c = nameCore(t.text);
    if (!c) continue;
    const seen = inChapter.get(c);
    if (seen) seen.count++;
    else inChapter.set(c, { count: 1, first: i });
    if (
      capitalised(c) &&
      c.length >= 2 &&
      !t.sentenceStart &&
      // A capital at the start of a line (verse, or the short lines of a speech or letter) says nothing about a name.
      !lineStart(tk, i) &&
      !OPENS.test(t.text) &&
      !/[:;]$/.test(tk.tokens[i - 1]?.text ?? '')
    )
      midSentence.add(c);
    // Hard words: plain lower-case letters only (no hyphens, apostrophes or digits).
    if (/^\p{Ll}{6,}$/u.test(c) && !lowerHere.has(c)) lowerHere.set(c, { at: i, word: c });
  }

  const names: (PreviewName & { first: number })[] = [];
  for (const c of midSentence) {
    const here = inChapter.get(c)!;
    if (noNames || here.count < 2 || NOT_NAMES.has(c) || PRONOUN_I.test(c)) continue;
    // A word mostly written in lower case elsewhere is an ordinary word at a line start or in a title.
    const exact = book.exact.get(c) ?? 0;
    const low = (book.lower.get(c.toLowerCase()) ?? 0) - exact;
    if (low > exact / 4) continue;
    names.push({ name: c, count: here.count, isNew: (book.first.get(c) ?? start) >= start, first: here.first });
  }
  names.sort((a, b) => b.count - a.count || a.first - b.first);

  const words: (PreviewWord & { uses: number })[] = [];
  if (tk.tokens.length > MIN_BOOK_WORDS) {
    for (const { at, word } of lowerHere.values()) {
      const uses = book.lower.get(word) ?? 0;
      // An everyday word in disguise: its family, or a word it's built from, is common in this book.
      if (uses > 2 || [word, ...roots(word)].some((r) => (book.family.get(family(r)) ?? 0) > 2)) continue;
      words.push({ word, at, sentence: sentenceAround(tk, at), uses });
    }
    // Rarest first, then longest; shown in the order they come.
    words.sort((a, b) => a.uses - b.uses || b.word.length - a.word.length || a.at - b.at);
  }

  return {
    names: names.slice(0, MAX).map(({ name, count, isNew }) => ({ name, count, isNew })),
    words: words
      .slice(0, MAX)
      .sort((a, b) => a.at - b.at)
      .map(({ word, at, sentence }) => ({ word, at, sentence })),
  };
}
