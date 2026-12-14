import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { clear, get } from 'idb-keyval';
import { coverCandidates, imageType, pageImageRefs, thumbSize, type ManifestItem } from '../cover';
import {
  NO_SHELVES,
  addShelf,
  filterBooks,
  filtering,
  findShelf,
  mergeShelves,
  pruneShelves,
  removeShelf,
  renameShelf,
  setOnShelf,
  shelfCounts,
  shelvesOf,
  type Shelves,
} from '../shelves';
import { deleteBook, getCover, getShelves, listTombstones, removeCover, saveBook, saveCover, saveShelves, setConfidential } from '../storage';
import { syncNow } from '../sync';
import { makeBackup, restoreBackup } from '../export';
import { DEFAULT_SETTINGS } from '../settings';
import type { StoredBook } from '../types';

const img = (id: string, href: string, properties?: string): ManifestItem => ({ id, href, type: 'image/jpeg', properties });
const page = (id: string, href: string): ManifestItem => ({ id, href, type: 'application/xhtml+xml' });

describe('finding an EPUB cover', () => {
  it('prefers the EPUB 3 cover-image item', () => {
    const items = [img('a', 'OEBPS/a.jpg'), img('c', 'OEBPS/images/front.jpg', 'cover-image'), img('cover', 'OEBPS/cover.jpg')];
    expect(coverCandidates({ items })[0]).toBe('OEBPS/images/front.jpg');
  });

  it('then the EPUB 2 cover meta, by id or by path', () => {
    const items = [img('x1', 'OEBPS/x1.jpg'), img('pic9', 'OEBPS/pic9.jpg')];
    expect(coverCandidates({ items, metaCover: 'pic9' })[0]).toBe('OEBPS/pic9.jpg');
    expect(coverCandidates({ items, metaCover: 'x1.jpg' })[0]).toBe('OEBPS/x1.jpg');
    // A meta pointing at something that isn't a picture is ignored.
    expect(coverCandidates({ items: [...items, page('p', 'OEBPS/p.html')], metaCover: 'p' })).toEqual([]);
  });

  it('then the first picture on the guide’s cover page, or the guide’s own picture', () => {
    const items = [page('cv', 'OEBPS/cover.xhtml'), img('i1', 'OEBPS/i1.png'), img('i2', 'OEBPS/i2.png')];
    expect(coverCandidates({ items, guideHref: 'OEBPS/cover.xhtml', guideImages: ['OEBPS/i2.png', 'OEBPS/i1.png'] })[0]).toBe('OEBPS/i2.png');
    expect(coverCandidates({ items, guideHref: 'OEBPS/i1.png' })[0]).toBe('OEBPS/i1.png');
  });

  it('then a picture called cover', () => {
    const items = [img('a', 'a.jpg'), img('b', 'Images/Cover_front.JPG')];
    expect(coverCandidates({ items })).toEqual(['Images/Cover_front.JPG']);
  });

  it('finally the first big picture on the first page (a converted PDF such as Wilson’s Odyssey)', () => {
    const items = [img('id3', 'index-1_1.jpg'), img('id4', 'index-2_1.jpg'), img('id5', 'index-3_1.jpg')];
    const firstPageImages = [
      { href: 'logo.jpg', size: 1200 },
      { href: 'index-1_1.jpg', size: 142862 },
      { href: 'index-2_1.jpg', size: 142862 },
    ];
    expect(coverCandidates({ items, firstPageImages })).toEqual(['index-1_1.jpg']);
    expect(coverCandidates({ items, firstPageImages: [{ href: 'tiny.png', size: 93 }] })).toEqual([]);
  });

  it('lists each place once, best first', () => {
    const items = [img('cover', 'cover.jpg', 'cover-image')];
    expect(coverCandidates({ items, metaCover: 'cover', guideHref: 'cover.jpg', firstPageImages: [{ href: 'cover.jpg', size: 50000 }] })).toEqual([
      'cover.jpg',
    ]);
  });

  it('reads the pictures a page shows', () => {
    const html = `<body><p><img class="c" src="../Images/a.jpg" alt=""/></p>
      <svg><image width="600" height="800" xlink:href="b.png"/></svg><img src='c.gif'><img src="data:image/png;base64,xx"><img data-src="no.jpg" src="a.jpg"></body>`;
    expect(pageImageRefs(html)).toEqual(['../Images/a.jpg', 'b.png', 'c.gif', 'a.jpg']);
  });

  it('knows picture types and thumbnail sizes', () => {
    expect(imageType('x/Y.JPG')).toBe('image/jpeg');
    expect(imageType('a.svg')).toBe('image/svg+xml');
    expect(thumbSize(1200, 1800)).toEqual({ w: 240, h: 360 });
    expect(thumbSize(100, 150)).toEqual({ w: 100, h: 150 });
    expect(thumbSize(300, 3000)).toEqual({ w: 40, h: 400 });
    expect(thumbSize(0, 10)).toEqual({ w: 0, h: 0 });
  });
});

