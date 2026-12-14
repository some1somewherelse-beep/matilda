import { del, get, set, update } from 'idb-keyval';
import type { BookMeta, Progress, Quote, StoredBook } from './types';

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
  await Promise.all([del(`book:${id}`), del(`progress:${id}`)]);
  await tombstone(`book:${id}`);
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
export const saveSummary = (bookId: string, chapter: number, text: string) => set(`summary:${bookId}:${chapter}`, text);

/** Cached AI results: kind of tool, book, and what it was about. */
export const getAi = <T>(kind: string, bookId: string, scope: string | number) => get<T>(`ai:${kind}:${bookId}:${scope}`);
export const saveAi = <T>(kind: string, bookId: string, scope: string | number, v: T) => set(`ai:${kind}:${bookId}:${scope}`, v);

export async function updateQuote(id: string, patch: Partial<Quote>): Promise<void> {
  changedSoon();
  await update<Quote[]>('quotes', (l = []) => l.map((q) => (q.id === id ? { ...q, ...patch, updatedAt: Date.now() } : q)));
}

export async function setDeadline(id: string, deadline?: string): Promise<void> {
  changedSoon();
  await update<BookMeta[]>(LIB, (list = []) => list.map((b) => (b.id === id ? { ...b, deadline, updatedAt: Date.now() } : b)));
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

/* ---- Sync bookkeeping ---- */

/** Deleted items, remembered so other devices delete them too. */
export const listTombstones = async () => (await get<Record<string, number>>('tombstones')) ?? {};
async function tombstone(key: string) {
  // One millisecond ahead, so a delete always beats an edit made in the same instant.
  await update<Record<string, number>>('tombstones', (t = {}) => ({ ...t, [key]: Date.now() + 1 }));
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
  void navigator.storage?.persisted?.().then((done) => (done ? undefined : navigator.storage.persist?.())).catch(() => {});
}
