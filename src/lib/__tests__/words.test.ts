import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { clear } from 'idb-keyval';
import {
  NO_WORDS,
  WORDS_CAP,
  addLookUp,
  blankWord,
  csvField,
  dayStart,
  defineWord,
  dueWords,
  findWords,
  groupWords,
  markWord,
  mergeWords,
  removeWord,
  restoreWord,
  reviewWord,
  shareableWords,
  wordsCsv,
  wordsText,
  type WordList,
} from '../words';
import { getWords, keepLookUp, saveBook, saveWords } from '../storage';
import { syncNow } from '../sync';
import { makeBackup, restoreBackup } from '../export';
import { DEFAULT_SETTINGS } from '../settings';

const T = new Date(2026, 11, 14, 10, 0).getTime();
const DAY = 86_400_000;

describe('keeping looked-up words', () => {
  it('keeps the bare word, newest first', () => {
    let l = addLookUp(
      NO_WORDS,
      { word: '“Wroth,', definition: 'Angry.', pos: 'adjective', sentence: 'He was wroth.', bookId: 'b1', bookTitle: 'Odyssey', at: 5 },
      T,
    );
    l = addLookUp(l, { word: 'ire', sentence: 'Full of ire.', bookId: 'b1' }, T + 1);
    expect(l.items.map((x) => x.word)).toEqual(['ire', 'wroth']);
    expect(l.items[1]).toMatchObject({ definition: 'Angry.', pos: 'adjective', sentences: ['He was wroth.'], bookId: 'b1', at: 5, box: 0, due: T });
    expect(addLookUp(l, { word: '“…”' }, T)).toBe(l);
  });

  it('merges the same word in the same book, keeping three sentences', () => {
    let l = NO_WORDS;
    for (let i = 0; i < 5; i++) l = addLookUp(l, { word: 'wroth', sentence: `Sentence ${i}.`, bookId: 'b1', at: i }, T + i);
    l = addLookUp(l, { word: 'Wroth', sentence: 'sentence  4.', bookId: 'b1' }, T + 9);
    expect(l.items).toHaveLength(1);
    expect(l.items[0].sentences).toEqual(['sentence 4.', 'Sentence 3.', 'Sentence 2.']);
    expect(l.items[0].at).toBe(4);
    // Another book is another entry.
    l = addLookUp(l, { word: 'wroth', sentence: 'Elsewhere.', bookId: 'b2' }, T + 10);
    expect(l.items.map((x) => x.bookId)).toEqual(['b2', 'b1']);
  });

  it('moves a word looked up again to the top, and back to the first box once learnt', () => {
    let l = addLookUp(NO_WORDS, { word: 'wroth', bookId: 'b1' }, T);
    l = addLookUp(l, { word: 'ire', bookId: 'b1' }, T + 1);
    const id = l.items[1].id;
    l = reviewWord(l, id, true, T + 2);
    l = reviewWord(l, id, true, T + 3);
    expect(l.items.find((x) => x.id === id)!.box).toBe(3);
    l = addLookUp(l, { word: 'wroth', bookId: 'b1' }, T + 4);
    expect(l.items[0]).toMatchObject({ id, box: 1, due: dayStart(T + 4, 1) });
  });

  it('keeps at most 2,000 words, dropping the oldest', () => {
    let l: WordList = NO_WORDS;
    for (let i = 0; i < WORDS_CAP + 5; i++)
      l = addLookUp(l, { word: `w${String.fromCharCode(97 + (i % 26))}${i.toString(36).replace(/\d/g, (d) => 'abcdefghij'[+d])}` }, T + i);
    expect(l.items).toHaveLength(WORDS_CAP);
    expect(l.items[0].seenAt).toBe(T + WORDS_CAP + 4);
    expect(l.items[WORDS_CAP - 1].seenAt).toBe(T + 5);
  });

  it('fills in a missing definition only', () => {
    let l = addLookUp(NO_WORDS, { word: 'wroth' }, T);
    l = defineWord(l, l.items[0].id, 'Very angry.', T + 1);
    expect(l.items[0].definition).toBe('Very angry.');
    expect(defineWord(l, l.items[0].id, 'Other.', T + 2)).toBe(l);
  });

  it('removes and restores', () => {
    let l = addLookUp(NO_WORDS, { word: 'wroth' }, T);
    l = addLookUp(l, { word: 'ire' }, T + 1);
    const gone = l.items[1];
    l = removeWord(l, gone.id, T + 2);
    expect(l.items.map((x) => x.word)).toEqual(['ire']);
    expect(l.removed![gone.id]).toBe(T + 2);
    l = restoreWord(l, gone, T + 3);
    expect(l.items.map((x) => x.word)).toEqual(['ire', 'wroth']);
    expect(l.removed![gone.id]).toBeUndefined();
  });
});

