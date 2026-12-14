import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { clear } from 'idb-keyval';
import { makeBackup, restoreBackup } from '../export';
import { getAi, getBookmarks, getQuizScores, getSummary, rawGet, rawSet, saveAi, saveBook, saveQuizScore, saveSummary, setBookmarks } from '../storage';
import { DEFAULT_SETTINGS } from '../settings';
import type { StoredBook } from '../types';

(globalThis as { window?: unknown }).window ??= { dispatchEvent: () => true };
(globalThis as { CustomEvent?: unknown }).CustomEvent ??= class {};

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
const secrets = { ...DEFAULT_SETTINGS, geminiKey: 'AIzaSECRETgemini', apiKey: 'sk-ant-SECRET', syncUrl: 'https://x.supabase.co', syncKey: 'sb-SECRET' };

describe('backup', () => {
  it('leaves every key out of the file', async () => {
    await clear();
    const text = await (await makeBackup(secrets)).text();
    expect(text).not.toMatch(/SECRET|supabase\.co/);
    expect(JSON.parse(text).settings.theme).toBe('library');
  });

  it('carries bookmarks, summaries, AI notes, quiz scores, journal entries, timelines and character notes', async () => {
    await clear();
    await saveBook(book);
    await setBookmarks('b1', [{ index: 1, label: 'Here', createdAt: 1 }]);
    await saveSummary('b1', 0, 'Five sentences.');
    await saveAi('tracker', 'b1', 0, { people: ['Telemachus'] });
    await saveQuizScore('b1', 0, 3, 3);
    await rawSet('journal:b1', [{ id: 'j1', text: 'A thought' }]);
    const tl = { updatedAt: 5, built: [0], events: [{ id: 'e1', at: 1, chapter: 0, text: 'Odysseus is missed', source: 'mine' }] };
    await rawSet('timeline:b1', tl);
    const ppl = { updatedAt: 6, people: { athena: { name: 'Athena', note: 'In disguise', updatedAt: 6 } } };
    await rawSet('people:b1', ppl);
    const pr = { updatedAt: 7, attempts: [{ id: 'p1', question: 'Q', limit: 30, used: 60, text: 'A', startedAt: 7, updatedAt: 7 }], gone: {} };
    await rawSet('practice:b1', pr);
    const file = new File([await makeBackup(secrets)], 'backup.json');
    await clear();
    await restoreBackup(file);
    expect((await getBookmarks('b1')).map((b) => b.label)).toEqual(['Here']);
    expect(await getSummary('b1', 0)).toBe('Five sentences.');
    expect(await getAi('tracker', 'b1', 0)).toEqual({ people: ['Telemachus'] });
    expect((await getQuizScores('b1'))[0].score).toBe(3);
    expect(await rawGet('journal:b1')).toEqual([{ id: 'j1', text: 'A thought' }]);
    expect(await rawGet('timeline:b1')).toEqual(tl);
    expect(await rawGet('people:b1')).toEqual(ppl);
    expect(await rawGet('practice:b1')).toEqual(pr);
  });

  it('merges practice answers attempt by attempt, keeping this device’s too', async () => {
    const { getPractice } = await import('../storage');
    await clear();
    await saveBook(book);
    const a = (id: string, at: number, text = 'A') => ({ id, question: 'Q', limit: 30, used: 60, text, startedAt: at, updatedAt: at });
    await rawSet('practice:b1', { updatedAt: 9, attempts: [a('p1', 5, 'old'), a('p2', 6)], gone: {} });
    const file = new File([await makeBackup(secrets)], 'backup.json');
    await rawSet('practice:b1', { updatedAt: 20, attempts: [a('p1', 10, 'new'), a('p3', 20)], gone: { p2: 15 } });
    await restoreBackup(file);
    const p = await getPractice('b1');
    expect(p.attempts.map((x) => x.id).sort()).toEqual(['p1', 'p3']);
    expect(p.attempts.find((x) => x.id === 'p1')!.text).toBe('new');
  });

  it('merges timelines and character notes event by event, so what was added on this device is kept', async () => {
    const ev = (id: string, text: string, t: number) => ({ id, at: t, chapter: 0, text, source: 'mine', updatedAt: t });
    const person = (name: string, note: string, t: number) => ({ name, note, updatedAt: t });
    // Device A: one event, one note; a backup.
    await clear();
    await saveBook(book);
    await rawSet('timeline:b1', { updatedAt: 1, built: [], events: [ev('a1', 'Event made on A', 1)] });
    await rawSet('people:b1', { updatedAt: 1, people: { athena: person('Athena', 'On A', 1) } });
    const first = new File([await makeBackup(secrets)], 'a1.json');
    // A adds more and makes a second backup.
    await rawSet('timeline:b1', { updatedAt: 5, built: [], events: [ev('a1', 'Event made on A', 1), ev('a2', 'Second event on A', 5)] });
    await rawSet('people:b1', { updatedAt: 5, people: { athena: person('Athena', 'On A', 1), mentor: person('Mentor', 'Second on A', 5) } });
    const second = new File([await makeBackup(secrets)], 'a2.json');
    // Device B: restores the first, adds its own, then restores the second.
    await clear();
    await restoreBackup(first);
    const tl = (await rawGet<{ events: { id: string }[]; updatedAt: number }>('timeline:b1'))!;
    await rawSet('timeline:b1', { ...tl, updatedAt: 3, events: [...tl.events, ev('b1', 'Event made on B', 3)] });
    await rawSet('people:b1', { updatedAt: 3, people: { athena: person('Athena', 'On A', 1), nestor: person('Nestor', 'On B', 3) } });
    await restoreBackup(second);
    const after = (await rawGet<{ events: { text: string }[] }>('timeline:b1'))!;
    expect(after.events.map((e) => e.text)).toEqual(['Event made on A', 'Event made on B', 'Second event on A']);
    const ppl = (await rawGet<{ people: Record<string, { note: string }> }>('people:b1'))!;
    expect(Object.keys(ppl.people).sort()).toEqual(['athena', 'mentor', 'nestor']);
    // Restoring the older backup again changes nothing.
    await restoreBackup(first);
    expect((await rawGet<{ events: unknown[] }>('timeline:b1'))!.events).toHaveLength(3);
  });

  it('never replaces this device’s keys, even from an old backup that has them', async () => {
    await clear();
    const old = {
      app: 'matilda',
      version: 1,
      exportedAt: 1,
      books: [],
      progress: {},
      quotes: [],
      settings: { theme: 'navy', geminiKey: 'AIzaOLD', syncUrl: 'https://old', syncKey: 'k', apiKey: 'a' },
    };
    const r = await restoreBackup(new File([JSON.stringify(old)], 'old.json'));
    expect(r.settings).toEqual({ theme: 'navy' });
  });

  it('keeps the newer of two summaries and merges quiz scores', async () => {
    await clear();
    await saveBook(book);
    await saveSummary('b1', 0, 'older');
    await saveQuizScore('b1', 0, 1, 3);
    const file = new File([await makeBackup(secrets)], 'backup.json');
    await new Promise((r) => setTimeout(r, 5));
    await saveSummary('b1', 0, 'newer');
    await saveQuizScore('b1', 1, 2, 3);
    await restoreBackup(file);
    expect(await getSummary('b1', 0)).toBe('newer');
    expect(Object.keys(await getQuizScores('b1'))).toEqual(['0', '1']);
  });
});
