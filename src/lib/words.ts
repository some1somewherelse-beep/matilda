/**
 * My words: every word the reader looks up, with its short definition and the sentence it was in.
 * One record holds the whole list, stored under `words` and synced as a single document (like the shelves),
 * but merged entry by entry so look-ups on two devices are both kept.
 */
import { headword } from './define';

export interface WordEntry {
  id: string;
  /** The bare word, lower case. */
  word: string;
  /** Its short definition (the first dictionary sense), if it had one. */
  definition?: string;
  /** Part of speech of that sense. */
  pos?: string;
  /** Sentences it was looked up in, newest first (at most three). */
  sentences: string[];
  bookId?: string;
  /** The book's title when it was looked up, so the list still makes sense if the book is removed. */
  bookTitle?: string;
  /** Token index of the latest look-up, for "Open in the book". */
  at?: number;
  /** First looked up. */
  addedAt: number;
  /** Last looked up. */
  seenAt: number;
  /** Last changed in any way (looked up again, reviewed). */
  updatedAt: number;
  /** Leitner box: 0 new, 1 to 5 once reviewed. */
  box: number;
  /** When it's next due for review (ms). */
  due: number;
}

export interface WordList {
  updatedAt: number;
  /** Newest look-up first. */
  items: WordEntry[];
  /** Entries removed, and when, so a removal travels between devices. */
  removed?: Record<string, number>;
}

export const NO_WORDS: WordList = { updatedAt: 0, items: [] };
export const WORDS_CAP = 2000;
const REMOVED_CAP = 500;
const SENTENCES = 3;

/** Days until a word in each box is due again. */
export const BOX_DAYS = [0, 1, 3, 7, 14, 30];

