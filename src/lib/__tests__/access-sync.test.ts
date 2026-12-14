import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { clear, get, keys } from 'idb-keyval';
import { syncNow } from '../sync';
import {
  addQuote,
  bookOfKey,
  deleteBook,
  getBookmarks,
  getProgress,
  getSummary,
  listBooks,
  listQuotes,
  rawSet,
  saveAi,
  saveBook,
  saveProgress,
  saveQuizScore,
  saveSummary,
  setBookmarks,
  setConfidential,
} from '../storage';
import type { StoredBook } from '../types';

function fakeSupabase() {
  const rows = new Map<string, { key: string; value: unknown; updated_at: number }>();
  const sb = {
    auth: { getSession: async () => ({ data: { session: { user: { email: 'a@b.c' } } } }) },
    from: () => ({
      select: (cols: string) => ({
        range: async (a: number, b: number) => ({
          data: [...rows.values()].slice(a, b + 1).map((r) => (cols.includes('value') ? r : { key: r.key, updated_at: r.updated_at })),
          error: null,
        }),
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
const tick = () => new Promise((r) => setTimeout(r, 5));
// Stand-in for window events in node.
(globalThis as { window?: unknown }).window ??= { dispatchEvent: () => true };
(globalThis as { CustomEvent?: unknown }).CustomEvent ??= class {};

describe('bookOfKey', () => {
  it('finds the book behind each kind of record', () => {
    expect(bookOfKey('progress:b1')).toBe('b1');
    expect(bookOfKey('summary:b1:3')).toBe('b1');
    expect(bookOfKey('ai:tracker:b1:2')).toBe('b1');
    expect(bookOfKey('bookmarks:b1')).toBe('b1');
    expect(bookOfKey('quizscores:b1')).toBe('b1');
    expect(bookOfKey('journal:b1')).toBe('b1');
    expect(bookOfKey('timeline:b1')).toBe('b1');
    expect(bookOfKey('people:b1')).toBe('b1');
    expect(bookOfKey('practice:b1')).toBe('b1');
    expect(bookOfKey('book:b1')).toBeUndefined();
    expect(bookOfKey('quotes')).toBeUndefined();
    expect(bookOfKey('tombstones')).toBeUndefined();
  });
});

describe('removing a book', () => {
  it('removes its bookmarks, summaries, AI notes, quiz scores, journal, timeline and character notes, but keeps quotes', async () => {
    await clear();
    await saveBook(book);
    await saveBook({ ...book, id: 'b2' });
    await saveProgress('b1', { index: 2, updatedAt: 5000, wordsRead: 2, secondsRead: 1 });
    await saveSummary('b1', 0, 'A summary');
    await saveAi('tracker', 'b1', 0, { people: [] });
    await setBookmarks('b1', [{ index: 1, label: 'x', createdAt: 1 }]);
    await saveQuizScore('b1', 0, 2, 3);
    await rawSet('journal:b1', [{ text: 'Thoughts' }]);
    await rawSet('timeline:b1', { updatedAt: 1, events: [], built: [] });
    await rawSet('people:b1', { updatedAt: 1, people: {} });
    await rawSet('practice:b1', { updatedAt: 1, attempts: [], gone: {} });
    await saveSummary('b2', 0, 'Keep me');
    await addQuote({ id: 'q1', bookId: 'b1', bookTitle: 'The Odyssey', chapterTitle: 'Book 1', text: 'Tell me', createdAt: 2000 });
    await deleteBook('b1');
    const left = (await keys()).map(String).filter((k) => k.includes('b1'));
    expect(left).toEqual([]);
    expect(await getSummary('b2', 0)).toBe('Keep me');
    expect((await listQuotes()).length).toBe(1);
    const tombs = (await get<Record<string, number>>('tombstones'))!;
    expect(Object.keys(tombs).sort()).toEqual([
      'ai:tracker:b1:0',
      'book:b1',
      'bookmarks:b1',
      'journal:b1',
      'people:b1',
      'practice:b1',
      'progress:b1',
      'summary:b1:0',
      'timeline:b1',
    ]);
  });

  it('stops pulling a deleted book’s progress on every sync (A22)', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book);
    await saveProgress('b1', { index: 2, updatedAt: 5000, wordsRead: 2, secondsRead: 1 });
    await syncNow(sb);
    await deleteBook('b1');
    await syncNow(sb);
    expect(rows.get('progress:b1')!.value).toEqual({ deleted: true });
    for (let i = 0; i < 3; i++) expect((await syncNow(sb)).pulled).toBe(0);
    expect(await getProgress('b1')).toBeUndefined();
  });

  it('cleans up rows an older version left behind for a deleted book', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    rows.set('book:b1', { key: 'book:b1', value: { deleted: true }, updated_at: 9000 });
    rows.set('progress:b1', { key: 'progress:b1', value: { index: 1, updatedAt: 8000, wordsRead: 0, secondsRead: 0 }, updated_at: 8000 });
    await rawSet('tombstones', { 'book:b1': 9000 });
    expect((await syncNow(sb)).pulled).toBe(0);
    expect(rows.get('progress:b1')!.value).toEqual({ deleted: true });
    expect(await getProgress('b1')).toBeUndefined();
    expect((await syncNow(sb)).pushed).toBe(0);
  });

  it('removes what was made from a book when another device deletes it', async () => {
    await clear();
    const { sb } = fakeSupabase();
    await saveBook(book);
    await saveSummary('b1', 0, 'A summary');
    await syncNow(sb);
    await deleteBook('b1');
    await syncNow(sb);
    // a second device that still has it all
    await clear();
    await saveBook(book);
    await saveSummary('b1', 0, 'A summary');
    await setBookmarks('b1', [{ index: 1, label: 'x', createdAt: 1 }]);
    await syncNow(sb);
    expect(await listBooks()).toEqual([]);
    expect(await getSummary('b1', 0)).toBeUndefined();
    expect(await getBookmarks('b1')).toEqual([]);
  });
});

describe('summaries sync with real times (A20)', () => {
  it('sends a rewritten summary to other devices', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book);
    await saveSummary('b1', 0, 'first summary');
    await syncNow(sb);
    expect(rows.get('summary:b1:0')!.updated_at).toBeGreaterThan(1);
    await tick();
    await saveSummary('b1', 0, 'second summary');
    expect((await syncNow(sb)).pushed).toBe(1);
    expect(rows.get('summary:b1:0')!.value).toBe('second summary');
    // device B had the first one
    await clear();
    await saveBook(book);
    await rawSet('summary:b1:0', 'first summary');
    await syncNow(sb);
    expect(await getSummary('b1', 0)).toBe('second summary');
    expect((await syncNow(sb)).pushed + (await syncNow(sb)).pulled).toBe(0);
  });

  it('still reads rows written with the old fixed stamp', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    rows.set('summary:b1:0', { key: 'summary:b1:0', value: 'old row', updated_at: 1 });
    await saveBook(book);
    await syncNow(sb);
    expect(await getSummary('b1', 0)).toBe('old row');
    expect((await syncNow(sb)).pulled).toBe(0);
  });
});

