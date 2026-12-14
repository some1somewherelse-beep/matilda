import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { clear } from 'idb-keyval';
import {
  addPara,
  attachQuote,
  detachQuote,
  feedbackFor,
  filterQuotes,
  isEmptyPlan,
  missingQuotes,
  moveItem,
  movePara,
  moveQuote,
  newPlan,
  overallStale,
  paraFeedback,
  planFileName,
  planMarkdown,
  planQuotes,
  planText,
  planTitle,
  quoted,
  removePara,
  setPoint,
  tidyPlan,
  type EssayPlan,
} from '../essay';
import { deleteEssay, listEssays, listTombstones, saveEssay } from '../storage';
import { syncNow } from '../sync';
import { makeBackup, restoreBackup } from '../export';
import { DEFAULT_SETTINGS } from '../settings';
import type { Quote } from '../types';

const q = (id: string, extra: Partial<Quote> = {}): Quote => ({
  id,
  bookId: 'b1',
  bookTitle: 'The Odyssey',
  author: 'Homer',
  chapterTitle: 'Book 1',
  text: `Quote ${id}`,
  createdAt: 1,
  ...extra,
});

const quotes = [
  q('a', { text: 'Tell me about a complicated man.', page: '105', lines: '1–2', tags: ['identity'] }),
  q('b', { text: 'He said, “Stranger, welcome”\nand gave him food.', chapterTitle: 'Book 6', tags: ['hospitality'] }),
  q('c', {
    bookId: 'b2',
    bookTitle: 'Emma',
    author: 'Jane Austen',
    chapterTitle: 'Chapter 1',
    text: 'Emma Woodhouse, handsome, clever, and rich',
    note: 'irony',
  }),
];

function sample(): EssayPlan {
  let p = newPlan('p1', undefined, 10);
  p = { ...p, question: 'How does Homer present hospitality?', argument: 'Hospitality is a test of character.' };
  const first = p.paras[0].id;
  p = setPoint(p, first, 'Guests reveal hosts');
  p = attachQuote(p, first, 'b');
  p = attachQuote(p, first, 'a');
  p = addPara(p, 'Odysseus as guest');
  p = attachQuote(p, p.paras[1].id, 'a');
  return p;
}