describe('the review schedule', () => {
  it('moves a known word up a box at a time, and an unknown one back to the first', () => {
    let l = addLookUp(NO_WORDS, { word: 'wroth' }, T);
    const id = l.items[0].id;
    expect(dueWords(l, T)).toHaveLength(1);
    const boxes: [number, number][] = [];
    let now = T;
    for (let i = 0; i < 7; i++) {
      l = reviewWord(l, id, true, now);
      const e = l.items[0];
      boxes.push([e.box, Math.round((e.due - dayStart(now)) / DAY)]);
      now = e.due;
    }
    // A new word known at once goes straight to the second box, so "Knew it" and "Not yet" differ from the start.
    expect(boxes).toEqual([
      [2, 3],
      [3, 7],
      [4, 14],
      [5, 30],
      [5, 30],
      [5, 30],
      [5, 30],
    ]);
    const fresh = addLookUp(NO_WORDS, { word: 'ire' }, T);
    expect(reviewWord(fresh, fresh.items[0].id, false, T).items[0]).toMatchObject({ box: 1, due: dayStart(T, 1) });
    l = reviewWord(l, id, false, now);
    expect(l.items[0]).toMatchObject({ box: 1, due: dayStart(now, 1) });
    expect(dueWords(l, now)).toHaveLength(0);
    expect(dueWords(l, dayStart(now, 1))).toHaveLength(1);
  });

  it('lists the longest overdue first', () => {
    let l = addLookUp(NO_WORDS, { word: 'a' }, T);
    l = addLookUp(l, { word: 'b' }, T + 1);
    l = addLookUp(l, { word: 'c' }, T + 2);
    l = reviewWord(l, l.items[2].id, true, T + 3); // 'a' due in three days
    expect(dueWords(l, T + 5).map((x) => x.word)).toEqual(['b', 'c']);
    expect(dueWords(l, T + 4 * DAY).map((x) => x.word)).toEqual(['b', 'c', 'a']);
  });
});

