import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { clear } from 'idb-keyval';
import { syncNow, unpack } from '../sync';
import { addQuote, deleteBook, listBooks, listQuotes, loadBook, saveBook, saveProgress, getProgress, renameBook } from '../storage';
import type { StoredBook } from '../types';

/** A tiny in-memory stand-in for the Supabase table. */
function fakeSupabase() {
  const rows = new Map<string, { key: string; value: unknown; updated_at: number }>();
  const sb = {
    auth: { getSession: async () => ({ data: { session: { user: { email: 'a@b.c' } } } }) },
    from: () => ({
      select: (cols: string) => ({
        range: async (a: number, b: number) => ({ data: [...rows.values()].slice(a, b + 1).map((r) => (cols.includes('value') ? r : { key: r.key, updated_at: r.updated_at })), error: null }),
        in: async (_c: string, keys: string[]) => ({ data: keys.map((k) => rows.get(k)).filter(Boolean), error: null }),
      }),
      upsert: async (r: unknown) => {
        for (const row of Array.isArray(r) ? r : [r]) rows.set(row.key, JSON.parse(JSON.stringify(row)));
        return { error: null };
      },
    }),
  };
  return { sb: sb as never, rows };
}

const book: StoredBook = {
  id: 'b1',
  title: 'The Odyssey',
  format: 'epub',
  addedAt: 1000,
  wordCount: 3,
  chapterCount: 1,
  hue: 0,
  chapters: [{ title: 'Book 1', paras: [{ text: 'Tell me about' }] }],
};

describe('sync', () => {
  it('pushes a library and pulls it onto an empty device', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book);
    await saveProgress('b1', { index: 2, updatedAt: 5000, wordsRead: 2, secondsRead: 1 });
    await addQuote({ id: 'q1', bookId: 'b1', bookTitle: 'The Odyssey', chapterTitle: 'Book 1', text: 'Tell me', createdAt: 2000 });
    const first = await syncNow(sb);
    expect(first.pushed).toBe(3);
    expect(rows.has('book:b1')).toBe(true);

    await clear(); // a second, empty device
    const second = await syncNow(sb);
    expect(second.pulled).toBe(3);
    expect((await loadBook('b1'))?.chapters[0].paras[0].text).toBe('Tell me about');
    expect((await getProgress('b1'))?.index).toBe(2);
    expect((await listQuotes()).map((q) => q.id)).toEqual(['q1']);
    expect((await syncNow(sb)).pushed).toBe(0);
  });

  it('carries renames and deletions across', async () => {
    const { sb, rows } = fakeSupabase();
    await clear();
    await saveBook(book);
    await syncNow(sb);
    await renameBook('b1', 'Odyssey (Wilson)');
    await syncNow(sb);
    expect(((await unpack(rows.get('book:b1')!.value)) as StoredBook).title).toBe('Odyssey (Wilson)');
    await deleteBook('b1');
    await syncNow(sb);
    expect(rows.get('book:b1')!.value).toEqual({ deleted: true });

    // another device that still has the book drops it
    await clear();
    await saveBook(book);
    await syncNow(sb);
    expect(await listBooks()).toEqual([]);
  });
});

describe('sync size', () => {
  it('sends books compressed and reads them back', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    const big: StoredBook = { ...book, id: 'big', chapters: [{ title: 'Book 1', paras: Array.from({ length: 2000 }, (_, i) => ({ text: `Line ${i} of the long song about the man of many turns.` })) }] };
    await saveBook(big);
    await syncNow(sb);
    const stored = rows.get('book:big')!.value as { gz: string };
    expect(typeof stored.gz).toBe('string');
    expect(stored.gz.length).toBeLessThan(JSON.stringify(big).length / 3);
    await clear();
    await syncNow(sb);
    expect((await loadBook('big'))?.chapters[0].paras[1999].text).toContain('Line 1999');
  });
});
