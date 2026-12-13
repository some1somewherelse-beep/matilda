import { describe, expect, it } from 'vitest';
import { frameEnd, pivotIndex, sentenceStartBefore, splitAtPivot, tokenize, weight } from '../rsvp';
import { cleanParas, hasLineNumbers, joinHyphenation, normalizeChars, stripFootnoteMarkers, stripRunningHeads } from '../clean';
import { autoChapters, looksLikeHeading, parasFromLines } from '../importers/structure';

describe('pivot letter', () => {
  it('sits slightly left of centre', () => {
    expect(pivotIndex('a')).toBe(0);
    expect(pivotIndex('read')).toBe(1);
    expect(pivotIndex('reading')).toBe(2);
    expect(pivotIndex('comprehension')).toBe(3);
    expect(splitAtPivot('Matilda')).toEqual(['Ma', 't', 'ilda']);
  });
  it('ignores leading punctuation', () => {
    expect(splitAtPivot('“Tell')).toEqual(['“T', 'e', 'll']);
  });
});

describe('tokenize', () => {
  const tk = tokenize([
    { title: 'One', paras: [{ text: 'Tell me about a complicated man. Muse, tell me how he wandered.' }] },
    { title: 'Two', paras: [{ text: 'Sing to me\nof the man, Muse,\nthe man of twists', verse: true }] },
  ]);
  it('marks stops', () => {
    const t = tk.tokens;
    expect(t[5].text).toBe('man.');
    expect(t[5].stop).toBe(2);
    expect(t[6].sentenceStart).toBe(true);
    expect(t[6].stop).toBe(1); // "Muse,"
    expect(t[t.length - 1].stop).toBe(3);
  });
  it('keeps verse line ends', () => {
    const verse = tk.tokens.filter((x) => x.chapter === 1);
    expect(verse[2].text).toBe('me');
    expect(verse[2].lineEnd).toBe(true);
  });
  it('records chapter starts', () => {
    expect(tk.chapterStart).toEqual([0, 12]);
  });
  it('does not end sentences at Mr.', () => {
    const t = tokenize([{ title: 'x', paras: [{ text: 'Mr. Darcy bowed.' }] }]).tokens;
    expect(t[0].stop).toBe(0);
  });
  it('gives pauses more time', () => {
    const t = tk.tokens;
    expect(weight(t[5], 1)).toBeGreaterThan(weight(t[4], 1));
    expect(weight(t[5], 0)).toBeLessThan(weight(t[5], 1));
  });
  it('chunks never cross a pause', () => {
    const t = tk.tokens;
    expect(frameEnd(t, 0, 3)).toBe(3);
    expect(frameEnd(t, 4, 3)).toBe(6); // "complicated man." ends the chunk
  });
  it('finds sentence starts', () => {
    expect(sentenceStartBefore(tk.tokens, 9)).toBe(6);
  });
});

describe('cleaning', () => {
  it('normalises ligatures and soft hyphens', () => {
    expect(normalizeChars('ﬁne ex­ample')).toBe('fine example');
  });
  it('joins hyphenated line breaks', () => {
    expect(joinHyphenation('a compli-\ncated man')).toBe('a complicated man');
  });
  it('removes footnote markers but keeps numbers in prose', () => {
    expect(stripFootnoteMarkers('the wine-dark sea.12 Then')).toBe('the wine-dark sea. Then');
    expect(stripFootnoteMarkers('a note[3] here')).toBe('a note here');
    expect(stripFootnoteMarkers('in 1984 there were 3 ships')).toBe('in 1984 there were 3 ships');
  });
  it('removes verse line numbers every five lines', () => {
    const words = ['sing', 'goddess', 'the', 'anger', 'of', 'Achilles', 'and', 'its', 'devastation'];
    const lines: string[] = [];
    for (let i = 1; i <= 40; i++) {
      const l = `${words[i % 9]} the line of verse ${words[(i * 7) % 9]}`;
      lines.push(i % 5 === 0 ? `${l}   ${i}` : l);
    }
    expect(hasLineNumbers(lines)).toBe(true);
    const out = cleanParas([{ text: lines.join('\n'), verse: true }], { removeLineNumbers: true, removeFootnoteMarkers: true });
    expect(out[0].text.split('\n')[4]).toBe(lines[4].replace(/\s+5$/, ''));
    expect(out[0].text).not.toMatch(/\d/);
  });
  it('leaves prose with occasional numbers alone', () => {
    const lines = ['He was born in 1850', 'and had 3 sons', 'who left at 20', 'for the war of 1870'];
    expect(hasLineNumbers(lines)).toBe(false);
  });
  it('removes running heads', () => {
    const pages = Array.from({ length: 8 }, (_, i) => ['THE ODYSSEY', ...['sing', 'goddess', 'anger', 'ships', 'wine', 'sea', 'home', 'dawn'].map((w) => `${w} on page ${'abcdefgh'[i]}`), `${i + 1}`]);
    const out = stripRunningHeads(pages);
    expect(out[0][0]).toBe('sing on page a');
    expect(out[0]).not.toContain('THE ODYSSEY');
    expect(out[3]).not.toContain('4');
  });
});

