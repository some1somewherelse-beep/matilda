import { del, delMany, get, keys, set, update } from 'idb-keyval';
import type { BookMeta, Edition, Progress, Quote, StoredBook } from './types';
import { NO_SHELVES, chosenShelf, findShelf, pruneShelves, setOnShelf, type Shelves } from './shelves';
import { tidyPlan, type EssayPlan } from './essay';
import { NO_WANTS, matchWant, removeWant, type WantItem, type WantList } from './wantToRead';
import { NO_WORDS, addLookUp, type LookUp, type WordList } from './words';
import { NO_EXAMS, type ExamList } from './exams';
import { tidyTimeline, type Timeline } from './timeline';
import { tidyPeople, type People } from './people';
import { tidyPractice, type Practice } from './practice';

const LIB = 'library';

export const listBooks = async (): Promise<BookMeta[]> => (await get<BookMeta[]>(LIB)) ?? [];

export async function saveBook(book: StoredBook): Promise<void> {
  const { chapters, ...meta } = book;
  await set(`book:${book.id}`, chapters);
  await update<BookMeta[]>(LIB, (list = []) => [meta, ...list.filter((b) => b.id !== book.id)]);
  changed();
}

export async function loadBook(id: string): Promise<StoredBook | null> {
  const [list, chapters] = await Promise.all([listBooks(), get<StoredBook['chapters']>(`book:${id}`)]);
  const meta = list.find((b) => b.id === id);
  return meta && chapters ? { ...meta, chapters } : null;
}

export async function touchBook(id: string): Promise<void> {
  await update<BookMeta[]>(LIB, (list = []) => list.map((b) => (b.id === id ? { ...b, lastOpened: Date.now() } : b)));
}

export async function renameBook(id: string, title: string, author?: string): Promise<void> {
  changedSoon();
  await update<BookMeta[]>(LIB, (list = []) => list.map((b) => (b.id === id ? { ...b, title, author, updatedAt: Date.now() } : b)));
  // Saved quotes keep their own copy of the title and author for citations, so correct those too.
  const now = Date.now();
  await update<Quote[]>('quotes', (l = []) =>
    l.map((q) => (q.bookId === id && (q.bookTitle !== title || q.author !== author) ? { ...q, bookTitle: title, author, updatedAt: now } : q)),
  );
}

export async function deleteBook(id: string): Promise<void> {
  await update<BookMeta[]>(LIB, (list = []) => list.filter((b) => b.id !== id));
  await del(`book:${id}`);
  await deleteDerived(id);
  await tombstone(`book:${id}`);
}

/** Kinds of record kept for one book, keyed `<kind>:<bookId>…`. AI results are `ai:<tool>:<bookId>:<scope>`. */
const PER_BOOK = ['progress', 'summary', 'bookmarks', 'quizscores', 'journal', 'cover', 'timeline', 'people', 'practice'];
/** Of those, the ones that travel through sync. */
export const SYNCED_PER_BOOK = ['progress', 'summary', 'bookmarks', 'ai', 'journal', 'cover', 'timeline', 'people', 'practice'];

/** The book a stored key belongs to (not counting quotes), or undefined. */
export function bookOfKey(key: string): string | undefined {
  const [kind, a, b] = key.split(':');
  if (kind === 'ai') return b || undefined;
  return PER_BOOK.includes(kind) ? a || undefined : undefined;
}

/**
 * Remove everything made from a book: progress, bookmarks, summaries, AI notes, quiz scores, journal, timeline, character notes.
 * Synced kinds are remembered as deleted so other devices and the server drop them too.
 */
export async function deleteDerived(id: string): Promise<void> {
  const mine = (await keys()).map(String).filter((k) => bookOfKey(k) === id);
  if (!mine.length) return;
  await delMany(mine);
  await update<Record<string, number>>(STAMPS, (s = {}) => {
    const out = { ...s };
    mine.forEach((k) => delete out[k]);
    return out;
  });
  await tombstone(...mine.filter((k) => SYNCED_PER_BOOK.includes(k.split(':')[0])));
}

/**
 * Keep a book on this device only, or let it sync again. Turning it on removes any copy
 * already on the sync server; turning it off makes everything newer so it is sent again.
 */
