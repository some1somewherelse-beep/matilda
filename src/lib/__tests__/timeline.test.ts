import { describe, expect, it } from 'vitest';
import { tokenize } from '../rsvp';
import {
  NO_TIMELINE,
  addEvent,
  byChapter,
  chapterParts,
  chaptersToBuild,
  editEvent,
  eventsWanted,
  mergeTimeline,
  parseTimelineReply,
  placeEvents,
  removeEvent,
  setChapterEvents,
  tidyTimeline,
  timelineMarkdown,
  timelineText,
  visibleItems,
  type TimelineEvent,
} from '../timeline';
import { buildTimeline } from '../timelineAi';
import { keepOnDevice } from '../onDevice';
import type { Chapter } from '../types';

const chapters: Chapter[] = [
  { title: 'Contents', paras: [{ text: 'Book One. Book Two.' }] },
  {
    title: 'Book One',
    paras: [
      { text: 'Tell me about a complicated man, Muse, who wandered far and wide.', page: '105' },
      { text: 'Athena flies down to Ithaca and finds the suitors playing games outside the palace.', page: '106' },
    ],
  },
  {
    title: 'Book Two',
    paras: [{ text: 'Telemachus calls the assembly and asks the suitors to leave his house at once.', page: '115' }],
  },
];
const tk = tokenize(chapters);
const ev = (over: Partial<TimelineEvent>): TimelineEvent => ({ id: 'x', at: 0, chapter: 1, text: 'An event', source: 'mine', ...over });

describe('timeline: AI reply parser', () => {
  it('reads events with their phrases and drops blanks', () => {
    expect(
      parseTimelineReply({
        events: [
          { event: '  Athena   visits Ithaca ', phrase: '“Athena flies down to Ithaca”' },
          { event: '', phrase: 'no event' },
          { event: 'No phrase', phrase: '' },
          null,
          'junk',
        ],
      }),
    ).toEqual([{ event: 'Athena visits Ithaca', phrase: 'Athena flies down to Ithaca' }]);
  });
  it('accepts a bare list and text/quote names, and nonsense gives nothing', () => {
    expect(parseTimelineReply([{ text: 'A', quote: 'b c d' }])).toEqual([{ event: 'A', phrase: 'b c d' }]);
    expect(parseTimelineReply('nonsense')).toEqual([]);
    expect(parseTimelineReply({ events: 'x' })).toEqual([]);
    expect(parseTimelineReply(null)).toEqual([]);
  });
  it('keeps an event to one line', () => {
    expect(parseTimelineReply([{ event: 'Line one\nline two', phrase: 'a b c' }])[0].event).toBe('Line one line two');
  });
});

describe('timeline: locating events', () => {
  it('keeps events whose phrase is in the chapter, word for word, and counts the rest', () => {
    let n = 0;
    const r = placeEvents(
      tk,
      1,
      [
        { event: 'Athena visits', phrase: 'athena flies down to ITHACA,' },
        { event: 'Made up', phrase: 'Athena flies up to Olympus' },
        { event: 'Too short', phrase: 'Athena flies' },
        { event: 'Later chapter', phrase: 'Telemachus calls the assembly' },
        { event: 'Proem', phrase: 'Tell me about a complicated man' },
      ],
      undefined,
      undefined,
      () => `id${++n}`,
    );
    expect(r.dropped).toBe(3);
    expect(r.events.map((e) => e.text)).toEqual(['Proem', 'Athena visits']);
    const athena = r.events[1];
    expect(tk.tokens[athena.at].text).toBe('Athena');
    expect(athena).toMatchObject({ chapter: 1, page: '106', source: 'ai', quote: 'Athena flies down to Ithaca' });
  });
  it('keeps only the first of two events at the same place', () => {
    const r = placeEvents(tk, 2, [
      { event: 'One', phrase: 'Telemachus calls the assembly' },
      { event: 'Two', phrase: 'Telemachus calls the assembly and asks' },
    ]);
    expect(r.events.map((e) => e.text)).toEqual(['One']);
    expect(r.dropped).toBe(0);
  });
});

