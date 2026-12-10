import { del, get, set, update } from 'idb-keyval';
import type { BookMeta, Progress, Quote, StoredBook } from './types';

const LIB = 'library';

export const listBooks = async (): Promise<BookMeta[]> => (await get<BookMeta[]>(LIB)) ?? [];

export async function saveBook(book: StoredBook): Promise<void> {
  const { chapters, ...meta } = book;
  await set(`book:${book.id}`, chapters);
  await update<BookMeta[]>(LIB, (list = []) => [meta, ...list.filter((b) => b.id !== book.id)]);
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
  await update<BookMeta[]>(LIB, (list = []) => list.map((b) => (b.id === id ? { ...b, title, author } : b)));
}

export async function deleteBook(id: string): Promise<void> {
  await update<BookMeta[]>(LIB, (list = []) => list.filter((b) => b.id !== id));
  await Promise.all([del(`book:${id}`), del(`progress:${id}`)]);
}

export const getProgress = async (id: string): Promise<Progress | undefined> => get<Progress>(`progress:${id}`);
export const saveProgress = (id: string, p: Progress) => set(`progress:${id}`, p);

export async function allProgress(ids: string[]): Promise<Record<string, Progress>> {
  const entries = await Promise.all(ids.map(async (id) => [id, await getProgress(id)] as const));
  return Object.fromEntries(entries.filter(([, p]) => p)) as Record<string, Progress>;
}

export const listQuotes = async (): Promise<Quote[]> => (await get<Quote[]>('quotes')) ?? [];
export const addQuote = (q: Quote) => update<Quote[]>('quotes', (l = []) => [q, ...l]);
export const removeQuote = (id: string) => update<Quote[]>('quotes', (l = []) => l.filter((q) => q.id !== id));

export const getSummary = (bookId: string, chapter: number) => get<string>(`summary:${bookId}:${chapter}`);
export const saveSummary = (bookId: string, chapter: number, text: string) => set(`summary:${bookId}:${chapter}`, text);

/** Cached AI results: kind of tool, book, and what it was about. */
export const getAi = <T>(kind: string, bookId: string, scope: string | number) => get<T>(`ai:${kind}:${bookId}:${scope}`);
export const saveAi = <T>(kind: string, bookId: string, scope: string | number, v: T) => set(`ai:${kind}:${bookId}:${scope}`, v);

export async function updateQuote(id: string, patch: Partial<Quote>): Promise<void> {
  await update<Quote[]>('quotes', (l = []) => l.map((q) => (q.id === id ? { ...q, ...patch } : q)));
}

export async function setDeadline(id: string, deadline?: string): Promise<void> {
  await update<BookMeta[]>(LIB, (list = []) => list.map((b) => (b.id === id ? { ...b, deadline } : b)));
}

export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