export async function setConfidential(id: string, on: boolean): Promise<void> {
  const now = Date.now();
  await update<BookMeta[]>(LIB, (list = []) => list.map((b) => (b.id === id ? { ...b, confidential: on || undefined, updatedAt: now + 2 } : b)));
  const mine = (await keys()).map(String).filter((k) => bookOfKey(k) === id && SYNCED_PER_BOOK.includes(k.split(':')[0]));
  const quoteKeys = (await listQuotes()).filter((q) => q.bookId === id).map((q) => `quote:${q.id}`);
  const all = [`book:${id}`, ...mine, ...quoteKeys];
  if (on) {
    await tombstone(...all);
    return;
  }
  for (const k of all) await forgetTombstone(k);
  // Newer than the deletion the server holds, so this device's copy wins.
  const later = now + 2;
  const p = await getProgress(id);
  if (p) await saveProgress(id, { ...p, updatedAt: later });
  const bm = await get<Bookmarks>(`bookmarks:${id}`);
  if (bm) await set(`bookmarks:${id}`, { ...bm, updatedAt: later });
  const cover = await getCover(id);
  if (cover) await set(`cover:${id}`, { ...cover, updatedAt: later });
  const tl = await get<Timeline>(`timeline:${id}`);
  if (tl) await set(`timeline:${id}`, { ...tl, updatedAt: later });
  const ppl = await get<People>(`people:${id}`);
  if (ppl) await set(`people:${id}`, { ...ppl, updatedAt: later });
  const pr = await get<Practice>(`practice:${id}`);
  if (pr) await set(`practice:${id}`, { ...pr, updatedAt: later });
  await update<Record<string, number>>(STAMPS, (s = {}) => ({
    ...s,
    ...Object.fromEntries(mine.filter((k) => /^(summary|ai):/.test(k)).map((k) => [k, later])),
  }));
  await update<Quote[]>('quotes', (l = []) => l.map((q) => (q.bookId === id ? { ...q, updatedAt: later } : q)));
  changed();
}

/** Mark a book finished (at a time) or not finished. */
export async function setFinished(id: string, finishedAt?: number): Promise<void> {
  const prev = await getProgress(id);
  const base: Progress = prev ?? { index: 0, updatedAt: 0, wordsRead: 0, secondsRead: 0 };
  const { finishedAt: _old, ...rest } = base;
  void _old;
  await saveProgress(id, { ...rest, ...(finishedAt ? { finishedAt } : {}), updatedAt: Date.now() });
  changed();
}

export const getProgress = async (id: string): Promise<Progress | undefined> => get<Progress>(`progress:${id}`);
export const saveProgress = (id: string, p: Progress) => set(`progress:${id}`, p);

export async function allProgress(ids: string[]): Promise<Record<string, Progress>> {
  const entries = await Promise.all(ids.map(async (id) => [id, await getProgress(id)] as const));
  return Object.fromEntries(entries.filter(([, p]) => p)) as Record<string, Progress>;
}

export const listQuotes = async (): Promise<Quote[]> => (await get<Quote[]>('quotes')) ?? [];
export const addQuote = async (q: Quote) => {
  await update<Quote[]>('quotes', (l = []) => [q, ...l]);
  changed();
};
export const removeQuote = async (id: string) => {
  await update<Quote[]>('quotes', (l = []) => l.filter((q) => q.id !== id));
  await tombstone(`quote:${id}`);
};

export const getSummary = (bookId: string, chapter: number) => get<string>(`summary:${bookId}:${chapter}`);
export const saveSummary = (bookId: string, chapter: number, text: string) => saveStamped(`summary:${bookId}:${chapter}`, text);

/** Cached AI results: kind of tool, book, and what it was about. */
export const getAi = <T>(kind: string, bookId: string, scope: string | number) => get<T>(`ai:${kind}:${bookId}:${scope}`);
export const saveAi = <T>(kind: string, bookId: string, scope: string | number, v: T) => saveStamped(`ai:${kind}:${bookId}:${scope}`, v);

/**
 * When each summary and AI result was last written, kept apart from the values so the values stay
 * plain (as older versions and older synced rows have them). Missing means "from before stamps": 1.
 */
const STAMPS = 'stamps';
export const listStamps = async () => (await get<Record<string, number>>(STAMPS)) ?? {};
export const setStamp = (key: string, at: number) => update<Record<string, number>>(STAMPS, (s = {}) => ({ ...s, [key]: at }));
async function saveStamped(key: string, v: unknown): Promise<void> {
  await set(key, v);
  await setStamp(key, Date.now());
  changedSoon();
}

export async function updateQuote(id: string, patch: Partial<Quote>): Promise<void> {
  changedSoon();
  await update<Quote[]>('quotes', (l = []) => l.map((q) => (q.id === id ? { ...q, ...patch, updatedAt: Date.now() } : q)));
}

export async function setDeadline(id: string, deadline?: string): Promise<void> {
  changedSoon();
  await update<BookMeta[]>(LIB, (list = []) => list.map((b) => (b.id === id ? { ...b, deadline, updatedAt: Date.now() } : b)));
}