describe('merging two copies', () => {
  it('keeps look-ups from both devices and every sentence', () => {
    const base = addLookUp(NO_WORDS, { word: 'wroth', sentence: 'One.', bookId: 'b1' }, T);
    const mine = addLookUp(base, { word: 'ire', bookId: 'b1' }, T + 5);
    let theirs = addLookUp(base, { word: 'wroth', sentence: 'Two.', bookId: 'b1' }, T + 3);
    theirs = reviewWord(theirs, theirs.items[0].id, true, T + 4);
    const out = mergeWords(mine, theirs);
    expect(out.items.map((x) => x.word)).toEqual(['ire', 'wroth']);
    expect(out.items[1]).toMatchObject({ sentences: ['Two.', 'One.'], box: 2 });
  });

  it('makes one entry of a word looked up on both devices', () => {
    const a = addLookUp(NO_WORDS, { word: 'wroth', sentence: 'One.', bookId: 'b1', definition: 'Angry.' }, T);
    const b = addLookUp(NO_WORDS, { word: 'wroth', sentence: 'Two.', bookId: 'b1' }, T + 1);
    const out = mergeWords(a, b);
    expect(out.items).toHaveLength(1);
    expect(out.items[0]).toMatchObject({ id: a.items[0].id, definition: 'Angry.', sentences: ['Two.', 'One.'], addedAt: T });
    expect(mergeWords(b, a).items[0].id).toBe(a.items[0].id);
  });

  it('honours a removal made after the last change, not before', () => {
    const l = addLookUp(NO_WORDS, { word: 'wroth' }, T);
    const gone = removeWord(l, l.items[0].id, T + 1);
    expect(mergeWords(l, gone).items).toHaveLength(0);
    expect(mergeWords(gone, l).items).toHaveLength(0);
    const again = addLookUp(l, { word: 'wroth' }, T + 2);
    expect(mergeWords(gone, again).items).toHaveLength(1);
  });

  it('shares words from a book kept on this device without their sentences', () => {
    let l = addLookUp(
      NO_WORDS,
      { word: 'merger', definition: 'A joining.', sentence: 'The merger with Acme.', bookId: 'secret', bookTitle: 'Board memo', at: 3 },
      T,
    );
    l = addLookUp(l, { word: 'wroth', sentence: 'He was wroth.', bookId: 'b1' }, T + 1);
    const out = shareableWords(l, new Set(['secret']));
    expect(out.items[1]).toEqual({ ...l.items[1], sentences: [], at: undefined, bookTitle: undefined });
    expect(JSON.stringify(out)).not.toMatch(/Acme|Board memo/);
    expect(out.items[0]).toBe(l.items[0]);
    // Merged back here, this device keeps its sentences.
    expect(mergeWords(l, { ...out, updatedAt: T + 9 }).items[1].sentences).toEqual(['The merger with Acme.']);
  });
});