export interface LookUp {
  word: string;
  definition?: string;
  pos?: string;
  sentence?: string;
  bookId?: string;
  bookTitle?: string;
  at?: number;
}

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();
const tidy = (s: string | undefined, max: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Newest first, ties by id, so two devices order the same list the same way. */
const order = (items: WordEntry[]) => items.sort((a, b) => b.seenAt - a.seenAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/** Up to three sentences, newest first, no repeats. */
function joinSentences(first: string[], then: string[]): string[] {
  const out: string[] = [];
  for (const s of [...first, ...then]) if (s && !out.some((x) => same(x, s))) out.push(s);
  return out.slice(0, SENTENCES);
}

/** The start of the local day `days` after the one `now` falls in. */
export function dayStart(now: number, days = 0): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

/**
 * Keep a look-up. The same word in the same book is one entry: it moves to the top, gains the sentence
 * (up to three) and, if it had been learnt, goes back to the first box, since it needed looking up again.
 */
export function addLookUp(list: WordList, l: LookUp, now = Date.now()): WordList {
  const word = headword(l.word);
  if (!word) return list;
  const sentence = tidy(l.sentence, 600);
  const definition = tidy(l.definition, 400) || undefined;
  const hit = list.items.find((x) => x.word === word && (x.bookId ?? '') === (l.bookId ?? ''));
  let entry: WordEntry;
  if (hit) {
    entry = {
      ...hit,
      ...(definition ? { definition, pos: tidy(l.pos, 40) || undefined } : {}),
      sentences: joinSentences(sentence ? [sentence] : [], hit.sentences),
      ...(l.bookTitle ? { bookTitle: l.bookTitle } : {}),
      ...(l.at !== undefined ? { at: l.at } : {}),
      seenAt: now,
      updatedAt: now,
      ...(hit.box > 1 ? { box: 1, due: dayStart(now, BOX_DAYS[1]) } : {}),
    };
  } else {
    entry = {
      id: newId(),
      word,
      ...(definition ? { definition } : {}),
      ...(definition && tidy(l.pos, 40) ? { pos: tidy(l.pos, 40) } : {}),
      sentences: sentence ? [sentence] : [],
      ...(l.bookId ? { bookId: l.bookId } : {}),
      ...(l.bookTitle ? { bookTitle: l.bookTitle } : {}),
      ...(l.at !== undefined ? { at: l.at } : {}),
      addedAt: now,
      seenAt: now,
      updatedAt: now,
      box: 0,
      due: now,
    };
  }
  const items = [entry, ...list.items.filter((x) => x !== hit)].slice(0, WORDS_CAP);
  return { ...list, items, updatedAt: now };
}

/** Fill in a definition later (an AI explanation when the dictionary had none). Leaves one already there alone. */
export function defineWord(list: WordList, id: string, definition: string, now = Date.now()): WordList {
  const d = tidy(definition, 400);
  if (!d) return list;
  let changed = false;
  const items = list.items.map((x) => {
    if (x.id !== id || x.definition) return x;
    changed = true;
    return { ...x, definition: d, updatedAt: now };
  });
  return changed ? { ...list, items, updatedAt: now } : list;
}

export function removeWord(list: WordList, id: string, now = Date.now()): WordList {
  if (!list.items.some((x) => x.id === id)) return list;
  return { ...list, items: list.items.filter((x) => x.id !== id), removed: pruneRemoved({ ...list.removed, [id]: now }), updatedAt: now };
}

/** Put a removed entry back (undo). */
export function restoreWord(list: WordList, entry: WordEntry, now = Date.now()): WordList {
  if (list.items.some((x) => x.id === entry.id)) return list;
  const removed = { ...list.removed };
  delete removed[entry.id];
  return { ...list, items: order([...list.items, { ...entry, updatedAt: now }]).slice(0, WORDS_CAP), removed, updatedAt: now };
}

function pruneRemoved(r: Record<string, number> | undefined): Record<string, number> {
  const all = Object.entries(r ?? {});
  if (all.length <= REMOVED_CAP) return { ...r };
  return Object.fromEntries(all.sort((a, b) => b[1] - a[1]).slice(0, REMOVED_CAP));
}

/* ---- Review: a simple Leitner schedule ---- */

export const isDue = (e: WordEntry, now = Date.now()) => e.due <= now;

/** Words due for review, the longest overdue first. */
export function dueWords(list: WordList, now = Date.now()): WordEntry[] {
  return list.items.filter((x) => isDue(x, now)).sort((a, b) => a.due - b.due || b.seenAt - a.seenAt);
}

/**
 * "Knew it" moves a word up a box and further away (a new word known at once skips to the second box, due in three
 * days); "Not yet" puts it back in the first box, due tomorrow.
 */
export function reviewWord(list: WordList, id: string, knew: boolean, now = Date.now()): WordList {
  const items = list.items.map((x) => {
    if (x.id !== id) return x;
    const box = knew ? Math.min(BOX_DAYS.length - 1, Math.max(2, x.box + 1)) : 1;
    return { ...x, box, due: dayStart(now, BOX_DAYS[box]), updatedAt: now };
  });
  return { ...list, items, updatedAt: now };
}

/* ---- Sync and backups ---- */

/**
 * Bring two copies together: every entry from both, the newer copy of each winning but keeping every sentence,
 * removals honoured, the same word in the same book found under two ids made one.
 */
export function mergeWords(mine: WordList, theirs: WordList): WordList {
  const removed: Record<string, number> = { ...mine.removed };
  for (const [id, t] of Object.entries(theirs?.removed ?? {})) if (typeof t === 'number' && t > (removed[id] ?? 0)) removed[id] = t;
  const byId = new Map<string, WordEntry>();
  const valid = (x: WordEntry) => x && typeof x.word === 'string' && typeof x.id === 'string' && Array.isArray(x.sentences);
  for (const x of [...(mine.items ?? []), ...(theirs?.items ?? [])].filter(valid)) {
    const had = byId.get(x.id);
    byId.set(x.id, had ? combine(had, x) : x);
  }
  // The same word in the same book, looked up on two devices before they synced.
  const byKey = new Map<string, WordEntry>();
  for (const x of byId.values()) {
    if ((removed[x.id] ?? 0) >= x.updatedAt) continue;
    const k = `${x.word}\u0000${x.bookId ?? ''}`;
    const had = byKey.get(k);
    if (!had) byKey.set(k, x);
    else {
      const keep = had.addedAt < x.addedAt || (had.addedAt === x.addedAt && had.id < x.id) ? had : x;
      byKey.set(k, { ...combine(had, x), id: keep.id, addedAt: Math.min(had.addedAt, x.addedAt) });
    }
  }
  return {
    updatedAt: Math.max(mine.updatedAt ?? 0, theirs?.updatedAt ?? 0),
    items: order([...byKey.values()]).slice(0, WORDS_CAP),
    removed: pruneRemoved(removed),
  };
}

/** One entry from two copies: the newer one's schedule and definition, every sentence from both. */
function combine(a: WordEntry, b: WordEntry): WordEntry {
  const [newer, older] = b.updatedAt > a.updatedAt ? [b, a] : [a, b];
  const [recent, earlier] = b.seenAt > a.seenAt ? [b, a] : [a, b];
  return {
    ...older,
    ...newer,
    definition: newer.definition || older.definition,
    pos: newer.definition ? newer.pos : older.pos,
    sentences: joinSentences(recent.sentences, earlier.sentences),
    at: recent.at ?? earlier.at,
    bookTitle: recent.bookTitle ?? earlier.bookTitle,
    seenAt: Math.max(a.seenAt, b.seenAt),
    addedAt: Math.min(a.addedAt, b.addedAt),
  };
}

/** The copy that leaves this device: words from books kept on this device only keep their word and definition, not their sentences. */
export function shareableWords(list: WordList, privateBooks: Set<string>): WordList {
  return {
    ...list,
    items: list.items.map((x) => {
      if (!x.bookId || !privateBooks.has(x.bookId)) return x;
      const { at: _a, bookTitle: _t, ...rest } = x;
      void _a;
      void _t;
      return { ...rest, sentences: [] };
    }),
  };
}

/** Whether two copies hold the same entries (ignoring the list's own time). */
export const sameWords = (a: WordList, b: WordList) => JSON.stringify([a.items, a.removed ?? {}]) === JSON.stringify([b.items, b.removed ?? {}]);

/* ---- Showing and exporting ---- */

/** A word as shown and exported: kept with a straight apostrophe for matching, shown with a curly one like the book. */
export const showWord = (w: string) => w.replace(/'/g, '’');

/** The sentence with the word (and its endings) blanked out, for the back of a card. */
export function blankWord(sentence: string, word: string): string {
  const w = headword(word);
  if (!w) return sentence;
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]");
  return sentence.replace(new RegExp(`(?<![\\p{L}])${esc}[\\p{L}]*(?![\\p{L}])`, 'giu'), '_____');
}

/** The sentence split around the word, so it can be shown in bold. Odd parts are the word. */
export function markWord(sentence: string, word: string): string[] {
  const w = headword(word);
  if (!w) return [sentence];
  const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['’]");
  return sentence.split(new RegExp(`((?<![\\p{L}])${esc}[\\p{L}]*(?![\\p{L}]))`, 'iu'));
}

/** Search: the word, its definition, its sentences or its book. */
export function findWords(items: WordEntry[], q: string, titleOf: (e: WordEntry) => string = (e) => e.bookTitle ?? ''): WordEntry[] {
  const s = q.trim().toLowerCase();
  if (!s) return items;
  return items.filter((x) => x.word.includes(s) || [x.definition ?? '', titleOf(x), ...x.sentences].some((t) => t.toLowerCase().includes(s)));
}

export interface WordGroup {
  key: string;
  label: string;
  items: WordEntry[];
}

/** Entries grouped by book (the current book first, then most recently used) or by the day they were last looked up. */
export function groupWords(
  items: WordEntry[],
  by: 'book' | 'date',
  titleOf: (e: WordEntry) => string,
  dayLabel: (t: number) => string,
  first?: string,
): WordGroup[] {
  const groups = new Map<string, WordGroup>();
  for (const x of items) {
    const key = by === 'book' ? (x.bookId ?? '') : String(dayStart(x.seenAt));
    let g = groups.get(key);
    if (!g) {
      g = { key, label: by === 'book' ? titleOf(x) || 'No book' : dayLabel(x.seenAt), items: [] };
      groups.set(key, g);
    }
    g.items.push(x);
  }
  const out = [...groups.values()];
  if (by === 'book' && first) out.sort((a, b) => Number(b.key === first) - Number(a.key === first));
  return out;
}

/** One CSV field: quoted when it holds a comma, quote mark or line break, quote marks doubled. */
export function csvField(s: string): string {
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * The list as CSV for Anki (File › Import): word, definition, sentence, book. The first lines tell Anki
 * the separator and the column names.
 */
export function wordsCsv(items: WordEntry[], titleOf: (e: WordEntry) => string = (e) => e.bookTitle ?? ''): string {
  const rows = items.map((x) => [showWord(x.word), x.definition ?? '', x.sentences[0] ?? '', titleOf(x)].map(csvField).join(','));
  return ['#separator:comma', '#html:false', '#columns:Word,Definition,Sentence,Book', ...rows].join('\r\n') + '\r\n';
}

/** The list as plain text: the word and its definition, then the sentence and the book. */
export function wordsText(items: WordEntry[], titleOf: (e: WordEntry) => string = (e) => e.bookTitle ?? ''): string {
  return (
    items
      .map((x) => {
        const head = `${showWord(x.word)}${x.pos ? ` (${x.pos})` : ''}${x.definition ? `: ${x.definition}` : ''}`;
        const s = x.sentences[0];
        const t = titleOf(x);
        return [head, s ? `  “${s}”` : '', t ? `  ${t}` : ''].filter(Boolean).join('\n');
      })
      .join('\n\n') + '\n'
  );
}