describe('timeline: merging and ordering', () => {
  const tl = tidyTimeline({
    updatedAt: 1,
    built: [1, 1, 2],
    events: [
      ev({ id: 'late', at: tk.chapterStart[2] + 2, chapter: 2, text: 'Assembly', source: 'ai' }),
      ev({ id: 'mine', at: tk.chapterStart[1] + 3, text: 'My note' }),
      ev({ id: 'ai1', at: tk.chapterStart[1] + 3, text: 'AI at the same place', source: 'ai' }),
      { id: 'bad' },
    ],
  });
  it('tidies a stored timeline', () => {
    expect(tl.built).toEqual([1, 2]);
    expect(tl.events.map((e) => e.id)).toEqual(['mine', 'ai1', 'late']);
    expect(tidyTimeline(undefined)).toEqual(NO_TIMELINE);
  });
  it('merges events, bookmarks and journal entries in book order', () => {
    const items = mergeTimeline(tl, tk, {
      journal: { 1: 'I liked Athena', 9: 'no such chapter', 2: '  ' },
      bookmarks: [{ index: tk.chapterStart[1], label: 'Start of Book One' }],
    });
    expect(items.map((i) => i.kind)).toEqual(['bookmark', 'mine', 'ai', 'journal', 'ai']);
    const journal = items[3];
    expect(journal.at).toBe(tk.chapterStart[2] - 1);
    expect(journal.chapter).toBe(1);
    expect(items[0]).toMatchObject({ chapter: 1, page: '105' });
    expect(byChapter(items).map((g) => [g.chapter, g.items.length])).toEqual([
      [1, 4],
      [2, 1],
    ]);
  });
  it('hides AI events after the reader’s place unless the whole book is asked for', () => {
    const items = mergeTimeline(tl, tk, { bookmarks: [{ index: tk.tokens.length - 1, label: 'End' }] });
    const place = tk.chapterStart[2];
    const v = visibleItems(items, place, false);
    expect(v.hidden).toBe(1);
    expect(v.shown.map((i) => i.text)).toEqual(['My note', 'AI at the same place', 'End']);
    expect(visibleItems(items, place, true)).toEqual({ shown: items, hidden: 0 });
  });
});

describe('timeline: editing', () => {
  it('adds, edits and removes, keeping book order', () => {
    let tl = addEvent(NO_TIMELINE, ev({ id: 'b', at: 20, text: '  second\n event ' }), 5);
    tl = addEvent(tl, ev({ id: 'a', at: 10, text: 'first' }), 6);
    expect(tl.events.map((e) => [e.id, e.text])).toEqual([
      ['a', 'first'],
      ['b', 'second event'],
    ]);
    expect(tl.updatedAt).toBe(6);
    tl = editEvent(tl, 'a', 'First, changed', 7);
    expect(tl.events[0].text).toBe('First, changed');
    expect(editEvent(tl, 'a', '   ', 8).events.map((e) => e.id)).toEqual(['b']);
    expect(removeEvent(tl, 'b', 9).events.map((e) => e.id)).toEqual(['a']);
  });
  it('replaces a chapter’s AI events but keeps the reader’s own and edited ones', () => {
    let tl = setChapterEvents(NO_TIMELINE, 1, [ev({ id: 'ai1', at: 3, source: 'ai' }), ev({ id: 'ai2', at: 6, source: 'ai' })], 1);
    tl = addEvent(tl, ev({ id: 'mine', at: 4 }), 2);
    tl = editEvent(tl, 'ai2', 'Better wording', 3);
    expect(tl.events.find((e) => e.id === 'ai2')!.edited).toBe(true);
    tl = setChapterEvents(tl, 1, [ev({ id: 'new', at: 5, source: 'ai' }), ev({ id: 'dup', at: 6, source: 'ai' })], 4);
    expect(tl.events.map((e) => e.id)).toEqual(['mine', 'new', 'ai2']);
    expect(tl.built).toEqual([1]);
  });
});

describe('timeline: chapters and parts for the AI', () => {
  it('builds real chapters up to the place, skipping short and built ones', () => {
    const long: Chapter[] = [chapters[0], ...[1, 2, 3].map((i) => ({ title: `Book ${i}`, paras: [{ text: 'word '.repeat(200) }] }))];
    const t = tokenize(long);
    expect(chaptersToBuild(long, t, 2, [])).toEqual([1, 2]);
    expect(chaptersToBuild(long, t, 9, [2])).toEqual([1, 3]);
  });
  it('splits a long chapter between paragraphs and sentences, keeping the book’s words', () => {
    const ch: Chapter = {
      title: 'Long',
      paras: [
        { text: 'One two three four. Five six seven eight.' },
        { text: 'Nine ten.' },
        { text: 'Eleven twelve thirteen fourteen fifteen sixteen seventeen.' },
      ],
    };
    const parts = chapterParts(ch, 6);
    expect(parts).toEqual(['One two three four.', 'Five six seven eight.\n\nNine ten.', 'Eleven twelve thirteen fourteen fifteen sixteen', 'seventeen.']);
    expect(chapterParts(ch, 1000)).toEqual([ch.paras.map((p) => p.text).join('\n\n')]);
  });
  it('asks for about one event per 500 words, two to eight a chapter', () => {
    expect(eventsWanted(300)).toBe(2);
    expect(eventsWanted(2500)).toBe(5);
    expect(eventsWanted(20000)).toBe(8);
    expect(eventsWanted(20000, 5000)).toBe(2);
  });
});