describe('essay plan model', () => {
  it('starts with one empty paragraph and counts as empty', () => {
    const p = newPlan('x', 'b1', 5);
    expect(p.paras).toHaveLength(1);
    expect(p.bookId).toBe('b1');
    expect(isEmptyPlan(p)).toBe(true);
    expect(isEmptyPlan(setPoint(p, p.paras[0].id, 'A point'))).toBe(false);
    expect(planTitle(p)).toBe('Untitled plan');
  });

  it('attaches each quote once and detaches it', () => {
    let p = sample();
    const id = p.paras[0].id;
    p = attachQuote(p, id, 'a');
    expect(p.paras[0].quoteIds).toEqual(['b', 'a']);
    p = detachQuote(p, id, 'b');
    expect(p.paras[0].quoteIds).toEqual(['a']);
  });

  it('moves paragraphs and quotes up and down, ignoring moves off either end', () => {
    let p = sample();
    const [one, two] = p.paras.map((x) => x.id);
    p = movePara(p, two, -1);
    expect(p.paras.map((x) => x.id)).toEqual([two, one]);
    expect(movePara(p, two, -1)).toEqual(p);
    p = moveQuote(p, one, 'a', -1);
    expect(p.paras[1].quoteIds).toEqual(['a', 'b']);
    expect(moveQuote(p, one, 'a', -1).paras[1].quoteIds).toEqual(['a', 'b']);
    expect(moveItem([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
    expect(moveItem([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    p = removePara(p, two);
    expect(p.paras.map((x) => x.id)).toEqual([one]);
  });

  it('lists the quotes used, in order and once, and notices missing ones', () => {
    const s = sample();
    const p = attachQuote(s, s.paras[0].id, 'gone');
    expect(planQuotes(p, quotes).map((x) => x.id)).toEqual(['b', 'a']);
    expect(missingQuotes(p, quotes)).toEqual(['gone']);
  });

  it('filters notebook quotes by book, tag and words', () => {
    expect(filterQuotes(quotes, { book: 'b2' }).map((x) => x.id)).toEqual(['c']);
    expect(filterQuotes(quotes, { tag: 'hospitality' }).map((x) => x.id)).toEqual(['b']);
    expect(filterQuotes(quotes, { find: 'IRONY' }).map((x) => x.id)).toEqual(['c']);
    expect(filterQuotes(quotes, { find: 'book 6' }).map((x) => x.id)).toEqual(['b']);
    expect(filterQuotes(quotes, {})).toHaveLength(3);
  });

  it('puts quotes in curly quotation marks with their reference, verse lines joined with a slash', () => {
    expect(quoted(quotes[0])).toBe('“Tell me about a complicated man.” (Homer, The Odyssey, Book 1, p. 105, lines 1–2)');
    expect(quoted(quotes[1], true)).toBe('“He said, ‘Stranger, welcome’ / and gave him food.” (Homer, *The Odyssey*, Book 6)');
  });

  it('exports Markdown and plain text', () => {
    const md = planMarkdown(sample(), quotes);
    expect(md).toContain('**Question:** How does Homer present hospitality?');
    expect(md).toContain('**Argument:** Hospitality is a test of character.');
    expect(md).toContain('## 1. Guests reveal hosts');
    expect(md).toContain('- “Tell me about a complicated man.” (Homer, *The Odyssey*, Book 1, p. 105, lines 1–2)');
    expect(md).toContain('## 2. Odysseus as guest');
    const txt = planText(sample(), quotes);
    expect(txt.startsWith('Essay plan\n\nQuestion: How does Homer present hospitality?')).toBe(true);
    expect(txt).toContain('1. Guests reveal hosts\n   - “He said,');
    expect(txt).not.toContain('*');
  });

  it('names files from the question', () => {
    expect(planFileName(sample(), 'md')).toBe('Essay plan - How does Homer present hospitality.md');
    expect(planFileName(newPlan('x'), 'txt')).toBe('Essay plan.txt');
  });

  it('tidies plans read back from storage', () => {
    expect(tidyPlan(null)).toBeNull();
    expect(tidyPlan({ id: 'z', paras: [{ point: 3 }, null] })).toMatchObject({ id: 'z', question: '', paras: [{ point: '3', quoteIds: [] }] });
  });
});

/** A tiny in-memory stand-in for the Supabase table. */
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

describe('essay plans in storage', () => {
  it('saves, lists newest first and deletes with a tombstone', async () => {
    await clear();
    await saveEssay({ ...sample(), updatedAt: 10 });
    await saveEssay({ ...newPlan('p2', undefined, 20), question: 'Second' });
    expect((await listEssays()).map((p) => p.id)).toEqual(['p2', 'p1']);
    await deleteEssay('p1');
    expect((await listEssays()).map((p) => p.id)).toEqual(['p2']);
    expect(Object.keys(await listTombstones())).toContain('essay:p1');
  });

  it('syncs plans and their deletion', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveEssay(sample());
    await syncNow(sb);
    expect(rows.has('essay:p1')).toBe(true);
    await clear(); // another device
    await syncNow(sb);
    expect((await listEssays())[0].question).toBe('How does Homer present hospitality?');
    await deleteEssay('p1');
    await syncNow(sb);
    expect(rows.get('essay:p1')!.value).toEqual({ deleted: true });
  });

  it('travels in backups', async () => {
    await clear();
    await saveEssay(sample());
    const file = new File([await makeBackup(DEFAULT_SETTINGS)], 'backup.json');
    await clear();
    await restoreBackup(file);
    expect((await listEssays()).map((p) => p.id)).toEqual(['p1']);
  });
});

describe('argument feedback', () => {
  const plan = (): EssayPlan => {
    let p = { ...newPlan('fb', undefined, 1), question: 'Q', argument: 'Arg' };
    p = setPoint(p, p.paras[0].id, 'Point A1');
    p = addPara(p, 'Point A2');
    return p;
  };
  const result = {
    overall: 'Fine.',
    paragraphs: [
      { n: 1, verdict: 'supports' as const, comment: 'About A1.' },
      { n: 2, verdict: 'off' as const, comment: 'About A2.' },
      { n: 7, verdict: 'off' as const, comment: 'No such paragraph.' },
    ],
  };

  it('moves with its paragraph when paragraphs are reordered', () => {
    const p = plan();
    const fb = feedbackFor(p, result);
    expect(Object.keys(fb.paras)).toHaveLength(2);
    const moved = movePara(p, p.paras[0].id, 1);
    expect(moved.paras.map((x) => paraFeedback(fb, x)?.comment)).toEqual(['About A2.', 'About A1.']);
    expect(moved.paras.every((x) => !paraFeedback(fb, x)?.stale)).toBe(true);
  });

  it('goes with a removed paragraph and is none for a new one', () => {
    const p = plan();
    const fb = feedbackFor(p, result);
    const fewer = addPara(removePara(p, p.paras[0].id), 'New');
    expect(fewer.paras.map((x) => paraFeedback(fb, x)?.comment ?? null)).toEqual(['About A2.', null]);
  });

  it('is marked as out of date once the paragraph or argument changes', () => {
    const p = plan();
    const fb = feedbackFor(p, result);
    const edited = setPoint(p, p.paras[1].id, 'Point A2, rewritten');
    expect(paraFeedback(fb, edited.paras[0])?.stale).toBe(false);
    expect(paraFeedback(fb, edited.paras[1])?.stale).toBe(true);
    expect(paraFeedback(fb, attachQuote(p, p.paras[0].id, 'q9').paras[0])?.stale).toBe(true);
    expect(overallStale(fb, p)).toBe(false);
    expect(overallStale(fb, { ...p, argument: 'Another' })).toBe(true);
  });
});
