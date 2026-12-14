import { describe, expect, it } from 'vitest';
import { tokenize } from '../rsvp';
import {
  mergePeople,
  samePeople,
  NO_PEOPLE,
  bookNames,
  countBelow,
  mentionsOfPerson,
  nameWords,
  parseProfileReply,
  personAt,
  passagesFor,
  perChapter,
  personKey,
  placePoints,
  quoteMentions,
  setPersonAi,
  setPersonNote,
  speakerId,
  speechStats,
  stripSummary,
  together,
  tidyPeople,
} from '../people';
import { writeProfile } from '../peopleAi';
import { detectSpeakers } from '../drama';
import { finalize, textBook } from '../importers';
import type { Chapter } from '../types';

const chapters: Chapter[] = [
  {
    title: 'Chapter 1',
    paras: [
      { text: 'Mrs. Bennet talked to Mr. Bennet about the new neighbour. Mr. Bennet said nothing at all.' },
      { text: 'Elizabeth laughed at her mother, and Jane smiled at Elizabeth.' },
      { text: 'It rained all day in the town, and the road was full of mud.' },
    ],
  },
  {
    title: 'Chapter 2',
    paras: [
      { text: 'At the ball Elizabeth met Mr. Darcy, who would not dance. Mr. Darcy looked proud.' },
      { text: 'Jane danced twice with Mr. Bingley, and Mrs. Bennet was delighted with Mr. Bingley and with Jane.' },
      { text: 'Mrs. Bennet said Mr. Darcy was the proudest man in the room, and Elizabeth agreed with her.' },
    ],
  },
  {
    title: 'Chapter 3',
    paras: [
      { text: 'Elizabeth walked to the house through the fields, and her skirts were six inches deep in mud.' },
      { text: 'Mr. Darcy admired her fine eyes. Elizabeth did not notice him at all that evening.' },
    ],
  },
];
const tk = tokenize(chapters);

