import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { clear } from 'idb-keyval';
import {
  NO_WANTS,
  addWants,
  editWant,
  looksLikeAuthor,
  matchWant,
  mergeWants,
  moveWant,
  parseWantLine,
  parseWantList,
  removeWant,
  restoreWant,
  titleKey,
  type WantList,
} from '../wantToRead';
import { getWantToRead, saveWantToRead, tickOffWant } from '../storage';
import { syncNow } from '../sync';
import { makeBackup, restoreBackup } from '../export';
import { DEFAULT_SETTINGS } from '../settings';

const list = (...titles: [string, string?][]) =>
  addWants(
    NO_WANTS,
    titles.map(([title, author]) => ({ title, author })),
    1,
  ).list;

describe('matching a book to the want-to-read list', () => {
  it('ignores case, punctuation, accents, a leading article and a subtitle', () => {
    expect(titleKey('The Odyssey')).toBe('odyssey');
    expect(titleKey('  the  ODYSSEY. ')).toBe('odyssey');
    expect(titleKey('A Room of One’s Own')).toBe(titleKey('room of ones own'));
    expect(titleKey('Pride & Prejudice')).toBe(titleKey('Pride and Prejudice'));
    expect(titleKey('Les Misérables')).toBe('les miserables');
    expect(titleKey('Frankenstein; or, The Modern Prometheus')).toBe('frankenstein or the modern prometheus');
    expect(titleKey('Frankenstein: or, The Modern Prometheus')).toBe('frankenstein');
    expect(titleKey('Theory of Mind')).toBe('theory of mind');
    expect(titleKey('The Odyssey (Penguin Classics) [Annotated]')).toBe('odyssey');
    expect(titleKey('(Untitled)')).toBe('untitled');
  });

  it('finds the entry by title, and by author when both name one', () => {
    const l = list(['The Odyssey', 'Homer'], ['Middlemarch'], ['Emma', 'Jane Austen']);
    expect(matchWant(l, 'Odyssey', 'Homer; trans. Emily Wilson')?.title).toBe('The Odyssey');
    expect(matchWant(l, 'the odyssey')?.title).toBe('The Odyssey');
    expect(matchWant(l, 'Middlemarch', 'George Eliot')?.title).toBe('Middlemarch');
    expect(matchWant(l, 'Emma', 'Austen, Jane')?.title).toBe('Emma');
    expect(matchWant(l, 'Emma', 'Emma Donoghue')).toBeUndefined();
    expect(matchWant(l, 'Ulysses')).toBeUndefined();
    expect(matchWant(l, '...')).toBeUndefined();
  });
});

describe('pasting a list', () => {
  it('reads "Title by Author" and "Title - Author"', () => {
    expect(parseWantLine('Middlemarch by George Eliot')).toEqual({ title: 'Middlemarch', author: 'George Eliot' });
    expect(parseWantLine('Stand by Me by Stephen King')).toEqual({ title: 'Stand by Me', author: 'Stephen King' });
    expect(parseWantLine('Things Fall Apart - Chinua Achebe')).toEqual({ title: 'Things Fall Apart', author: 'Chinua Achebe' });
    expect(parseWantLine('Beloved — Toni Morrison')).toEqual({ title: 'Beloved', author: 'Toni Morrison' });
    expect(parseWantLine('  1. *Jane Eyre*, by Charlotte Brontë ')).toEqual({ title: 'Jane Eyre', author: 'Charlotte Brontë' });
    expect(parseWantLine('- “Mrs Dalloway”')).toEqual({ title: 'Mrs Dalloway' });
    expect(parseWantLine('Spider-Man')).toEqual({ title: 'Spider-Man' });
    expect(parseWantLine('   ')).toBeNull();
  });

  it('keeps a title whole when what follows "by" or a dash isn’t a name', () => {
    expect(parseWantLine('Death by Water')).toEqual({ title: 'Death by Water' });
    expect(parseWantLine('Stand by Me')).toEqual({ title: 'Stand by Me' });
    expect(parseWantLine('Stand By Me')).toEqual({ title: 'Stand By Me' });
    expect(parseWantLine('Murder by the Book')).toEqual({ title: 'Murder by the Book' });
    expect(parseWantLine('Jekyll - and Hyde')).toEqual({ title: 'Jekyll - and Hyde' });
    expect(parseWantLine('Murder by the Book by Jane Smith')).toEqual({ title: 'Murder by the Book', author: 'Jane Smith' });
    expect(parseWantLine('The Odyssey by Homer')).toEqual({ title: 'The Odyssey', author: 'Homer' });
    expect(parseWantLine('The Lord of the Rings by J. R. R. Tolkien')).toEqual({ title: 'The Lord of the Rings', author: 'J. R. R. Tolkien' });
    expect(parseWantLine('Faust by Johann Wolfgang von Goethe')).toEqual({ title: 'Faust', author: 'Johann Wolfgang von Goethe' });
  });

  it('tells a name from a common word', () => {
    for (const yes of ['George Eliot', 'Homer', 'Ursula K. Le Guin', 'Ngũgĩ wa Thiong’o', 'Gabriel García Márquez']) expect(looksLikeAuthor(yes)).toBe(true);
    for (const no of ['Me', 'Water', 'the Book', 'The Sea', 'and Hyde', 'Night', 'a Thousand Cuts', 'One Two Three Four Five Six'])
      expect(looksLikeAuthor(no)).toBe(false);
  });

  it('matches an entry split as title and author against the whole line too', () => {
    const l = list(['Death', 'Water'], ['Jekyll', 'and Hyde']);
    expect(matchWant(l, 'Death by Water', 'P. D. James')?.title).toBe('Death');
    expect(matchWant(l, 'Jekyll and Hyde')?.title).toBe('Jekyll');
  });

  it('reads many lines, skipping blanks and repeats', () => {
    const text = 'Middlemarch by George Eliot\n\n• The Waves - Virginia Woolf\r\nmiddlemarch\n[ ] Beowulf\n';
    expect(parseWantList(text)).toEqual([
      { title: 'Middlemarch', author: 'George Eliot' },
      { title: 'The Waves', author: 'Virginia Woolf' },
      { title: 'Beowulf' },
    ]);
  });
});