describe('keep on this device only', () => {
  it('never syncs a confidential book or what was made from it, and removes a synced copy', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book);
    await saveProgress('b1', { index: 2, updatedAt: 5000, wordsRead: 2, secondsRead: 1 });
    await saveSummary('b1', 0, 'secret summary');
    await addQuote({ id: 'q1', bookId: 'b1', bookTitle: 'The Odyssey', chapterTitle: 'Book 1', text: 'Tell me', createdAt: 2000 });
    await syncNow(sb);
    expect(rows.has('book:b1')).toBe(true);
    await setConfidential('b1', true);
    await syncNow(sb);
    for (const k of ['book:b1', 'progress:b1', 'summary:b1:0', 'quote:q1']) expect(rows.get(k)!.value).toEqual({ deleted: true });
    // New work on the book stays here too.
    await tick();
    await saveSummary('b1', 1, 'another');
    await saveProgress('b1', { index: 3, updatedAt: Date.now() + 50, wordsRead: 3, secondsRead: 2 });
    await syncNow(sb);
    expect(rows.has('summary:b1:1')).toBe(false);
    expect(rows.get('progress:b1')!.value).toEqual({ deleted: true });
    expect((await listBooks())[0].confidential).toBe(true);
    expect(await getSummary('b1', 0)).toBe('secret summary');
    expect((await syncNow(sb)).pushed).toBe(0);
  });

  it('refuses a newer copy another device sends, and clears it from the server', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook({ ...book, confidential: true });
    rows.set('progress:b1', {
      key: 'progress:b1',
      value: { index: 9, updatedAt: Date.now() + 1e6, wordsRead: 0, secondsRead: 0 },
      updated_at: Date.now() + 1e6,
    });
    expect((await syncNow(sb)).pulled).toBe(0);
    expect(await getProgress('b1')).toBeUndefined();
    expect(rows.get('progress:b1')!.value).toEqual({ deleted: true });
  });

  it('syncs again when switched off', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book);
    await saveProgress('b1', { index: 2, updatedAt: 5000, wordsRead: 2, secondsRead: 1 });
    await syncNow(sb);
    await setConfidential('b1', true);
    await syncNow(sb);
    await tick();
    await setConfidential('b1', false);
    await syncNow(sb);
    expect((rows.get('progress:b1')!.value as { index: number }).index).toBe(2);
    expect(rows.get('book:b1')!.value).not.toEqual({ deleted: true });
    expect(await getProgress('b1')).toBeDefined();
  });
});

