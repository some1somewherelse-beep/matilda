// Comparing two passages: the content words they share and the ones only one of them uses.

/** Common words that say little about a passage on their own, old forms included. */
const STOP = new Set(
  `a about above after again against all am an and any are as at be because been before being below between both but by can could
did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into
is it its itself just let me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she
should so some such than that the their theirs them themselves then there these they this those through to too under until up upon
very was we were what when where which while who whom why will with would you your yours yourself yourselves shall may might must one
ever every yet also said says say like thus o oh ah thee thou thy thine ye hath doth unto shalt wilt art hast dost thereof whilst amongst
among within without even still much many us let mr mrs miss s t d ll m re ve`.split(/\s+/),
);

const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu;

/** The form of a word used to match it: lower case, no possessive, plural folded into singular. */
export function wordKey(word: string): string {
  let w = word.toLowerCase().replace(/’/g, "'").replace(/'s$/, '').replace(/'$/, '');
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(s|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !/(ss|us|is|os)$/.test(w)) w = w.slice(0, -1);
  return w;
}

/** Whether a word is worth comparing: not a stop word, a number or a single letter. */
export function isContent(word: string): boolean {
  const lower = word.toLowerCase().replace(/’/g, "'");
  if (STOP.has(lower) || STOP.has(lower.replace(/'s$/, ''))) return false;
  if (/^\p{N}+$/u.test(lower)) return false;
  return wordKey(lower).length > 2;
}

/** A passage cut into pieces, keeping every character: words carry the key they match by, gaps carry none. */
export interface Piece {
  text: string;
  key?: string;
}

export function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  let last = 0;
  for (const m of text.matchAll(WORD)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: m[0], key: isContent(m[0]) ? wordKey(m[0]) : undefined });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

interface Tally {
  count: number;
  /** How to show the word: as written, unless every use starts a sentence (then lower case). */
  shown: string;
  /** Written mid-sentence at least once, so its capital (a name) is its own. */
  mid: boolean;
  first: number;
}

function tally(text: string): Map<string, Tally> {
  const out = new Map<string, Tally>();
  let n = 0;
  let start = true;
  for (const p of pieces(text)) {
    if (!p.key) {
      // A small word goes on the sentence; a full stop or a line break starts a new one, whose capital isn't the word's own.
      if (/[\p{L}\p{N}]/u.test(p.text)) start = false;
      else if (/[.!?\n]/.test(p.text)) start = true;
      continue;
    }
    const t = out.get(p.key);
    if (t) {
      t.count++;
      if (!start && !t.mid) Object.assign(t, { shown: p.text, mid: true });
    } else out.set(p.key, { count: 1, shown: start ? p.text.toLowerCase() : p.text, mid: !start, first: n });
    start = false;
    n++;
  }
  return out;
}

export interface Comparison {
  /** Keys of the content words both passages use. */
  shared: Set<string>;
  /** Shared words, most used first, as written in the first passage. */
  sharedWords: string[];
  /** Words only the first passage uses, most used (then longest) first. */
  onlyFirst: string[];
  onlySecond: string[];
}

/** Which content words two passages share and which each has alone, up to `max` of each. */
export function comparePassages(a: string, b: string, max = 10): Comparison {
  const ta = tally(a);
  const tb = tally(b);
  const shared = new Set([...ta.keys()].filter((k) => tb.has(k)));
  const rank = (m: Map<string, Tally>, other?: Map<string, Tally>) => (x: string, y: string) =>
    m.get(y)!.count + (other?.get(y)?.count ?? 0) - (m.get(x)!.count + (other?.get(x)?.count ?? 0)) || y.length - x.length || m.get(x)!.first - m.get(y)!.first;
  const sharedWords = [...shared]
    .sort(rank(ta, tb))
    .slice(0, max)
    .map((k) => ta.get(k)!.shown);
  const only = (m: Map<string, Tally>) =>
    [...m.keys()]
      .filter((k) => !shared.has(k))
      .sort(rank(m))
      .slice(0, max)
      .map((k) => m.get(k)!.shown);
  return { shared, sharedWords, onlyFirst: only(ta), onlySecond: only(tb) };
}
