import { matchQuote } from './locate';
import { nameCore } from './mentions';
import type { Tokenized } from './rsvp';
import type { Speakers } from './drama';

/**
 * Character profiles: who someone is in this book, worked out from the text itself (mentions,
 * first appearance, who they appear with) plus the reader's own notes and an optional AI profile
 * whose every claim is tied to the book's own words. Kept per book under `people:<bookId>`.
 */

/* ---- Stored record ---- */

export type PointKind = 'role' | 'trait' | 'change';

/** One claim in an AI profile, found in the book. */
export interface PersonPoint {
  kind: PointKind;
  text: string;
  /** Token index of the first word of the quotation. */
  at: number;
  /** The book's own words. */
  quote: string;
  chapter?: number;
  page?: string;
}

export interface PersonAi {
  writtenAt: number;
  /** Written from the whole book, rather than only the text up to the reader's place. */
  whole: boolean;
  /** The text went up to this token (exclusive). */
  upTo: number;
  points: PersonPoint[];
  /** Claims left out because their words couldn't be found in the book. */
  dropped: number;
}

export interface PersonRecord {
  name: string;
  note?: string;
  ai?: PersonAi;
  updatedAt: number;
}

export interface People {
  updatedAt: number;
  people: Record<string, PersonRecord>;
  /** People whose notes and profile were cleared, and when, so a removal travels between devices and backups. */
  removed?: Record<string, number>;
}

export const NO_PEOPLE: People = { updatedAt: 0, people: {} };

/** The key a person is kept under: their name in lower case, single spaces. */
export const personKey = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();

const KINDS: PointKind[] = ['role', 'trait', 'change'];

/** A stored or synced value, made safe to use. */
export function tidyPeople(v: unknown): People {
  if (!v || typeof v !== 'object') return NO_PEOPLE;
  const r = v as Partial<People>;
  const people: Record<string, PersonRecord> = {};
  if (r.people && typeof r.people === 'object') {
    for (const [k, x] of Object.entries(r.people)) {
      if (!x || typeof x !== 'object' || typeof x.name !== 'string') continue;
      const ai =
        x.ai && typeof x.ai === 'object' && Array.isArray(x.ai.points)
          ? { ...x.ai, points: x.ai.points.filter((p) => p && typeof p.text === 'string' && typeof p.at === 'number' && KINDS.includes(p.kind)) }
          : undefined;
      people[k] = { name: x.name, note: typeof x.note === 'string' ? x.note : undefined, ai, updatedAt: Number(x.updatedAt) || 0 };
    }
  }
  const removed = r.removed && typeof r.removed === 'object' ? Object.fromEntries(Object.entries(r.removed).filter(([, t]) => typeof t === 'number')) : {};
  return { updatedAt: Number(r.updatedAt) || 0, people, ...(Object.keys(removed).length ? { removed } : {}) };
}

const REMOVED_CAP = 500;
function withRemoved(p: Omit<People, 'removed'>, removed: Record<string, number>): People {
  let all = Object.entries(removed);
  if (!all.length) return p;
  if (all.length > REMOVED_CAP) all = all.sort((a, b) => b[1] - a[1]).slice(0, REMOVED_CAP);
  return { ...p, removed: Object.fromEntries(all) };
}

function put(p: People, name: string, change: (r: PersonRecord) => PersonRecord, now: number): People {
  const k = personKey(name);
  const next = change(p.people[k] ?? { name: name.trim(), updatedAt: now });
  const people = { ...p.people };
  const removed = { ...p.removed };
  if (!next.note?.trim() && !next.ai) {
    if (people[k]) removed[k] = now;
    delete people[k];
  } else {
    people[k] = { ...next, updatedAt: now };
    delete removed[k];
  }
  return withRemoved({ updatedAt: now, people }, removed);
}

/**
 * Bring two copies of a book's character notes together, person by person: everyone from both, the newer
 * record of each winning, and a person cleared on one side staying cleared unless changed again since.
 */
