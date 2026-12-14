import { describe, expect, it } from 'vitest';
import { packMarkdown, packPeople, packTimeline, revisionPack, type PackData } from '../revision';
import type { TimelineEvent } from '../timeline';

const base: PackData = {
  title: 'Emma',
  author: 'Jane Austen',
  chapters: ['Volume I, Chapter 1', 'Volume I, Chapter 2', 'Volume I, Chapter 3'],
  summaries: [],
  trackers: [],
  quotes: [],
  glossary: [],
  allusions: [],
  seminars: [],
  scores: {},
};
const q = (text: string, tags: string[] = [], extra = {}) => ({
  id: text,
  bookId: 'b',
  bookTitle: 'Emma',
  chapterTitle: 'Volume I, Chapter 1',
  text,
  createdAt: 1,
  page: '3',
  tags,
  ...extra,
});

describe('revision pack', () => {
  it('leaves out everything that does not exist', () => {
    expect(revisionPack(base)).toEqual([]);
    expect(packMarkdown(base)).toBe('# Emma, Jane Austen: revision pack\n');
  });
  it('gathers summaries and tracker notes chapter by chapter, labelled as AI', () => {
    const s = revisionPack({
      ...base,
      summaries: [undefined, 'Emma meddles.'],
      trackers: [undefined, { characters: [{ name: 'Harriet', note: 'A friend.' }], motifs: [] }],
    });
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ heading: 'Chapter by chapter', ai: true });
    const md = packMarkdown({ ...base, summaries: [undefined, 'Emma meddles.'] });
    expect(md).toContain('### Volume I, Chapter 2\n\nEmma meddles.');
    expect(md).toContain('_Written by AI from the text.');
    expect(md).not.toContain('Volume I, Chapter 1');
  });
  it('groups quotes under their themes with notes, and untagged ones at the end', () => {
    const md = packMarkdown({ ...base, quotes: [q('Badly done, Emma!', ['pride'], { note: 'The turning point.' }), q('A single man', [])] });
    expect(md).toContain('## Themes and quotations');
    expect(md).toContain('### Pride\n\n> Badly done, Emma!\n\nVolume I, Chapter 1, p. 3\n\nNote: The turning point.');
    expect(md).toContain('### Other quotations\n\n> A single man');
    expect(md).not.toMatch(/Themes and quotations\n\n_Written by AI/);
  });
  it('sorts the glossary A to Z without duplicates', () => {
    const s = revisionPack({
      ...base,
      glossary: [
        { term: 'whist', meaning: 'A card game.' },
        { term: 'Barouche', meaning: 'A carriage.' },
        { term: 'Whist', meaning: 'Again.' },
      ],
    });
    expect(s[0].blocks.map((b) => (b.kind === 'term' ? b.term : ''))).toEqual(['Barouche', 'whist']);
  });
  it('lists seminar questions and chapters with low quiz scores', () => {
    const md = packMarkdown({
      ...base,
      seminars: [{ chapter: 2, brief: { brief: '', questions: ['Is Emma kind?'], passages: [] } }],
      scores: { 0: { score: 1, total: 3, at: 1 }, 1: { score: 3, total: 3, at: 1 } },
    });
    expect(md).toContain('## Seminar questions');
    expect(md).toContain('- Is Emma kind?');
    expect(md).toContain('- Volume I, Chapter 1: 1 of 3');
    expect(md).not.toContain('Chapter 2: 3 of 3');
  });
});

describe('revision pack: timeline', () => {
  it('lists events chapter by chapter, marking the reader’s own when AI found the rest', () => {
    const s = revisionPack({
      ...base,
      timeline: [
        { chapter: 0, page: '3', text: 'Emma meets Harriet', mine: false },
        { chapter: 0, text: 'I think Emma is lonely', mine: true },
        { chapter: 2, text: 'Mr Elton proposes', mine: false },
      ],
    });
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ heading: 'Timeline of events', ai: true });
    const md = packMarkdown({ ...base, timeline: [{ chapter: 0, page: '3', text: 'Emma meets Harriet', mine: false }] });
    expect(md).toContain('## Timeline of events\n\n_Written by AI');
    expect(md).toContain('### Volume I, Chapter 1\n\n- p. 3: Emma meets Harriet');
    const mine = revisionPack({ ...base, timeline: [{ chapter: 1, text: 'My event', mine: true }] });
    expect(mine[0]).toMatchObject({
      ai: false,
      blocks: [
        { kind: 'h3', text: 'Volume I, Chapter 2' },
        { kind: 'li', text: 'My event' },
      ],
    });
  });
});