describe('names in the book', () => {
  it('finds the people, splitting a surname by the titles it follows', () => {
    const names = bookNames(tk).map((n) => n.name);
    expect(names).toContain('Elizabeth');
    expect(names).toContain('Mr Darcy');
    expect(names).toContain('Mrs Bennet');
    expect(names).toContain('Mr Bennet');
    expect(names).toContain('Jane');
    expect(names).not.toContain('Mr');
    expect(names).not.toContain('Darcy');
    expect(names[0]).toBe('Elizabeth');
  });

  it('lists only people mentioned before the reader’s place', () => {
    const names = bookNames(tk, tk.chapterStart[1]).map((n) => n.name);
    expect(names).toContain('Elizabeth');
    expect(names).not.toContain('Mr Darcy');
    expect(bookNames(tk, tk.chapterStart[1]).find((n) => n.name === 'Elizabeth')!.count).toBe(2);
  });

  it('never takes a possessive for a title, or a line-start capital for a name', () => {
    const t = tokenize([
      {
        title: 'Scene',
        paras: [
          { text: 'Duncan, the King’s Army general. The King’s Army marched. Duncan rode with the King’s Army.' },
          { text: 'Upon the heath\nUpon the hill\nUpon the moor she waits for Duncan.', verse: true },
        ],
      },
    ]);
    const names = bookNames(t).map((n) => n.name);
    expect(names).not.toContain('King Army');
    expect(names).not.toContain('Upon');
  });

  it('counts mentions: a title and a name together, a first name on its own', () => {
    expect(nameWords('Lady Macbeth')).toEqual({ words: ['Lady', 'Macbeth'], titled: true });
    expect(mentionsOfPerson(tk, 'Mr Darcy')).toHaveLength(4);
    expect(mentionsOfPerson(tk, 'Mr Bennet')).toHaveLength(2);
    expect(mentionsOfPerson(tk, 'Mrs Bennet')).toHaveLength(3);
    // "Elizabeth Bennet" counts every Elizabeth.
    expect(mentionsOfPerson(tk, 'Elizabeth Bennet')).toEqual(mentionsOfPerson(tk, 'Elizabeth'));
    expect(mentionsOfPerson(tk, 'Elizabeth')).toHaveLength(6);
  });

  it('counts per chapter, up to a limit, and says so in words', () => {
    const m = mentionsOfPerson(tk, 'Elizabeth');
    expect(perChapter(tk, m)).toEqual([2, 2, 2]);
    expect(perChapter(tk, m, tk.chapterStart[1] + 5)).toEqual([2, 1, 0]);
    expect(stripSummary([2, 5, 0], ['One', 'Two', 'Three'])).toBe('7 mentions in 2 of 3 chapters. Most in Two (5 mentions).');
    expect(stripSummary([0, 0], ['One', 'Two'])).toBe('No mentions yet.');
    expect(stripSummary([0, 1], ['One', 'Two'], ['speech', 'speeches'])).toBe('1 speech in 1 of 2 chapters. Most in Two (1 speech).');
    expect(countBelow([1, 4, 9], 5)).toBe(2);
  });

  it('finds who appears in the same paragraphs, never the person themselves', () => {
    const t = together(tk, mentionsOfPerson(tk, 'Mrs Bennet'));
    // Each shares one paragraph with her; ties in alphabetical order.
    expect(t.map((x) => x.name)).toEqual(['Elizabeth', 'Jane', 'Mr Bennet', 'Mr Bingley', 'Mr Darcy']);
    expect(t.find((x) => x.name === 'Mrs Bennet')).toBeUndefined();
    expect(t.find((x) => x.name === 'Mr Bennet')!.count).toBe(1);
    // Up to the reader's place only.
    expect(together(tk, mentionsOfPerson(tk, 'Elizabeth'), tk.chapterStart[1]).map((x) => x.name)).toEqual(['Jane']);
  });

  it('reads a name with the title before it', () => {
    const i = tk.tokens.findIndex((t) => t.text === 'Darcy,');
    expect(personAt(tk, i)).toBe('Mr Darcy');
    expect(
      personAt(
        tk,
        tk.tokens.findIndex((t) => t.text === 'Elizabeth'),
      ),
    ).toBe('Elizabeth');
  });

  it('finds a notebook quote that mentions someone', () => {
    expect(quoteMentions('Mr. Darcy looked proud.', 'Mr Darcy')).toBe(true);
    expect(quoteMentions('Mrs. Bennet was delighted', 'Mr Bennet')).toBe(false);
    expect(quoteMentions('Elizabeth’s fine eyes', 'Elizabeth')).toBe(true);
    expect(quoteMentions('a darcy of a day', 'Darcy')).toBe(false);
  });
});

describe('plays', () => {
  const o = { removeLineNumbers: true, removeFootnoteMarkers: true };
  const play = tokenize(
    finalize(
      textBook(
        `ACT I\n\nSCENE I. A heath.\n\nFIRST WITCH.\nWhen shall we three meet again\nIn thunder, lightning, or in rain?\n\nSECOND WITCH.\nWhen the hurlyburly’s done.\n\nFIRST WITCH.\nThere to meet with Macbeth.\n\nSECOND WITCH.\nUpon the heath.\n\nSCENE II. A castle.\n\nMACBETH.\nSo foul and fair a day I have not seen.\n\nFIRST WITCH.\nAll hail, Macbeth, thane of Glamis!\n\nMACBETH.\nSpeak, if you can: what are you?\n\nSECOND WITCH.\nHail to thee!\n`,
        'Macbeth',
      ),
      'txt',
      o,
    ).chapters,
  );
  const s = detectSpeakers(play)!;
  it('counts speeches and words per scene', () => {
    expect(s).not.toBeNull();
    const id = speakerId(s, 'first witch');
    expect(id).toBeGreaterThanOrEqual(0);
    const st = speechStats(play, s, id);
    expect(st.speeches).toBe(3);
    expect(st.byChapter.filter((c) => c.speeches).length).toBe(2);
    expect(st.first).toBe(s.speeches[0].at);
    const mac = speechStats(play, s, speakerId(s, 'Macbeth'), s.speeches.find((x) => s.names[x.who] === 'Macbeth')!.end);
    expect(mac.speeches).toBe(1);
    expect(speakerId(s, 'Banquo')).toBe(-1);
  });
  it('leaves speaker labels out of the mentions', () => {
    expect(mentionsOfPerson(play, 'Macbeth', s.label)).toHaveLength(2);
  });
});