describe('structure', () => {
  it('recognises chapter headings', () => {
    expect(looksLikeHeading('Chapter 12')).toBe(true);
    expect(looksLikeHeading('BOOK IV')).toBe(true);
    expect(looksLikeHeading('XIV')).toBe(true);
    expect(looksLikeHeading('It was a truth universally acknowledged.')).toBe(false);
  });
  it('splits plain text into chapters', () => {
    const paras = [
      { text: 'Chapter 1' },
      { text: 'It was the best of times, it was the worst of times.' },
      { text: 'Chapter 2' },
      { text: 'It was the age of wisdom, it was the age of foolishness.' },
    ];
    const ch = autoChapters(paras, 'Book');
    expect(ch.map((c) => c.title)).toEqual(['Chapter 1', 'Chapter 2']);
  });
  it('detects verse blocks', () => {
    const v = parasFromLines(['Tell me about a complicated man.', 'Muse, tell me how he wandered and was lost', 'when he had wrecked the holy town of Troy,', 'and where he went, and who he met']);
    expect(v[0].verse).toBeFalsy(); // long and even lines: prose
    const poem = parasFromLines(['Shall I compare thee', 'to a summer’s day?', 'Thou art more lovely', 'and more temperate', 'Rough winds do shake the darling buds of May']);
    expect(poem[0].verse).toBe(true);
  });
});

describe('chapter detection', () => {
  it('ignores a printed contents list but finds real chapters', async () => {
    const { chaptersFromText, prettyTitle, mergeVerseLines } = await import('../importers/structure');
    const body = 'Sing to me of the man, Muse, the man of twists and turns driven time and again off course.';
    const paras = [
      { text: 'CONTENTS' },
      { text: 'BOOK 1 The Boy and the Goddess' },
      { text: 'BOOK 2 A Dangerous Journey' },
      { text: 'BOOK 3 An Old King Remembers' },
      { text: 'BOOK 1' },
      { text: 'The Boy and the Goddess' },
      { text: body },
      { text: 'BOOK 2' },
      { text: 'A Dangerous Journey' },
      { text: body },
    ];
    const ch = chaptersFromText(paras);
    expect(ch.map((c) => c.title)).toEqual(['Opening pages', 'Book 1: The Boy and the Goddess', 'Book 2: A Dangerous Journey']);
    expect(prettyTitle('BOOK 1The Boy and the Goddess')).toBe('Book 1: The Boy and the Goddess');
    expect(prettyTitle('TRANSLATOR’S NOTE')).toBe('Translator’s Note');
    const lines = ['Tell me about a complicated man.', 'Muse, tell me how he wandered and was lost', 'when he had wrecked the holy town of Troy,', 'and where he went, and who he met, the pain'];
    const merged = mergeVerseLines(lines.map((text) => ({ text })));
    expect(merged).toHaveLength(1);
    expect(merged[0].verse).toBe(true);
  });
});

import { titleAndAuthor } from '../importers';
describe('book metadata', () => {
  it('splits "Title by Author" and drops placeholder authors', () => {
    expect(titleAndAuthor('The Odyssey by Emily Wilson', 'Unknown')).toEqual({ title: 'The Odyssey', author: 'Emily Wilson' });
    expect(titleAndAuthor('Stand by Me', 'Stephen King')).toEqual({ title: 'Stand by Me', author: 'Stephen King' });
    expect(titleAndAuthor('Middlemarch', 'George Eliot')).toEqual({ title: 'Middlemarch', author: 'George Eliot' });
  });
});

import { prettyTitle } from '../importers/structure';
import { textBook } from '../importers';
describe('plain text chapters', () => {
  it('accepts headings ending in a full stop', () => {
    expect(looksLikeHeading('CHAPTER I.')).toBe(true);
    expect(looksLikeHeading('Book 2.')).toBe(true);
    expect(looksLikeHeading('It was a dark night.')).toBe(false);
    expect(prettyTitle('CHAPTER IV.')).toBe('Chapter IV');
  });
  it('reads a Project Gutenberg file', () => {
    const body = (n: number) => Array.from({ length: 120 }, (_, i) => `Sentence ${n}-${i} goes here.`).join(' ');
    const txt = `The Project Gutenberg eBook of Emma, by Jane Austen\n\n*** START OF THE PROJECT GUTENBERG EBOOK EMMA ***\n\nEMMA\n\nCHAPTER I.\n\n${body(1)}\n\nCHAPTER II.\n\n${body(2)}\n\n*** END OF THE PROJECT GUTENBERG EBOOK EMMA ***\n\nLicence text.`;
    const b = textBook(txt, 'emma');
    expect(b.title).toBe('Emma');
    expect(b.author).toBe('Jane Austen');
    expect(b.chapters.map((c) => prettyTitle(c.title))).toEqual(expect.arrayContaining(['Chapter I', 'Chapter II']));
    expect(JSON.stringify(b)).not.toContain('Licence');
  });
});

describe('heading titles', () => {
  it('tidies common forms', () => {
    const cases: [string, string][] = [
      ['XIV', 'XIV'],
      ['I.', 'I'],
      ['BOOK THE FIRST—RECALLED TO LIFE', 'Book the First—Recalled to Life'],
      ['CHAPTER 1. The Beginning.', 'Chapter 1: The Beginning'],
      ['CHAPTER XII. Alice’s Evidence', 'Chapter XII: Alice’s Evidence'],
    ];
    for (const [a, b] of cases) expect(prettyTitle(a)).toBe(b);
    expect(looksLikeHeading('CHAPTER 1. The Beginning.')).toBe(true);
    expect(looksLikeHeading('Chapter 1. It was long. Then more.')).toBe(false);
  });
});

describe('heading frames', () => {
  it('shows a short heading whole', () => {
    const tk = tokenize([{ title: 'B1', paras: [{ text: 'BOOK 1', heading: true }, { text: 'Tell me about a complicated man.' }] }]);
    const isH = (p: number) => !!tk.paras[p]?.heading;
    expect(frameEnd(tk.tokens, 0, 1, isH)).toBe(2);
    expect(frameEnd(tk.tokens, 2, 1, isH)).toBe(3);
  });
});
