import { describe, expect, it } from 'vitest';
import { tokenize } from '../rsvp';
import { MIN_BOOK_WORDS, chapterPreview, family, roots } from '../preview';
import type { Chapter } from '../types';

const filler = (n: number) => Array.from({ length: n }, (_, i) => `the cat sat on the mat ${i % 2 ? 'today' : 'again'}.`).join(' ');

function book(chapters: Chapter[]) {
  return tokenize(chapters);
}

describe('chapterPreview names', () => {
  const tk = book([
    { title: 'One', paras: [{ text: 'CHAPTER ONE', heading: true }, { text: 'Then she met Emma at the door. Later she saw Emma again, and the cat.' }] },
    {
      title: 'Two',
      paras: [
        { text: 'Two', heading: true },
        { text: 'Harriet came in with Emma. She told Harriet about the ball, and Harriet smiled at Knightley. Then Knightley left.' },
        { text: 'Mr Elton said hello to Mr Weston. THE END OF ALL THINGS came, and THE END.' },
        { text: '“Well,” he said, “Well, well.” Over the hill, Over the sea.' },
        { text: 'It was over, all over, over and over.' },
      ],
    },
  ]);

  it('finds mid-sentence names with two or more mentions, marking new ones', () => {
    const { names } = chapterPreview(tk, 1);
    expect(names.map((n) => n.name)).toEqual(['Harriet', 'Knightley']);
    expect(names[0]).toEqual({ name: 'Harriet', count: 3, isNew: true });
  });

  it('lists no names before an introduction or notes, only before the work itself', () => {
    const intro = book([
      { title: 'Introduction', paras: [{ text: 'The text follows the First Folio, as the Arden editors do. The First Folio and Arden agree.' }] },
    ]);
    expect(chapterPreview(intro, 0).names.length).toBeGreaterThan(0);
    expect(chapterPreview(intro, 0, 'Introduction').names).toEqual([]);
    expect(chapterPreview(tk, 1, 'Two').names.map((n) => n.name)).toEqual(['Harriet', 'Knightley']);
  });

  it('marks names seen in earlier chapters as not new', () => {
    const { names } = chapterPreview(tk, 0);
    expect(names).toEqual([{ name: 'Emma', count: 2, isNew: true }]);
    const two = book([
      { title: 'One', paras: [{ text: 'She met Emma.' }] },
      { title: 'Two', paras: [{ text: 'He saw Emma and Emma saw him.' }] },
    ]);
    expect(chapterPreview(two, 1).names).toEqual([{ name: 'Emma', count: 2, isNew: false }]);
  });

  it('skips titles, all-caps text, speech openings and sentence starts', () => {
    const names = chapterPreview(tk, 1).names.map((n) => n.name);
    for (const w of ['Mr', 'THE', 'END', 'Well', 'Over', 'Then', 'Two']) expect(names).not.toContain(w);
  });

  it('skips verse line starts', () => {
    const verse = book([
      {
        title: 'Song',
        paras: [{ text: 'and once more the wind\nBlew over the sea and the wind\nBlew on to Ithaca and Ithaca\nwas home', verse: true }],
      },
    ]);
    expect(chapterPreview(verse, 0).names.map((n) => n.name)).toEqual(['Ithaca']);
  });

  it('skips the pronoun I and its contractions', () => {
    const me = book([
      {
        title: 'One',
        paras: [
          { text: '“Well,” said Anna, “I’ll go now, and I’m sure that I’ll be back soon, because I’ve promised Tom.”' },
          { text: 'Later she said that I’d told her so, and that I’ll write, and I’m late, and I’ve gone, and I’d said so, and Tom agreed.' },
        ],
      },
    ]);
    expect(chapterPreview(me, 0).names.map((n) => n.name)).toEqual(['Tom']);
  });

  it('skips capitals at the start of short lines that are not marked as verse, as in a play', () => {
    const play = book([
      {
        title: 'Scene',
        paras: [
          { text: 'MACBETH.\nSo foul and fair a day\nBut I have not seen, by Cawdor.' },
          { text: 'BANQUO.\nUpon my word, the day\nBut fair, and Cawdor too.' },
          { text: 'MACBETH.\nThe witches, upon\nUpon the heath, said Cawdor.' },
        ],
      },
    ]);
    expect(chapterPreview(play, 0).names.map((n) => n.name)).toEqual(['Cawdor']);
  });

  it('returns nothing for a chapter that does not exist', () => {
    expect(chapterPreview(tk, 9)).toEqual({ names: [], words: [] });
  });
});

describe('chapterPreview words', () => {
  const long = filler(Math.ceil(MIN_BOOK_WORDS / 7) + 10);
  it('finds lower-case words of six letters or more used at most twice in the book, with their sentence', () => {
    const tk = book([
      { title: 'One', paras: [{ text: long }, { text: 'The garden was quite garden-like and garden-y.' }] },
      {
        title: 'Two',
        paras: [
          { text: 'The sky was cerulean and the sea was wine-dark. Her mood was lugubrious today.' },
          { text: 'The lugubrious man wandered off. He wandered back, wandering.' },
          { text: 'Pellucid water in the pellucid pool by the pellucid sea.' },
        ],
      },
    ]);
    const { words } = chapterPreview(tk, 1);
    expect(words.map((w) => w.word)).toEqual(['cerulean', 'lugubrious']);
    expect(words[0].sentence).toBe('The sky was cerulean and the sea was wine-dark.');
    expect(tk.tokens[words[1].at].text).toBe('lugubrious');
  });

  it('keeps at most eight, rarest and longest first', () => {
    const rare = 'abacuses balderdash cacophony dandelion effervescent farrago gallimaufry haberdasher ignominious jabberwocky';
    const tk = book([
      { title: 'One', paras: [{ text: long }] },
      { title: 'Two', paras: [{ text: `Words: ${rare}.` }, { text: 'more abacuses here' }] },
    ]);
    const words = chapterPreview(tk, 1).words.map((w) => w.word);
    expect(words).toHaveLength(8);
    expect(words).toContain('gallimaufry');
    expect(words).not.toContain('abacuses');
  });

  it('skips short books', () => {
    const tk = book([{ title: 'One', paras: [{ text: 'The sky was cerulean today.' }] }]);
    expect(chapterPreview(tk, 0).words).toEqual([]);
  });
});

describe('family', () => {
  it('groups simple inflections', () => {
    expect(family('wandered')).toBe(family('wander'));
    expect(family('wandering')).toBe(family('wanders'));
    expect(family('lugubrious')).toBe('lugubrious');
  });
});

describe('roots', () => {
  it('finds the words a long word is built from', () => {
    expect(roots('unwillingness')).toContain('willing');
    expect(roots('friendless')).toContain('friend');
    expect(roots('underwater')).toContain('water');
    expect(roots('steadily')).toContain('steady');
    expect(roots('worshipping')).toContain('worship');
  });
});