describe('revision pack: characters', () => {
  it('gives each character their AI profile with its quotations, and the reader’s notes', () => {
    const s = revisionPack({
      ...base,
      people: [
        {
          name: 'Emma',
          note: 'Means well.\nMeddles.',
          points: [{ kind: 'role', text: 'The heroine.', at: 3, quote: 'Emma Woodhouse, handsome, clever, and rich', chapter: 0, page: '1' }],
        },
        { name: 'Harriet', note: '  ' },
        { name: 'Mr Knightley', note: 'Tells her the truth.' },
      ],
    });
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ heading: 'Characters', ai: true });
    expect(s[0].blocks).toEqual([
      { kind: 'h3', text: 'Emma' },
      { kind: 'li', text: 'Role: The heroine. “Emma Woodhouse, handsome, clever, and rich” (Volume I, Chapter 1, p. 1)' },
      { kind: 'p', text: 'Your notes: Means well.' },
      { kind: 'p', text: 'Meddles.' },
      { kind: 'h3', text: 'Mr Knightley' },
      { kind: 'p', text: 'Your notes: Tells her the truth.' },
    ]);
    expect(revisionPack({ ...base, people: [{ name: 'Mr Knightley', note: 'Kind' }] })[0].ai).toBe(false);
    expect(packMarkdown({ ...base, people: [{ name: 'Mr Knightley', note: 'Kind' }] })).toContain('## Characters\n\n### Mr Knightley\n\nYour notes: Kind');
  });
});

describe('revision pack: no spoilers', () => {
  const ev = (id: string, at: number, source: 'mine' | 'ai'): TimelineEvent => ({ id, at, chapter: at < 100 ? 0 : 1, text: id, source });
  const events = [ev('early ai', 10, 'ai'), ev('mine later', 150, 'mine'), ev('late ai', 160, 'ai')];
  it('leaves out AI timeline events after the reader’s place, and says so', () => {
    const t = packTimeline(events, 50, false);
    expect(t.timeline.map((e) => e.text)).toEqual(['early ai', 'mine later']);
    expect(t.hidden).toBe(1);
    expect(packTimeline(events, 50, true).timeline).toHaveLength(3);
    expect(packTimeline(events, Infinity, false).hidden).toBe(0);
    const md = packMarkdown({ ...base, timeline: t.timeline, timelineHidden: t.hidden });
    expect(md).not.toContain('late ai');
    expect(md).toContain('1 later event found by AI is left out, so nothing is spoiled.');
    // Only hidden events: the note still says why the timeline is empty.
    const none = packTimeline([ev('late ai', 160, 'ai')], 50, false);
    expect(packMarkdown({ ...base, timeline: none.timeline, timelineHidden: none.hidden })).toContain('## Timeline of events');
  });
  it('leaves out an AI profile written from further on than the reader’s place, keeping the reader’s notes', () => {
    const ai = (upTo: number) => ({ writtenAt: 1, whole: false, upTo, dropped: 0, points: [{ kind: 'role' as const, text: 'Hero', at: 5, quote: 'x' }] });
    const people = {
      updatedAt: 1,
      people: {
        emma: { name: 'Emma', note: 'Clever', ai: ai(300), updatedAt: 1 },
        harriet: { name: 'Harriet', ai: ai(40), updatedAt: 1 },
      },
    };
    const p = packPeople(people, 50, false);
    expect(p.hidden).toBe(1);
    expect(p.people).toEqual([
      { name: 'Emma', note: 'Clever', points: undefined },
      { name: 'Harriet', note: undefined, points: ai(40).points },
    ]);
    expect(packPeople(people, 50, true).hidden).toBe(0);
    expect(packMarkdown({ ...base, people: p.people, peopleHidden: p.hidden })).toContain('1 AI profile was written from further on than your place');
  });
});