/** Publication details for references; undefined clears them. */
export async function setEdition(id: string, edition?: Edition): Promise<void> {
  changedSoon();
  await update<BookMeta[]>(LIB, (list = []) => list.map((b) => (b.id === id ? { ...b, edition, updatedAt: Date.now() } : b)));
}

export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/* ---- Bookmarks ---- */

export interface Bookmark {
  index: number;
  label: string;
  createdAt: number;
}
export interface Bookmarks {
  updatedAt: number;
  items: Bookmark[];
}
export const getBookmarks = async (bookId: string): Promise<Bookmark[]> => (await get<Bookmarks>(`bookmarks:${bookId}`))?.items ?? [];
export async function setBookmarks(bookId: string, items: Bookmark[]): Promise<void> {
  await set(`bookmarks:${bookId}`, { updatedAt: Date.now(), items: [...items].sort((a, b) => a.index - b.index) } satisfies Bookmarks);
  changed();
}

/* ---- Chapter journal: the reader's own thoughts on each chapter ---- */

export interface Journal {
  updatedAt: number;
  entries: Record<number, string>;
}
export const getJournal = async (bookId: string): Promise<Journal> => (await get<Journal>(`journal:${bookId}`)) ?? { updatedAt: 0, entries: {} };
export async function saveJournal(bookId: string, chapter: number, text: string): Promise<Journal> {
  let out: Journal = { updatedAt: 0, entries: {} };
  await update<Journal>(`journal:${bookId}`, (j) => {
    const entries = { ...(j?.entries ?? {}) };
    if (text.trim()) entries[chapter] = text;
    else delete entries[chapter];
    out = { updatedAt: Date.now(), entries };
    return out;
  });
  changedSoon();
  return out;
}

/* ---- Timeline of events, kept under `timeline:<bookId>` ---- */

export const getTimeline = async (bookId: string): Promise<Timeline> => tidyTimeline(await get(`timeline:${bookId}`));
export async function saveTimeline(bookId: string, tl: Timeline): Promise<void> {
  await set(`timeline:${bookId}`, tl);
  changedSoon();
}

/* ---- Character notes and AI profiles, kept under `people:<bookId>` ---- */

export const getPeople = async (bookId: string): Promise<People> => tidyPeople(await get(`people:${bookId}`));
export async function savePeople(bookId: string, p: People): Promise<void> {
  await set(`people:${bookId}`, p);
  changedSoon();
}

/* ---- Timed essay practice, kept under `practice:<bookId>` ---- */

export const getPractice = async (bookId: string): Promise<Practice> => tidyPractice(await get(`practice:${bookId}`));
/** Change a book's practice attempts in one step, so a quick autosave can't overwrite a delete. */
export async function updatePractice(bookId: string, fn: (p: Practice) => Practice): Promise<Practice> {
  let out = tidyPractice(undefined);
  await update(`practice:${bookId}`, (v) => (out = fn(tidyPractice(v))));
  changedSoon();
  return out;
}

/* ---- Essay plans, kept under `essay:<id>` (not tied to one book) ---- */