export function mergePeople(mine: People, theirs: People): People {
  const a = tidyPeople(mine);
  const b = tidyPeople(theirs);
  const removed: Record<string, number> = { ...a.removed };
  for (const [k, t] of Object.entries(b.removed ?? {})) if (t > (removed[k] ?? -1)) removed[k] = t;
  const people: Record<string, PersonRecord> = {};
  for (const k of [...new Set([...Object.keys(a.people), ...Object.keys(b.people)])].sort()) {
    const x = a.people[k];
    const y = b.people[k];
    const rec = !x ? y : !y ? x : y.updatedAt > x.updatedAt ? y : x;
    if ((removed[k] ?? -1) < rec.updatedAt) people[k] = rec;
  }
  return withRemoved({ updatedAt: Math.max(a.updatedAt, b.updatedAt), people }, removed);
}

/** Whether two copies hold the same people and removals (ignoring the record's own time). */
export const samePeople = (a: People, b: People) => {
  const key = (p: People) => {
    const t = tidyPeople(p);
    return JSON.stringify([Object.entries(t.people).sort(([x], [y]) => (x < y ? -1 : 1)), Object.entries(t.removed ?? {}).sort()]);
  };
  return key(a) === key(b);
};

/** The reader's own notes on someone; empty notes are removed. */
export const setPersonNote = (p: People, name: string, note: string, now = Date.now()): People =>
  put(p, name, (r) => ({ ...r, note: note.trim() ? note : undefined }), now);

/** An AI profile, or none to remove it. */
export const setPersonAi = (p: People, name: string, ai: PersonAi | undefined, now = Date.now()): People => put(p, name, (r) => ({ ...r, ai }), now);

/* ---- Names in the book ---- */

/** Titles that go before a name ("Mr Darcy"), and so make a different person of the same surname. */
export const TITLES = new Set(
  'Mr Mrs Miss Ms Mx Dr Sir Lady Lord Dame Madam Madame Mademoiselle Monsieur Mme Mlle Herr Frau Fräulein Captain Capt Colonel Col Major General Lieutenant Admiral Sergeant King Queen Prince Princess Duke Duchess Earl Count Countess Baron Baroness Uncle Aunt Saint St Father Mother Brother Sister Master Mistress Professor Prof Reverend Rev Judge Doctor'.split(
    ' ',
  ),
);
// Capitalised words that are seldom anyone's name.
const NOT_PEOPLE = new Set(
  (
    'I O Oh Ah Alas God Gods Heaven Heavens Christ Lord Jesus Providence Nature Fortune Fate Death Love Hell Paradise ' +
    'Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December ' +
    'Christmas Easter Michaelmas English French Greek Greeks Latin Roman Romans German Italian Spanish Scottish Irish British American Christian ' +
    'Chapter Book Volume Act Scene Part Canto Section Letter Preface Introduction Contents Notes Index Appendix Prologue Epilogue Finis End ' +
    'Project Gutenberg OK TV Yes No Thane ' +
    // Common words that start verse lines, where the line break wasn't kept.
    'A An The And But Or Nor For Yet So Then Thus Now Upon Unto With Without Within From Into Onto Of In On At By To As If When Where While Whose Who Whom What Which ' +
    'This That These Those Here There How Why All Some Each Every No Not Nay Ay Aye Let Shall Will Must May Might Can Could Would Should Is Are Was Were Be Been ' +
    'He She It We They You Me Him Her Us Them My Thy Thou Thee Your Our Their His Its Hail Farewell Come Go Enter Exit Exeunt'
  ).split(' '),
);

const capitalised = (w: string) => /^\p{Lu}\p{Ll}/u.test(w);

interface NameIndex {
  /** For each token, its name core if it starts with a capital and goes on in lower case, else ''. */
  cap: string[];
  /** Token indices of each capitalised core. */
  pos: Map<string, number[]>;
  /** How often each core is capitalised in the middle of a sentence. */
  mid: Map<string, number>;
  /** How often each word appears in lower case. */
  lower: Map<string, number>;
  /** 1 for a possessive ("King’s"), which is never a title before a name. */
  poss: Uint8Array;
}