describe('timeline: building with AI', () => {
  it('goes chapter by chapter, drops events it can’t find and reports each chapter', async () => {
    const asked: string[] = [];
    const got: [number, string[], number][] = [];
    const r = await buildTimeline({
      keys: { provider: 'gemini', apiKey: 'k', model: 'm' },
      book: { title: 'The Odyssey', chapters },
      tk,
      chapters: [1, 2],
      ask: async (_k, _b, title, text) => {
        asked.push(title);
        return text.includes('Athena')
          ? {
              events: [
                { event: 'Athena visits', phrase: 'Athena flies down to Ithaca' },
                { event: 'Invented', phrase: 'Zeus throws a thunderbolt at' },
              ],
            }
          : { events: [{ event: 'Assembly', phrase: 'calls the assembly and asks' }] };
      },
      onChapter: (c, events, dropped) => void got.push([c, events.map((e) => e.text), dropped]),
    });
    expect(asked).toEqual(['Book One', 'Book Two']);
    expect(got).toEqual([
      [1, ['Athena visits'], 1],
      [2, ['Assembly'], 0],
    ]);
    expect(r).toEqual({ chapters: 2, found: 2, dropped: 1 });
  });
  it('sends a long chapter to the on-device model in parts it can hold, and finds events in any part', async () => {
    const para = (n: number) => ({ text: `Paragraph ${n} begins here. ${'Odysseus waits by the sea and weeps for home. '.repeat(60)}` });
    const long: Chapter[] = [{ title: 'Book Five', paras: Array.from({ length: 12 }, (_, i) => para(i + 1)) }];
    const t = tokenize(long);
    const asked: string[] = [];
    const r = await buildTimeline({
      keys: { provider: 'local', apiKey: 'on-device', model: 'm' },
      book: { title: 'The Odyssey', chapters: long },
      tk: t,
      chapters: [0],
      ask: async (_k, _b, title, text) => {
        asked.push(title);
        expect(text.split(/\s+/).length).toBeLessThanOrEqual(1800);
        const n = text.match(/Paragraph (\d+) begins/)![1];
        return { events: [{ event: `Part starting ${n}`, phrase: `Paragraph ${n} begins here` }] };
      },
      onChapter: () => {},
    });
    expect(asked.length).toBeGreaterThan(1);
    expect(asked[0]).toBe(`Book Five (part 1 of ${asked.length})`);
    expect(r).toEqual({ chapters: 1, found: asked.length, dropped: 0 });
  });
  it('refuses a cloud AI for a book kept on this device, but lets the on-device model read it', async () => {
    const run = (provider: 'gemini' | 'local', confidential?: boolean) =>
      buildTimeline({
        keys: { provider, apiKey: 'k', model: 'm' },
        book: { title: 'Memo', chapters, confidential },
        tk,
        chapters: [2],
        ask: async () => ({ events: [] }),
        onChapter: () => {},
      });
    await expect(run('gemini', true)).rejects.toThrow(/kept on this device only/);
    await expect(run('local', true)).resolves.toMatchObject({ chapters: 1 });
    keepOnDevice(true);
    await expect(run('gemini')).rejects.toThrow(/Gemini/);
    keepOnDevice(false);
    await expect(run('gemini')).resolves.toMatchObject({ chapters: 1 });
  });
});

describe('timeline: export', () => {
  const items = mergeTimeline(
    tidyTimeline({
      events: [
        ev({ id: 'a', at: 2, page: '105', text: 'The proem', source: 'ai' }),
        ev({ id: 'b', at: tk.chapterStart[2], chapter: 2, page: '115', text: 'My own' }),
      ],
    }),
    tk,
    { journal: { 1: 'Loved it' } },
  );
  it('writes Markdown chapter by chapter, labelling AI and the reader’s own', () => {
    const md = timelineMarkdown({ title: 'The Odyssey', author: 'Homer', chapters }, items);
    expect(md).toContain('# The Odyssey, Homer: timeline of events');
    expect(md).toContain('found by AI');
    expect(md).toContain('## Book One\n\n- p. 105: The proem\n- Loved it (your journal)');
    expect(md).toContain('## Book Two\n\n- p. 115: My own (yours)');
  });
  it('writes plain text without AI notes when there are no AI events', () => {
    const txt = timelineText(
      { title: 'The Odyssey', chapters },
      items.filter((i) => i.kind !== 'ai'),
    );
    expect(txt).not.toContain('AI');
    expect(txt).toContain('Book Two\n\n• p. 115: My own');
  });
});