describe('shelves you name yourself', () => {
  const books = [
    { id: 'a', title: 'Middlemarch', author: 'George Eliot' },
    { id: 'b', title: 'Bleak House', author: 'Charles Dickens' },
    { id: 'c', title: 'Q3 report' },
  ];

  it('treats names that differ only by case as the same shelf', () => {
    let s = addShelf(NO_SHELVES, '  Victorian   novel ').shelves;
    expect(s.names).toEqual(['Victorian novel']);
    const again = addShelf(s, 'victorian NOVEL');
    expect(again.name).toBe('Victorian novel');
    expect(again.shelves.names).toHaveLength(1);
    s = setOnShelf(s, 'a', 'VICTORIAN novel', true);
    expect(shelvesOf(s, 'a')).toEqual(['Victorian novel']);
    expect(findShelf(s, 'victorian novel')).toBe('Victorian novel');
    expect(addShelf(s, '   ').name).toBe('');
  });

  it('puts a book on several shelves and takes it off one', () => {
    let s = setOnShelf(NO_SHELVES, 'a', 'Victorian novel', true);
    s = setOnShelf(s, 'a', 'Exam texts', true);
    s = setOnShelf(s, 'a', 'Exam texts', true);
    expect(shelvesOf(s, 'a')).toEqual(['Victorian novel', 'Exam texts']);
    s = setOnShelf(s, 'a', 'exam texts', false);
    expect(shelvesOf(s, 'a')).toEqual(['Victorian novel']);
    expect(s.names).toEqual(['Victorian novel', 'Exam texts']);
    s = setOnShelf(s, 'a', 'Victorian novel', false);
    expect(s.books).toEqual({});
  });

  it('renames a shelf, refusing a name another shelf has', () => {
    let s = setOnShelf(setOnShelf(NO_SHELVES, 'a', 'Victorian', true), 'c', 'Work', true);
    s = renameShelf(s, 'victorian', 'Victorian novel')!;
    expect(s.names).toEqual(['Victorian novel', 'Work']);
    expect(shelvesOf(s, 'a')).toEqual(['Victorian novel']);
    expect(renameShelf(s, 'Work', 'VICTORIAN NOVEL')).toBeNull();
    expect(renameShelf(s, 'Work', 'WORK')!.names).toEqual(['Victorian novel', 'WORK']);
    expect(renameShelf(s, 'Nope', 'x')).toBeNull();
    expect(renameShelf(s, 'Work', ' ')).toBeNull();
  });

  it('removes a shelf but keeps its books', () => {
    let s = setOnShelf(setOnShelf(NO_SHELVES, 'a', 'Work', true), 'a', 'Later', true);
    s = removeShelf(s, 'work');
    expect(s.names).toEqual(['Later']);
    expect(shelvesOf(s, 'a')).toEqual(['Later']);
    expect(removeShelf(s, 'Later').books).toEqual({});
  });

  it('counts, prunes and merges', () => {
    let s = setOnShelf(setOnShelf(setOnShelf(NO_SHELVES, 'a', 'Victorian novel', true), 'b', 'Victorian novel', true), 'c', 'Work', true);
    expect(shelfCounts(s, books)).toEqual({ 'Victorian novel': 2, Work: 1 });
    s = { ...s, books: { ...s.books, gone: ['Work'], b: ['Victorian novel', 'Deleted shelf'] } };
    const pruned = pruneShelves(s, new Set(['a', 'b', 'c']));
    expect(Object.keys(pruned.books).sort()).toEqual(['a', 'b', 'c']);
    expect(pruned.books.b).toEqual(['Victorian novel']);
    const theirs: Shelves = { updatedAt: 9, names: ['work', 'Poetry'], books: { a: ['Poetry'], c: ['work'] } };
    const merged = mergeShelves(pruned, theirs);
    expect(merged.names).toEqual(['Victorian novel', 'Work', 'Poetry']);
    expect(shelvesOf(merged, 'a')).toEqual(['Victorian novel', 'Poetry']);
    expect(shelvesOf(merged, 'c')).toEqual(['Work']);
    expect(merged.updatedAt).toBe(9);
  });

  it('combines the shelf, the Show list and the find box', () => {
    const s = setOnShelf(setOnShelf(NO_SHELVES, 'a', 'Victorian novel', true), 'b', 'Victorian novel', true);
    const state = (b: { id: string }) => (b.id === 'a' ? 'finished' : 'reading');
    const ids = (f: Parameters<typeof filterBooks>[1]) => filterBooks(books, f, s, state).map((b) => b.id);
    expect(ids({ find: '', show: 'all', shelf: '' })).toEqual(['a', 'b', 'c']);
    expect(ids({ find: '', show: 'all', shelf: 'victorian novel' })).toEqual(['a', 'b']);
    expect(ids({ find: '', show: 'reading', shelf: 'Victorian novel' })).toEqual(['b']);
    expect(ids({ find: 'eliot', show: 'all', shelf: 'Victorian novel' })).toEqual(['a']);
    expect(ids({ find: 'eliot', show: 'reading', shelf: 'Victorian novel' })).toEqual([]);
    // A shelf that no longer exists hides everything (and "Clear filters" shows).
    expect(ids({ find: '', show: 'all', shelf: 'Gone' })).toEqual([]);
    expect(filtering({ find: ' ', show: 'all', shelf: '' })).toBe(false);
    expect(filtering({ find: '', show: 'all', shelf: 'Work' })).toBe(true);
  });
});