describe('timeline sync', () => {
  it('sends the timeline to another device, and keeps a confidential book’s timeline here', async () => {
    const { getTimeline, saveTimeline } = await import('../storage');
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book);
    const tl = { updatedAt: Date.now(), built: [], events: [{ id: 'e1', at: 1, chapter: 0, text: 'Telemachus speaks', source: 'mine' as const }] };
    await saveTimeline('b1', tl);
    await syncNow(sb);
    expect(rows.get('timeline:b1')!.value).toEqual(tl);
    // another device
    await clear();
    await saveBook(book);
    await syncNow(sb);
    expect((await getTimeline('b1')).events.map((e) => e.text)).toEqual(['Telemachus speaks']);
    await setConfidential('b1', true);
    await syncNow(sb);
    expect(rows.get('timeline:b1')!.value).toEqual({ deleted: true });
    await tick();
    await saveTimeline('b1', { ...tl, updatedAt: Date.now() + 10, events: [] });
    await syncNow(sb);
    expect(rows.get('timeline:b1')!.value).toEqual({ deleted: true });
    // Back to syncing: this device's copy goes up again.
    await setConfidential('b1', false);
    await syncNow(sb);
    expect(rows.get('timeline:b1')!.value).toMatchObject({ events: [] });
  });
});

describe('timeline and character notes sync merge entry by entry', () => {
  it('keeps events and notes added on both devices before they synced', async () => {
    const { getTimeline, saveTimeline, getPeople, savePeople } = await import('../storage');
    const ev = (id: string, text: string, t: number) => ({ id, at: t, chapter: 0, text, source: 'mine' as const, updatedAt: t });
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book);
    const t0 = Date.now();
    await saveTimeline('b1', { updatedAt: t0, built: [], events: [ev('a1', 'Made on A', t0)] });
    await savePeople('b1', { updatedAt: t0, people: { athena: { name: 'Athena', note: 'On A', updatedAt: t0 } } });
    await syncNow(sb);
    // Device B: has its own copy, made before it ever synced, and newer.
    await clear();
    await saveBook(book);
    await saveTimeline('b1', { updatedAt: t0 + 5, built: [], events: [ev('b1', 'Made on B', t0 + 5)] });
    await savePeople('b1', { updatedAt: t0 + 5, people: { nestor: { name: 'Nestor', note: 'On B', updatedAt: t0 + 5 } } });
    await syncNow(sb);
    // B's newer copy went up whole; A's events must still be in it once A syncs and merges.
    await clear();
    await saveBook(book);
    await saveTimeline('b1', { updatedAt: t0, built: [], events: [ev('a1', 'Made on A', t0), ev('a2', 'Also on A', t0 + 1)] });
    await savePeople('b1', { updatedAt: t0, people: { athena: { name: 'Athena', note: 'On A', updatedAt: t0 } } });
    await syncNow(sb);
    expect((await getTimeline('b1')).events.map((e) => e.text)).toEqual(['Made on A', 'Also on A', 'Made on B']);
    expect(Object.keys((await getPeople('b1')).people).sort()).toEqual(['athena', 'nestor']);
    // The merged copy goes back up on the next sync.
    await tick();
    await syncNow(sb);
    expect((rows.get('timeline:b1')!.value as { events: unknown[] }).events).toHaveLength(3);
    expect(Object.keys((rows.get('people:b1')!.value as { people: object }).people).sort()).toEqual(['athena', 'nestor']);
  });
});