const indexes = new WeakMap<object, NameIndex>();

/** Every capitalised word in the book and where it is. Built once per book, the first time it's needed. */
export function nameIndex(tk: Pick<Tokenized, 'tokens'>): NameIndex {
  let ix = indexes.get(tk.tokens);
  if (ix) return ix;
  const n = tk.tokens.length;
  const cap: string[] = new Array(n);
  const pos = new Map<string, number[]>();
  const mid = new Map<string, number>();
  const lower = new Map<string, number>();
  const poss = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const t = tk.tokens[i];
    const c = nameCore(t.text);
    if (/['’]s?\W*$/i.test(t.text) && /\p{L}['’]/u.test(t.text)) poss[i] = 1;
    if (capitalised(c)) {
      cap[i] = c;
      const l = pos.get(c);
      if (l) l.push(i);
      else pos.set(c, [i]);
      // Verse lines often start with a capital, so a line start doesn't count as mid-sentence.
      if (!t.sentenceStart && !(i > 0 && tk.tokens[i - 1].lineEnd)) mid.set(c, (mid.get(c) ?? 0) + 1);
    } else {
      cap[i] = '';
      if (c && /^\p{Ll}/u.test(c)) lower.set(c, (lower.get(c) ?? 0) + 1);
    }
  }
  ix = { cap, pos, mid, lower, poss };
  indexes.set(tk.tokens, ix);
  return ix;
}

/** Whether a capitalised word reads as a name: often capitalised mid-sentence, seldom in lower case, not a title or a weekday. */
function looksLikeName(ix: NameIndex, core: string): boolean {
  if (core.length < 2 || NOT_PEOPLE.has(core) || TITLES.has(core)) return false;
  const mid = ix.mid.get(core) ?? 0;
  return mid >= 1 && (ix.lower.get(core.toLowerCase()) ?? 0) <= mid / 4;
}

/** How many of the sorted numbers are below `limit`. */
export function countBelow(sorted: ArrayLike<number>, limit: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sorted[m] < limit) lo = m + 1;
    else hi = m;
  }
  return lo;
}

export interface NamedPerson {
  name: string;
  count: number;
}

const listCache = new WeakMap<object, { name: string; core: string; pos: number[] }[]>();

/**
 * The people in the book, as names with every mention: "Elizabeth", and for a surname that
 * mostly follows a title, one entry for each title it often follows ("Mrs Bennet", "Mr Bennet").
 */
function cast(tk: Pick<Tokenized, 'tokens'>) {
  let out = listCache.get(tk.tokens);
  if (out) return out;
  const ix = nameIndex(tk);
  out = [];
  // A short document can name someone only twice.
  const min = tk.tokens.length < 5000 ? 2 : 3;
  for (const [core, all] of ix.pos) {
    if (all.length < min || !looksLikeName(ix, core)) continue;
    const byTitle = new Map<string, number[]>();
    const bare: number[] = [];
    for (const i of all) {
      const before = i > 0 ? ix.cap[i - 1] : '';
      if (before && TITLES.has(before) && !ix.poss[i - 1]) {
        const l = byTitle.get(before) ?? [];
        l.push(i);
        byTitle.set(before, l);
      } else bare.push(i);
    }
    const enough = (k: number) => k >= Math.max(min, all.length * 0.2);
    let titled = 0;
    for (const [title, at] of byTitle)
      if (enough(at.length)) {
        out.push({ name: `${title} ${core}`, core, pos: at.map((i) => i - 1) });
        titled++;
      }
    // Mentioned often without a title (or never with one often): the name on its own, counting every mention.
    if (enough(bare.length) || !titled) out.push({ name: core, core, pos: all });
  }
  listCache.set(tk.tokens, out);
  return out;
}

