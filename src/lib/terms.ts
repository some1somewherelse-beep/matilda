import type { Tokenized } from './rsvp';

/** An acronym or a defined term, with where the document defines it. */
export interface Term {
  /** As written in the text: "TOM", "Effective Date". */
  term: string;
  /** What it stands for, or the words that define it. */
  long: string;
  /** Token index of the definition. */
  index: number;
  kind: 'acronym' | 'defined';
}

const SKIP = new Set(['of', 'and', 'the', 'for', '&']);

/** Words as they appear, without the punctuation around them. */
const bare = (w: string) => w.replace(/^[^\p{L}\p{N}&]+|[^\p{L}\p{N}&]+$/gu, '');

/** The capital letters of an acronym, in order: "R&D" → RD, "KPIs" → KPI. */
const letters = (acr: string) => acr.replace(/s$/, '').replace(/[^\p{Lu}]/gu, '');

/**
 * How many of the trailing words spell out the letters, allowing small words
 * (of, and, the, for, &) in between; 0 when they don't.
 */
export function spellsOut(words: string[], acr: string): number {
  const L = letters(acr).split('');
  if (L.length < 2) return 0;
  let j = L.length - 1;
  let k = words.length - 1;
  while (j >= 0 && k >= 0) {
    const w = bare(words[k]);
    if (!w) return 0;
    // A hyphenated word may stand for one letter or one per part ("Long-Term" → L or LT).
    const parts = w.split('-').filter(Boolean);
    const ini = parts.map((x) => x[0].toUpperCase()).join('');
    if (ini.length > 1 && j - ini.length + 1 >= 0 && L.slice(j - ini.length + 1, j + 1).join('') === ini) j -= ini.length;
    else if (w[0].toUpperCase() === L[j] && !SKIP.has(w.toLowerCase())) j--;
    else if (SKIP.has(w.toLowerCase())) {
      // skipped
    } else return 0;
    k--;
  }
  if (j >= 0) return 0;
  return words.length - 1 - k;
}

/** How many words come before a character offset (the token offset of a match within its paragraph). */
function wordsBefore(text: string, at: number): number {
  const m = text.slice(0, at).match(/\S+/g);
  return m ? m.length : 0;
}

const tidy = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '')
    .trim();

/** The clause just before a character offset, at most `max` words. */
function clauseBefore(text: string, at: number, max = 18): string {
  const head = text.slice(0, at);
  // Back to the start of the sentence or clause, or the end of an earlier definition.
  const cut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('; '), head.lastIndexOf(': '), head.lastIndexOf(')'));
  const words = tidy(head.slice(cut + 1))
    .replace(/^(?:and|or)\s+/i, '')
    // "This agreement is made between Acme Ltd" → "Acme Ltd"
    .replace(/^.*\b(?:between|by and between)\s+/i, '')
    .split(' ')
    .filter(Boolean);
  return (words.length > max ? '…' : '') + words.slice(-max).join(' ');
}

/** Acronyms and defined terms in a document, first definition of each, A to Z. */
export function findTerms(tk: Tokenized): Term[] {
  const found = new Map<string, Term>();
  const add = (term: string, long: string, para: number, at: number, kind: Term['kind'], back = 0) => {
    const t = term.trim();
    if (t.length < 2 || found.has(t) || !long) return;
    const index = tk.paraStart[para] + Math.max(0, wordsBefore(tk.paras[para].text, at) - back);
    found.set(t, { term: t, long, index, kind });
  };
  tk.paras.forEach((para, p) => {
    const text = para.text;
    if (para.heading) return;
    let m: RegExpExecArray | null;
    // Long Form (ABC), Key Performance Indicators (KPIs)
    const longFirst = /\(([\p{Lu}][\p{L}\d&]*[\p{Lu}\d])(s?)\)/gu;
    while ((m = longFirst.exec(text))) {
      const acr = m[1];
      if (letters(acr).length < 2 || letters(acr).length > 8) continue;
      const words = text
        .slice(Math.max(0, m.index - 200), m.index)
        .split(/\s+/)
        .filter(Boolean)
        .slice(-16);
      const n = spellsOut(words, acr);
      if (n) add(acr, tidy(words.slice(-n).join(' ')), p, m.index, 'acronym', n);
    }
    // ABC (Long Form)
    const acrFirst = /(?<![\p{L}\d])([\p{Lu}][\p{Lu}\d&]{1,8})(s?)\s+\(([^()]{3,90})\)/gu;
    while ((m = acrFirst.exec(text))) {
      const words = m[3].split(/\s+/).filter(Boolean);
      if (spellsOut(words, m[1]) === words.length) add(m[1], tidy(m[3]), p, m.index, 'acronym');
    }
    // (the "Company"), (“Effective Date”), (together, the "Services")
    const defined = /\((?:[^()"“”]{0,40}?)["“]([\p{Lu}][^"“”()]{0,60}?)["”]\)/gu;
    while ((m = defined.exec(text))) add(m[1], clauseBefore(text, m.index), p, m.index, 'defined');
    // "Effective Date" means the date …
    const means = /["“]([\p{Lu}][^"“”]{0,60}?)["”]\s+(?:means|shall mean|has the meaning given)\s+([^;]+?)(?:[.;](?:\s|$)|$)/gu;
    while ((m = means.exec(text))) {
      const words = tidy(m[2]).split(' ');
      add(m[1], (words.length > 30 ? words.slice(0, 30).join(' ') + '…' : words.join(' ')).replace(/[,:]$/, ''), p, m.index, 'defined');
    }
  });
  return [...found.values()].sort((a, b) => a.term.localeCompare(b.term, 'en', { sensitivity: 'base' }));
}

const cache = new WeakMap<Tokenized, Term[]>();
/** findTerms, remembered for each tokenised book. */
export function termsOf(tk: Tokenized): Term[] {
  let t = cache.get(tk);
  if (!t) cache.set(tk, (t = findTerms(tk)));
  return t;
}

/** A token's word, case kept, punctuation and possessive dropped. */
const core = (raw: string) =>
  raw
    .replace(/[‘’]/g, "'")
    .replace(/^[^\p{L}\p{N}&]+|[^\p{L}\p{N}&]+$/gu, '')
    .replace(/'s?$/, '');

/** Whether one token is this word of a term (case-sensitive; plural allowed on the last word). */
function wordIs(tok: string, want: string, last: boolean): boolean {
  const c = core(tok);
  if (c === want) return true;
  return last && (c === want + 's' || c === want + 'es' || (want.endsWith('y') && c === want.slice(0, -1) + 'ies'));
}

/** The term the token at `i` is part of, if any. */
export function termAt(terms: Term[], tk: Tokenized, i: number): Term | undefined {
  const toks = tk.tokens;
  let best: Term | undefined;
  for (const t of terms) {
    const words = t.term.split(/\s+/);
    for (let o = 0; o < words.length; o++) {
      const s = i - o;
      if (s < 0 || s + words.length > toks.length) continue;
      if (words.every((w, k) => wordIs(toks[s + k].text, core(w), k === words.length - 1))) {
        if (!best || words.length > best.term.split(/\s+/).length) best = t;
        break;
      }
    }
  }
  return best;
}