describe('editing the list', () => {
  it('adds, skips titles already there, edits, moves, removes and restores', () => {
    let { list: l, added } = addWants(NO_WANTS, [{ title: ' Emma ', author: 'Jane Austen', note: ' From Sam ', due: '2027-01-10' }, { title: 'Ulysses' }]);
    expect(added).toBe(2);
    expect(l.items[0]).toMatchObject({ title: 'Emma', author: 'Jane Austen', note: 'From Sam', due: '2027-01-10' });
    const again = addWants(l, [{ title: 'emma' }, { title: 'Beloved' }, { title: '' }]);
    expect(again.added).toBe(1);
    l = again.list;
    expect(l.items.map((x) => x.title)).toEqual(['Emma', 'Ulysses', 'Beloved']);
    const [emma, ulysses, beloved] = l.items;
    l = editWant(l, emma.id, { title: 'Emma', due: 'soon' });
    expect(l.items[0]).toEqual({ id: emma.id, addedAt: emma.addedAt, title: 'Emma' });
    expect(editWant(l, emma.id, { title: '  ' })).toBe(l);
    l = moveWant(l, beloved.id, -1);
    expect(l.items.map((x) => x.title)).toEqual(['Emma', 'Beloved', 'Ulysses']);
    expect(moveWant(l, emma.id, -1)).toBe(l);
    const gone = removeWant(l, ulysses.id);
    expect(gone.items).toHaveLength(2);
    expect(restoreWant(gone, ulysses, 2).items.map((x) => x.title)).toEqual(['Emma', 'Beloved', 'Ulysses']);
  });

  it('merges two copies without repeats', () => {
    const mine = list(['Emma'], ['Beloved']);
    const theirs: WantList = { updatedAt: 5, items: [...list(['emma'], ['Ulysses']).items, mine.items[1]] };
    expect(mergeWants(mine, theirs).items.map((x) => x.title)).toEqual(['Emma', 'Beloved', 'Ulysses']);
  });
});

/* ---- Storage, sync and backup ---- */

(globalThis as { window?: unknown }).window ??= { dispatchEvent: () => true };
(globalThis as { Event?: unknown }).Event ??= class {};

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

describe('the want-to-read list is kept, synced and backed up', () => {
  it('ticks off a book that has just been added', async () => {
    await clear();
    await saveWantToRead(list(['Emma'], ['The Odyssey', 'Homer']));
    const hit = await tickOffWant('Odyssey', 'Homer; trans. Emily Wilson');
    expect(hit).toMatchObject({ at: 1, item: { title: 'The Odyssey' } });
    expect((await getWantToRead()).items.map((x) => x.title)).toEqual(['Emma']);
    expect(await tickOffWant('Ulysses')).toBeUndefined();
  });

  it('syncs the list to another device, newest copy winning', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveWantToRead(list(['Emma'], ['Beloved']));
    await syncNow(sb);
    expect((rows.get('wantToRead')!.value as WantList).items.map((x) => x.title)).toEqual(['Emma', 'Beloved']);

    await clear(); // another device
    await syncNow(sb);
    expect((await getWantToRead()).items.map((x) => x.title)).toEqual(['Emma', 'Beloved']);

    const later = Date.now() + 10_000;
    rows.set('wantToRead', { key: 'wantToRead', value: { updatedAt: later, items: list(['Ulysses']).items }, updated_at: later });
    await syncNow(sb);
    expect((await getWantToRead()).items.map((x) => x.title)).toEqual(['Ulysses']);
  });

  it('carries the list in a backup and merges it on restore', async () => {
    await clear();
    await saveWantToRead(list(['Emma', 'Jane Austen'], ['Beloved']));
    const file = new File([await makeBackup(DEFAULT_SETTINGS)], 'backup.json');
    await clear();
    await saveWantToRead(list(['Ulysses'], ['emma']));
    await restoreBackup(file);
    expect((await getWantToRead()).items.map((x) => x.title)).toEqual(['Ulysses', 'emma', 'Beloved']);
  });
});