/** The people mentioned most before `limit` (a token index), most mentioned first. */
export function bookNames(tk: Pick<Tokenized, 'tokens'>, limit = tk.tokens.length, max = 30): NamedPerson[] {
  return cast(tk)
    .map((x) => ({ name: x.name, count: countBelow(x.pos, limit) }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, max);
}

/** The name at a token as a person: "Mr Darcy" when a title goes before it, else the name itself. */
export function personAt(tk: Pick<Tokenized, 'tokens'>, i: number): string {
  const ix = nameIndex(tk);
  const c = ix.cap[i] || nameCore(tk.tokens[i]?.text ?? '');
  const before = i > 0 ? ix.cap[i - 1] : '';
  if (before && TITLES.has(before) && !ix.poss[i - 1] && !TITLES.has(c)) return `${before} ${c}`;
  return c;
}

/** The words of a name as they are matched in the text, and whether it starts with a title. */
export function nameWords(name: string): { words: string[]; titled: boolean } {
  const words = name
    .split(/\s+/)
    .map((w) => nameCore(w))
    .filter(Boolean);
  return { words, titled: words.length > 1 && TITLES.has(words[0]) };
}

const mentionCache = new WeakMap<object, Map<string, number[]>>();

/**
 * Where someone is mentioned, as token indices (the first word of each mention). One word: every
 * time it appears with a capital. A title and a name ("Lady Macbeth"): only the two together. A
 * first name and a surname: every time the first name appears. Speaker labels in plays don't count.
 */
export function mentionsOfPerson(tk: Pick<Tokenized, 'tokens'>, name: string, labels?: Uint8Array): number[] {
  // Cached per book, and per set of speaker labels (play mode can be switched on and off).
  const owner = labels ?? tk.tokens;
  let cache = mentionCache.get(owner);
  if (!cache) mentionCache.set(owner, (cache = new Map()));
  const key = personKey(name);
  const hit = cache.get(key);
  if (hit) return hit;
  const ix = nameIndex(tk);
  const { words, titled } = nameWords(name);
  let out: number[] = [];
  if (words.length === 1 || !titled) {
    // A first name, or failing that the most mentioned of the other words.
    const pick =
      words.length === 1 || ix.pos.has(words[0]) ? words[0] : [...words].sort((a, b) => (ix.pos.get(b)?.length ?? 0) - (ix.pos.get(a)?.length ?? 0))[0];
    out = [...(ix.pos.get(pick ?? '') ?? [])];
  } else {
    for (const i of ix.pos.get(words[0]) ?? []) {
      let ok = !ix.poss[i];
      for (let k = 1; k < words.length && ok; k++) ok = ix.cap[i + k] === words[k];
      if (ok) out.push(i);
    }
  }
  if (labels) out = out.filter((i) => !labels[i]);
  cache.set(key, out);
  return out;
}

/** Mentions in each chapter, counting only those before `limit`. */
export function perChapter(tk: Pick<Tokenized, 'tokens' | 'chapterStart'>, positions: number[], limit = tk.tokens.length): number[] {
  const out = new Array<number>(tk.chapterStart.length).fill(0);
  for (const i of positions) {
    if (i >= limit) break;
    const c = tk.tokens[i]?.chapter ?? 0;
    out[c] = (out[c] ?? 0) + 1;
  }
  return out;
}

/** A sentence for screen readers (and for everyone, under the strip) on where someone appears most. */
export function stripSummary(
  counts: number[],
  titles: string[],
  unit: [string, string] = ['mention', 'mentions'],
  part: [string, string] = ['chapter', 'chapters'],
): string {
  const total = counts.reduce((s, n) => s + n, 0);
  if (!total) return `No ${unit[1]} yet.`;
  const inCh = counts.filter((n) => n > 0).length;
  let best = 0;
  counts.forEach((n, i) => {
    if (n > counts[best]) best = i;
  });
  const u = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? unit[0] : unit[1]}`;
  const title = (titles[best] ?? `${part[0]} ${best + 1}`).replace(/[.:;,]+$/, '');
  return `${u(total)} in ${inCh} of ${counts.length} ${counts.length === 1 ? part[0] : part[1]}. Most in ${title} (${u(counts[best])}).`;
}

/**
 * Who appears with someone: other people named in the same paragraphs, before `limit`, with the
 * number of paragraphs they share. `own` are the person's own mentions (never counted as someone else).
 */
export function together(
  tk: Pick<Tokenized, 'tokens' | 'paraStart'>,
  own: number[],
  limit = tk.tokens.length,
  extraParas: number[] = [],
  max = 8,
): NamedPerson[] {
  const ix = nameIndex(tk);
  const mine = new Set(own);
  const paras = new Set<number>();
  for (const i of own) {
    if (i >= limit) break;
    paras.add(tk.tokens[i].para);
  }
  for (const p of extraParas) if ((tk.paraStart[p] ?? Infinity) < limit) paras.add(p);
  // Which listed person each capitalised word belongs to: a title and name, or the name alone.
  const byCore = new Map<string, string[]>();
  for (const x of cast(tk)) byCore.set(x.core, [...(byCore.get(x.core) ?? []), x.name]);
  const count = new Map<string, number>();
  for (const p of paras) {
    const from = tk.paraStart[p];
    const to = Math.min(limit, tk.paraStart[p + 1] ?? tk.tokens.length);
    const seen = new Set<string>();
    for (let i = from; i < to; i++) {
      const c = ix.cap[i];
      if (!c || mine.has(i)) continue;
      const names = byCore.get(c);
      if (!names) continue;
      const before = ix.cap[i - 1];
      const who = names.find((n) => n === `${before} ${c}`) ?? names.find((n) => n === c);
      if (!who || (before && TITLES.has(before) && mine.has(i - 1))) continue;
      seen.add(who);
    }
    for (const w of seen) count.set(w, (count.get(w) ?? 0) + 1);
  }
  return [...count]
    .map(([name, n]) => ({ name, count: n }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, max);
}

/* ---- Plays ---- */

/** A speaker in a play with this name, or -1. */
export function speakerId(s: Speakers | null | undefined, name: string): number {
  if (!s) return -1;
  const k = personKey(name);
  return s.names.findIndex((n) => personKey(n) === k);
}

export interface SpeechStats {
  speeches: number;
  words: number;
  /** Speeches and words in each chapter (scene). */
  byChapter: { speeches: number; words: number }[];
  /** Where the first speech's label is, or -1. */
  first: number;
  /** Paragraphs they speak in. */
  paras: number[];
}

/** How much someone speaks, scene by scene, before `limit`. */
export function speechStats(tk: Pick<Tokenized, 'tokens' | 'chapterStart'>, s: Speakers, who: number, limit = tk.tokens.length): SpeechStats {
  const byChapter = tk.chapterStart.map(() => ({ speeches: 0, words: 0 }));
  let speeches = 0;
  let words = 0;
  let first = -1;
  const paras = new Set<number>();
  for (const sp of s.speeches) {
    if (sp.who !== who || sp.at >= limit) continue;
    const w = Math.min(sp.end, limit) - sp.start;
    const c = tk.tokens[sp.at]?.chapter ?? 0;
    byChapter[c].speeches++;
    byChapter[c].words += w;
    speeches++;
    words += w;
    if (first < 0) first = sp.at;
    for (let i = sp.start; i < Math.min(sp.end, limit); i++) paras.add(tk.tokens[i].para);
  }
  return { speeches, words, byChapter, first, paras: [...paras] };
}

/* ---- AI profile ---- */

/** How many words of passages each kind of AI can take at once (the on-device model has a small memory). */
export const profileWords = (provider?: string) => (provider === 'local' ? 1400 : provider === 'ollama' ? 6000 : 24000);

/**
 * The passages that mention someone, before `limit`, in book order with their chapter titles, cut to
 * about `budget` words: long paragraphs give a window around the mention, and if there are too many
 * passages an even spread is kept, always with the first.
 */
export function passagesFor(
  tk: Pick<Tokenized, 'tokens' | 'paraStart'>,
  titles: string[],
  at: number[],
  limit: number,
  budget: number,
  window = 120,
): { text: string; passages: number } {
  // One window for each paragraph, around its first mention.
  const spans: [number, number][] = [];
  let lastPara = -1;
  for (const i of [...at].sort((a, b) => a - b)) {
    if (i >= limit) break;
    const p = tk.tokens[i].para;
    if (p === lastPara) continue;
    lastPara = p;
    const from = tk.paraStart[p];
    const to = Math.min(limit, tk.paraStart[p + 1] ?? tk.tokens.length);
    if (to - from <= window) spans.push([from, to]);
    else {
      const a = Math.max(from, Math.min(i - Math.floor(window / 3), to - window));
      spans.push([a, Math.min(to, a + window)]);
    }
  }
  const words = (s: [number, number]) => s[1] - s[0];
  let total = spans.reduce((n, s) => n + words(s), 0);
  let keep = spans;
  if (total > budget) {
    const avg = total / spans.length;
    const n = Math.max(1, Math.floor(budget / avg));
    keep = [];
    for (let k = 0; k < n; k++) keep.push(spans[Math.floor((k * spans.length) / n)]);
    while (keep.length > 1 && keep.reduce((m, s) => m + words(s), 0) > budget) keep.splice(Math.floor(keep.length / 2), 1);
    total = keep.reduce((m, s) => m + words(s), 0);
  }
  const out: string[] = [];
  let chapter = -1;
  for (const [a, b] of keep) {
    const c = tk.tokens[a].chapter;
    if (c !== chapter) out.push(`[${titles[c] ?? `Chapter ${c + 1}`}]`);
    chapter = c;
    const startsPara = tk.paraStart[tk.tokens[a].para] === a;
    const endsPara = (tk.paraStart[tk.tokens[a].para + 1] ?? tk.tokens.length) === b;
    out.push(
      (startsPara ? '' : '… ') +
        tk.tokens
          .slice(a, b)
          .map((t) => t.text)
          .join(' ') +
        (endsPara ? '' : ' …'),
    );
  }
  return { text: out.join('\n\n'), passages: keep.length };
}

export interface AiPoint {
  kind: PointKind;
  text: string;
  phrase: string;
}

const oneLine = (s: string, max: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** Read the AI's reply: `{ points: [{ kind, text, phrase }] }`, forgiving other names for the fields. */
export function parseProfileReply(raw: unknown): AiPoint[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { points?: unknown }).points)
      ? (raw as { points: unknown[] }).points
      : [];
  const out: AiPoint[] = [];
  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    const r = x as Record<string, unknown>;
    const k = String(r.kind ?? r.type ?? '').toLowerCase();
    const kind: PointKind = /role/.test(k) ? 'role' : /chang|develop|arc/.test(k) ? 'change' : 'trait';
    const text = oneLine(String(r.text ?? r.point ?? r.claim ?? ''), 240);
    const phrase = String(r.phrase ?? r.quote ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["“‘']+|["”’']+$/g, '');
    if (text && phrase) out.push({ kind, text, phrase });
  }
  return out;
}

/** Keep only the claims whose phrase is in the book before `limit`, word for word; count the rest. */
export function placePoints(tk: Tokenized, items: AiPoint[], limit = tk.tokens.length): { points: PersonPoint[]; dropped: number } {
  const points: PersonPoint[] = [];
  let dropped = 0;
  for (const it of items) {
    const m = matchQuote(tk, it.phrase, 0, limit);
    if (!m) {
      dropped++;
      continue;
    }
    points.push({ kind: it.kind, text: it.text, at: m.start, quote: m.text, chapter: tk.tokens[m.start]?.chapter, page: tk.tokens[m.start]?.page });
  }
  // Role first, then traits, then how they change; in book order within each.
  points.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.at - b.at);
  return { points, dropped };
}

/** Whether a quotation from the notebook mentions someone: their title and name together, or their first name, with its capital. */
export function quoteMentions(text: string, name: string): boolean {
  const { words, titled } = nameWords(name);
  if (!words.length) return false;
  const have = text.split(/\s+/).map(nameCore);
  if (!titled) return have.includes(words[0]);
  return have.some((_, i) => words.every((x, k) => have[i + k] === x));
}