/* ---- Storage, sync and backup ---- */

(globalThis as { window?: unknown }).window ??= { dispatchEvent: () => true };
(globalThis as { CustomEvent?: unknown }).CustomEvent ??= class {};

const book = (id: string): StoredBook => ({
  id,
  title: `Book ${id}`,
  format: 'epub',
  addedAt: 1000,
  wordCount: 3,
  chapterCount: 1,
  hue: 0,
  chapters: [{ title: 'One', paras: [{ text: 'Tell me about' }] }],
});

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

describe('covers and shelves are kept, synced and backed up', () => {
  it('removes a book’s cover with the book, and remembers removals for sync', async () => {
    await clear();
    await saveBook(book('b1'));
    await saveCover('b1', 'data:image/jpeg;base64,AAA');
    expect((await getCover('b1'))?.data).toBe('data:image/jpeg;base64,AAA');
    await removeCover('b1');
    expect(await getCover('b1')).toBeUndefined();
    expect((await listTombstones())['cover:b1']).toBeGreaterThan(0);
    await saveCover('b1', 'data:image/jpeg;base64,BBB', true);
    expect((await listTombstones())['cover:b1']).toBeUndefined();
    expect((await getCover('b1'))?.own).toBe(true);
    await deleteBook('b1');
    expect(await get('cover:b1')).toBeUndefined();
    expect((await listTombstones())['cover:b1']).toBeGreaterThan(0);
  });

  it('prunes deleted books from the shelves on save', async () => {
    await clear();
    await saveBook(book('b1'));
    await saveShelves(setOnShelf(setOnShelf(NO_SHELVES, 'b1', 'Work', true), 'gone', 'Work', true));
    expect((await getShelves()).books).toEqual({ b1: ['Work'] });
  });

  it('syncs covers and the shelves document to another device, but not a private book’s', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book('b1'));
    await saveBook(book('p1'));
    await setConfidential('p1', true);
    await saveCover('b1', 'data:image/jpeg;base64,COVER');
    await saveCover('p1', 'data:image/jpeg;base64,SECRET');
    await saveShelves(setOnShelf(setOnShelf(NO_SHELVES, 'b1', 'Work', true), 'p1', 'Work', true));
    await syncNow(sb);
    expect(rows.has('cover:b1')).toBe(true);
    expect(rows.has('cover:p1')).toBe(false);
    expect((rows.get('shelves')!.value as Shelves).books).toEqual({ b1: ['Work'] });

    await clear(); // another device
    await syncNow(sb);
    expect((await getCover('b1'))?.data).toBe('data:image/jpeg;base64,COVER');
    expect((await getShelves()).names).toEqual(['Work']);
    expect((await getShelves()).books).toEqual({ b1: ['Work'] });
  });

  it('keeps this device’s private books on their shelves when another device’s shelves arrive', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book('b1'));
    await saveBook(book('p1'));
    await setConfidential('p1', true);
    await saveShelves(setOnShelf(NO_SHELVES, 'p1', 'Work', true));
    const later = Date.now() + 10_000;
    rows.set('shelves', { key: 'shelves', value: { updatedAt: later, names: ['Work', 'Poetry'], books: { b1: ['Poetry'] } }, updated_at: later });
    await syncNow(sb);
    const s = await getShelves();
    expect(s.names).toEqual(['Work', 'Poetry']);
    expect(s.books).toEqual({ b1: ['Poetry'], p1: ['Work'] });
  });

  it('carries covers and shelves in a backup', async () => {
    await clear();
    await saveBook(book('b1'));
    await saveCover('b1', 'data:image/jpeg;base64,COVER', true);
    await saveShelves(setOnShelf(NO_SHELVES, 'b1', 'Victorian novel', true));
    const file = new File([await makeBackup(DEFAULT_SETTINGS)], 'backup.json');
    await clear();
    await saveShelves(addShelf(NO_SHELVES, 'Work').shelves);
    await restoreBackup(file);
    expect((await getCover('b1'))?.own).toBe(true);
    const s = await getShelves();
    expect(s.names).toEqual(['Work', 'Victorian novel']);
    expect(shelvesOf(s, 'b1')).toEqual(['Victorian novel']);
  });
});