describe('showing and exporting', () => {
  it('blanks the word and its endings in the sentence', () => {
    expect(blankWord('Wroth was he, and wrothful; not wrath.', 'wroth')).toBe('_____ was he, and _____; not wrath.');
    expect(blankWord('The o’er-wrought man.', "o'er")).toBe('The _____-wrought man.');
    expect(markWord('He was Wroth.', 'wroth')).toEqual(['He was ', 'Wroth', '.']);
  });

  it('escapes CSV fields', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a, b')).toBe('"a, b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
  });

  it('writes CSV for Anki and plain text', () => {
    const l = addLookUp(
      NO_WORDS,
      { word: 'wroth', definition: 'Angry, very "cross".', pos: 'adjective', sentence: 'He was wroth, truly.', bookTitle: 'The Odyssey' },
      T,
    );
    expect(wordsCsv(l.items)).toBe(
      '#separator:comma\r\n#html:false\r\n#columns:Word,Definition,Sentence,Book\r\nwroth,"Angry, very ""cross"".","He was wroth, truly.",The Odyssey\r\n',
    );
    expect(wordsText(l.items)).toBe('wroth (adjective): Angry, very "cross".\n  “He was wroth, truly.”\n  The Odyssey\n');
    // The word keeps the book's curly apostrophe when shown and exported.
    const dont = addLookUp(NO_WORDS, { word: 'don’t', sentence: 'I don’t know.' }, T);
    expect(dont.items[0].word).toBe("don't");
    expect(wordsCsv(dont.items).split('\r\n')[3]).toBe('don’t,,I don’t know.,');
    expect(wordsText(dont.items)).toMatch(/^don’t\n/);
  });

  it('searches and groups', () => {
    let l = addLookUp(NO_WORDS, { word: 'wroth', sentence: 'He was wroth.', bookId: 'b1', bookTitle: 'Odyssey' }, T);
    l = addLookUp(l, { word: 'synergy', definition: 'Working together.', bookId: 'b2', bookTitle: 'Memo' }, T + DAY);
    l = addLookUp(l, { word: 'ire', bookId: 'b1', bookTitle: 'Odyssey' }, T + DAY + 1);
    expect(findWords(l.items, 'TOGETHER').map((x) => x.word)).toEqual(['synergy']);
    expect(findWords(l.items, 'odyssey').map((x) => x.word)).toEqual(['ire', 'wroth']);
    const title = (e: { bookTitle?: string }) => e.bookTitle ?? '';
    const byBook = groupWords(l.items, 'book', title, () => '', 'b2');
    expect(byBook.map((g) => [g.label, g.items.length])).toEqual([
      ['Memo', 1],
      ['Odyssey', 2],
    ]);
    const byDate = groupWords(l.items, 'date', title, (t) => (t >= dayStart(T + DAY) ? 'Today' : 'Yesterday'));
    expect(byDate.map((g) => [g.label, g.items.map((x) => x.word)])).toEqual([
      ['Today', ['ire', 'synergy']],
      ['Yesterday', ['wroth']],
    ]);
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

const book = (id: string, confidential?: boolean) => ({
  id,
  title: id,
  addedAt: 1,
  ...(confidential ? { confidential } : {}),
  chapters: [{ title: 'One', paras: [{ text: 'Some words.' }] }],
});

describe('my words are kept, synced and backed up', () => {
  it('keeps look-ups made one after another', async () => {
    await clear();
    await Promise.all([keepLookUp({ word: 'wroth', bookId: 'b1' }), keepLookUp({ word: 'ire', bookId: 'b1' })]);
    expect((await getWords()).items.map((x) => x.word).sort()).toEqual(['ire', 'wroth']);
  });

  it('syncs, keeping words added on both devices, and keeps private sentences at home', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook(book('b1') as never);
    await saveBook(book('memo', true) as never);
    await keepLookUp({ word: 'wroth', sentence: 'He was wroth.', bookId: 'b1' });
    await keepLookUp({ word: 'synergy', definition: 'Working together.', sentence: 'Synergy with Acme.', bookId: 'memo', bookTitle: 'Board memo' });
    await syncNow(sb);
    const up = rows.get('words')!.value as WordList;
    expect(up.items.map((x) => x.word)).toEqual(['synergy', 'wroth']);
    expect(JSON.stringify(up)).not.toMatch(/Acme|Board memo/);
    expect(up.items[0].definition).toBe('Working together.');

    // Another device adds a word and syncs first.
    const later = Date.now() + 10_000;
    const theirs = addLookUp(up, { word: 'ire', sentence: 'Full of ire.', bookId: 'b1' }, later);
    rows.set('words', { key: 'words', value: theirs, updated_at: later });
    await keepLookUp({ word: 'brine', bookId: 'b1' });
    await syncNow(sb);
    const here = await getWords();
    expect(here.items.map((x) => x.word).sort()).toEqual(['brine', 'ire', 'synergy', 'wroth']);
    expect(here.items.find((x) => x.word === 'synergy')!.sentences).toEqual(['Synergy with Acme.']);
    // And it goes back up on the next sync.
    await syncNow(sb);
    const again = rows.get('words')!.value as WordList;
    expect(again.items.map((x) => x.word).sort()).toEqual(['brine', 'ire', 'synergy', 'wroth']);
    expect(JSON.stringify(again)).not.toMatch(/Acme/);
  });

  it('carries the list in a backup and merges it on restore', async () => {
    await clear();
    await keepLookUp({ word: 'wroth', sentence: 'One.' });
    const file = new File([await makeBackup(DEFAULT_SETTINGS)], 'backup.json');
    await clear();
    await saveWords(addLookUp(NO_WORDS, { word: 'ire' }, T));
    await restoreBackup(file);
    expect((await getWords()).items.map((x) => x.word)).toEqual(['wroth', 'ire']);
  });
});