describe('stored notes and profiles', () => {
  it('keeps notes by name, and removes an empty record', () => {
    let p = setPersonNote(NO_PEOPLE, 'Mr Darcy', 'Proud at first', 5);
    expect(p.people[personKey('Mr  Darcy')]).toEqual({ name: 'Mr Darcy', note: 'Proud at first', updatedAt: 5 });
    expect(p.updatedAt).toBe(5);
    const ai = { writtenAt: 6, whole: false, upTo: 10, points: [], dropped: 0 };
    p = setPersonAi(p, 'mr darcy', ai, 6);
    expect(p.people['mr darcy'].ai).toEqual(ai);
    expect(p.people['mr darcy'].name).toBe('Mr Darcy');
    p = setPersonNote(p, 'Mr Darcy', '  ', 7);
    expect(p.people['mr darcy'].note).toBeUndefined();
    p = setPersonAi(p, 'Mr Darcy', undefined, 8);
    expect(p.people).toEqual({});
  });
  it('merges two copies person by person, keeping removals', () => {
    let base = setPersonNote(NO_PEOPLE, 'Jane', 'Kind', 1);
    base = setPersonNote(base, 'Lydia', 'Silly', 1);
    const a = setPersonNote(setPersonNote(base, 'Jane', 'Kind, on A', 5), 'Mr Darcy', 'Proud', 6);
    let b = setPersonNote(base, 'Mr Bingley', 'Cheerful', 3);
    b = setPersonNote(b, 'Lydia', '', 4);
    expect(b.removed).toEqual({ lydia: 4 });
    const m = mergePeople(b, a);
    expect(Object.keys(m.people)).toEqual(['jane', 'mr bingley', 'mr darcy']);
    expect(m.people.jane.note).toBe('Kind, on A');
    expect(m.updatedAt).toBe(6);
    expect(samePeople(m, mergePeople(a, b))).toBe(true);
    // An older copy doesn't bring Lydia back; a newer note on her does.
    expect(mergePeople(m, base).people.lydia).toBeUndefined();
    expect(mergePeople(m, setPersonNote(base, 'Lydia', 'Changed her mind', 9)).people.lydia.note).toBe('Changed her mind');
    // Writing about someone again takes them off the removed list.
    expect(setPersonNote(b, 'Lydia', 'Back', 10).removed).toBeUndefined();
  });
  it('tidies a stored value', () => {
    expect(tidyPeople(null)).toEqual(NO_PEOPLE);
    const t = tidyPeople({
      updatedAt: 3,
      people: {
        jane: {
          name: 'Jane',
          note: 'Kind',
          updatedAt: 2,
          ai: {
            points: [
              { kind: 'trait', text: 'Kind', at: 4, quote: 'x' },
              { kind: 'odd', text: 'x', at: 1 },
            ],
          },
        },
        bad: { note: 'no name' },
      },
    });
    expect(Object.keys(t.people)).toEqual(['jane']);
    expect(t.people.jane.ai!.points).toHaveLength(1);
  });
});