export async function listEssays(): Promise<EssayPlan[]> {
  const ks = (await keys()).map(String).filter((k) => k.startsWith('essay:'));
  const plans = (await Promise.all(ks.map((k) => get(k)))).map(tidyPlan).filter((p): p is EssayPlan => !!p);
  return plans.sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function saveEssay(plan: EssayPlan): Promise<void> {
  await set(`essay:${plan.id}`, plan);
  await forgetTombstone(`essay:${plan.id}`);
  changedSoon();
}
export async function deleteEssay(id: string): Promise<void> {
  await del(`essay:${id}`);
  await tombstone(`essay:${id}`);
}

/* ---- Sync bookkeeping ---- */

/** Deleted items, remembered so other devices delete them too. */
export const listTombstones = async () => (await get<Record<string, number>>('tombstones')) ?? {};
async function tombstone(...keys: string[]) {
  if (!keys.length) return;
  // One millisecond ahead, so a delete always beats an edit made in the same instant.
  const at = Date.now() + 1;
  await update<Record<string, number>>('tombstones', (t = {}) => ({ ...t, ...Object.fromEntries(keys.map((k) => [k, at])) }));
  changed();
}
export const forgetTombstone = (key: string) => update<Record<string, number>>('tombstones', (t = {}) => {
  const { [key]: _gone, ...rest } = t;
  void _gone;
  return rest;
});

const listeners = new Set<() => void>();
/** Called whenever something worth syncing changes on this device. */
export const onLocalChange = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
function changed() {
  listeners.forEach((fn) => fn());
}
function changedSoon() {
  setTimeout(changed, 50);
}

export { set as rawSet, get as rawGet };

/** Last quiz score for each chapter of a book. */
export type QuizScores = Record<number, { score: number; total: number; at: number }>;
export const getQuizScores = async (bookId: string) => ((await get(`quizscores:${bookId}`)) as QuizScores | undefined) ?? {};
export async function saveQuizScore(bookId: string, chapter: number, score: number, total: number) {
  await update(`quizscores:${bookId}`, (v: QuizScores | undefined) => ({ ...(v ?? {}), [chapter]: { score, total, at: Date.now() } }));
  window.dispatchEvent(new CustomEvent('matilda:quiz-scored', { detail: bookId }));
}

/**
 * Ask the browser to keep Matilda's data even when the device runs low on space.
 * Without this, browsers (Safari especially) may clear a site's books after a while unused.
 */
export function keepData() {
  void navigator.storage
    ?.persisted?.()
    .then((done) => (done ? undefined : navigator.storage.persist?.()))
    .catch(() => {});
}

/* ---- Covers: a small JPEG of the book's cover, kept apart from the book ---- */

export interface Cover {
  updatedAt: number;
  /** A JPEG data URL, at most 240 px wide. */
  data: string;
  /** The reader chose this picture, so adding the book again leaves it alone. */
  own?: boolean;
}
export const getCover = (bookId: string) => get<Cover>(`cover:${bookId}`);
export async function saveCover(bookId: string, data: string, own?: boolean): Promise<void> {
  await set(`cover:${bookId}`, { updatedAt: Date.now(), data, ...(own ? { own: true } : {}) } satisfies Cover);
  await forgetTombstone(`cover:${bookId}`);
  changed();
}
export async function removeCover(bookId: string): Promise<void> {
  await del(`cover:${bookId}`);
  await tombstone(`cover:${bookId}`);
}

/* ---- Shelves the reader names ---- */

export const getShelves = async (): Promise<Shelves> => (await get<Shelves>('shelves')) ?? NO_SHELVES;
/** Save the shelves, forgetting books no longer in the library. */
export async function saveShelves(s: Shelves): Promise<Shelves> {
  const ids = new Set((await listBooks()).map((b) => b.id));
  const out = pruneShelves({ ...s, updatedAt: Date.now() }, ids);
  await set('shelves', out);
  changed();
  return out;
}
/** A book just added goes onto the shelf chosen above the shelf, if any. Returns that shelf's name. */
export async function shelveNewBook(bookId: string): Promise<string | undefined> {
  const s = await getShelves();
  const name = findShelf(s, chosenShelf());
  if (!name) return undefined;
  await saveShelves(setOnShelf(s, bookId, name, true));
  return name;
}

/* ---- Books the reader wants to read ---- */

export const getWantToRead = async (): Promise<WantList> => (await get<WantList>('wantToRead')) ?? NO_WANTS;
export async function saveWantToRead(list: WantList): Promise<WantList> {
  const out = { ...list, updatedAt: Date.now() };
  await set('wantToRead', out);
  changed();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('matilda:want'));
  return out;
}
/** A book just added ticks off its entry on the want-to-read list, if it has one. Returns the entry and where it was. */
export async function tickOffWant(title: string, author?: string): Promise<{ item: WantItem; at: number } | undefined> {
  const list = await getWantToRead();
  const item = matchWant(list, title, author);
  if (!item) return undefined;
  const at = list.items.indexOf(item);
  await saveWantToRead(removeWant(list, item.id));
  return { item, at };
}

/* ---- My words: words the reader looked up ---- */

export const getWords = async (): Promise<WordList> => (await get<WordList>('words')) ?? NO_WORDS;
const wordsChanged = () => {
  changed();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('matilda:words'));
};
/** Change the word list in one step, so two quick look-ups can't overwrite each other. */
export async function updateWords(fn: (list: WordList) => WordList): Promise<WordList> {
  let out: WordList = NO_WORDS;
  await update<WordList>('words', (l) => (out = fn(l ?? NO_WORDS)));
  wordsChanged();
  return out;
}
export const saveWords = (list: WordList) => updateWords(() => list);
/** Keep a look-up. Returns the entry's id. */
export async function keepLookUp(l: LookUp): Promise<string | undefined> {
  const out = await updateWords((list) => addLookUp(list, l));
  return out.items[0]?.id;
}

/* ---- Exams and their revision timetables ---- */

export const getExams = async (): Promise<ExamList> => (await get<ExamList>('exams')) ?? NO_EXAMS;
export async function saveExams(list: ExamList): Promise<ExamList> {
  const out = { ...list, updatedAt: Date.now() };
  await set('exams', out);
  changed();
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('matilda:exams'));
  return out;
}