describe('character notes sync', () => {
  it('sends notes and profiles to another device, and keeps a confidential book’s here', async () => {
    const { getPeople, savePeople } = await import('../storage');
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book);
    const ppl = { updatedAt: Date.now(), people: { telemachus: { name: 'Telemachus', note: 'Grows up', updatedAt: Date.now() } } };
    await savePeople('b1', ppl);
    await syncNow(sb);
    expect(rows.get('people:b1')!.value).toEqual(ppl);
    // another device
    await clear();
    await saveBook(book);
    await syncNow(sb);
    expect((await getPeople('b1')).people.telemachus.note).toBe('Grows up');
    await setConfidential('b1', true);
    await syncNow(sb);
    expect(rows.get('people:b1')!.value).toEqual({ deleted: true });
    await tick();
    await savePeople('b1', { updatedAt: Date.now() + 10, people: {} });
    await syncNow(sb);
    expect(rows.get('people:b1')!.value).toEqual({ deleted: true });
    // Back to syncing: this device's copy goes up again.
    await setConfidential('b1', false);
    await syncNow(sb);
    expect(rows.get('people:b1')!.value).toMatchObject({ people: {} });
  });
});

describe('practice sync', () => {
  const attempt = (id: string, at: number, text = 'An answer') => ({
    id,
    question: 'How does Homer present Telemachus?',
    limit: 30,
    used: 60,
    text,
    startedAt: at,
    updatedAt: at,
  });

  it('merges attempts from two devices one by one, and keeps a confidential book’s here', async () => {
    const { getPractice, updatePractice } = await import('../storage');
    const { putAttempt, removeAttempt } = await import('../practice');
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book);
    await updatePractice('b1', (p) => putAttempt(p, attempt('a1', 1000)));
    await syncNow(sb);
    expect((rows.get('practice:b1')!.value as { attempts: unknown[] }).attempts).toHaveLength(1);
    // Another device that never saw a1 writes its own attempt, later, and syncs first.
    await clear();
    await saveBook(book);
    await tick();
    await updatePractice('b1', (p) => putAttempt(p, attempt('b1', 2000)));
    await syncNow(sb);
    // The first device comes back: its a1 and the other device's b1 are both kept.
    await clear();
    await saveBook(book);
    await rawSet('practice:b1', { updatedAt: 1000, attempts: [attempt('a1', 1000)], gone: {} });
    await syncNow(sb);
    expect((await getPractice('b1')).attempts.map((a) => a.id).sort()).toEqual(['a1', 'b1']);
    // And it sends the merged copy back up.
    await syncNow(sb);
    expect((rows.get('practice:b1')!.value as { attempts: { id: string }[] }).attempts.map((a) => a.id).sort()).toEqual(['a1', 'b1']);
    // A deletion travels and isn't undone by the other copy.
    await tick();
    await updatePractice('b1', (p) => removeAttempt(p, 'a1'));
    await syncNow(sb);
    expect((rows.get('practice:b1')!.value as { attempts: { id: string }[] }).attempts.map((a) => a.id)).toEqual(['b1']);
    // Kept on this device only.
    await setConfidential('b1', true);
    await syncNow(sb);
    expect(rows.get('practice:b1')!.value).toEqual({ deleted: true });
    await tick();
    await updatePractice('b1', (p) => putAttempt(p, attempt('c1', Date.now())));
    await syncNow(sb);
    expect(rows.get('practice:b1')!.value).toEqual({ deleted: true });
    await setConfidential('b1', false);
    await syncNow(sb);
    expect((rows.get('practice:b1')!.value as { attempts: { id: string }[] }).attempts.map((a) => a.id).sort()).toEqual(['b1', 'c1']);
  });
});