describe('AI profile', () => {
  it('reads the reply, forgiving other field names', () => {
    expect(
      parseProfileReply({
        points: [
          { kind: 'role', text: 'The heroine.', phrase: '“Elizabeth laughed at her mother”' },
          { type: 'development', point: 'Softens.', quote: 'did not notice him' },
          { kind: 'trait', text: '', phrase: 'x' },
          'nonsense',
        ],
      }),
    ).toEqual([
      { kind: 'role', text: 'The heroine.', phrase: 'Elizabeth laughed at her mother' },
      { kind: 'change', text: 'Softens.', phrase: 'did not notice him' },
    ]);
    expect(parseProfileReply('nothing')).toEqual([]);
  });

  it('keeps only claims found in the text before the limit, and counts the rest', () => {
    const r = placePoints(
      tk,
      [
        { kind: 'trait', text: 'Walks far.', phrase: 'walked to the house through the fields' },
        { kind: 'role', text: 'Laughs.', phrase: 'Elizabeth laughed at her mother' },
        { kind: 'trait', text: 'Invented.', phrase: 'Elizabeth hated the whole family' },
      ],
      tk.chapterStart[2],
    );
    expect(r.dropped).toBe(2);
    expect(r.points).toHaveLength(1);
    expect(r.points[0]).toMatchObject({ kind: 'role', quote: 'Elizabeth laughed at her mother,', chapter: 0 });
    // The whole book: the later phrase is found, and the role comes first.
    const all = placePoints(tk, [
      { kind: 'trait', text: 'Walks far.', phrase: 'walked to the house through the fields' },
      { kind: 'role', text: 'Laughs.', phrase: 'Elizabeth laughed at her mother' },
    ]);
    expect(all.points.map((p) => p.kind)).toEqual(['role', 'trait']);
  });

  it('sends the passages that mention someone, cut to fit, with chapter titles', () => {
    const titles = chapters.map((c) => c.title);
    const m = mentionsOfPerson(tk, 'Elizabeth');
    const all = passagesFor(tk, titles, m, tk.tokens.length, 10_000);
    // Six mentions in five paragraphs: one passage each.
    expect(all.passages).toBe(5);
    expect(all.text.startsWith('[Chapter 1]\n\nElizabeth laughed')).toBe(true);
    expect(all.text).not.toContain('It rained');
    const safe = passagesFor(tk, titles, m, tk.chapterStart[1], 10_000);
    expect(safe.text).not.toContain('Chapter 2');
    const small = passagesFor(tk, titles, m, tk.tokens.length, 30);
    expect(small.passages).toBeLessThan(5);
    expect(small.text).toContain('Elizabeth laughed');
    // A long paragraph gives a window around the mention.
    const long = tokenize([{ title: 'C', paras: [{ text: `${'word '.repeat(300)}Odysseus sails home. ${'more '.repeat(300)}` }] }]);
    const w = passagesFor(long, ['C'], mentionsOfPerson(long, 'Odysseus'), long.tokens.length, 10_000, 50);
    expect(w.text).toMatch(/^\[C\]\n\n… (word ){10,}Odysseus sails home\. (more ){10,}.*…$/);
  });

  it('writes a profile, checking every claim, and refuses a cloud AI for a book kept on this device', async () => {
    const ask = async (_k: unknown, _b: unknown, name: string, passages: string, safe: boolean) => {
      expect(name).toBe('Elizabeth');
      expect(safe).toBe(true);
      expect(passages).not.toContain('fine eyes');
      return {
        points: [
          { kind: 'role', text: 'The heroine.', phrase: 'Elizabeth laughed at her mother' },
          { kind: 'trait', text: 'Made up.', phrase: 'no such words here at all' },
        ],
      };
    };
    const book = { title: 'Pride and Prejudice', chapters };
    const p = await writeProfile({
      keys: { provider: 'gemini', apiKey: 'k', model: 'm' },
      book,
      tk,
      name: 'Elizabeth',
      at: mentionsOfPerson(tk, 'Elizabeth'),
      limit: tk.chapterStart[2],
      whole: false,
      ask,
      now: 9,
    });
    expect(p).toMatchObject({ writtenAt: 9, whole: false, upTo: tk.chapterStart[2], dropped: 1 });
    expect(p.points.map((x) => x.text)).toEqual(['The heroine.']);
    await expect(
      writeProfile({
        keys: { provider: 'gemini', apiKey: 'k', model: 'm' },
        book: { ...book, confidential: true },
        tk,
        name: 'Elizabeth',
        at: [],
        limit: 1,
        whole: false,
        ask,
      }),
    ).rejects.toThrow(/kept on this device only/);
    await expect(
      writeProfile({
        keys: { provider: 'local', apiKey: 'k', model: 'm' },
        book: { ...book, confidential: true },
        tk,
        name: 'Nobody',
        at: [],
        limit: 99,
        whole: true,
        ask,
      }),
    ).rejects.toThrow(/isn’t mentioned in the book/);
  });
});

describe('strip summary for plays', () => {
  it('names scenes, without a doubled full stop', () => {
    expect(stripSummary([0, 12], ['SCENE I.', 'SCENE III. A heath.'], ['word spoken', 'words spoken'], ['scene', 'scenes'])).toBe(
      '12 words spoken in 1 of 2 scenes. Most in SCENE III. A heath (12 words spoken).',
    );
  });
});
