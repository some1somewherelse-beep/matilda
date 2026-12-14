import { describe, expect, it } from 'vitest';
import { cleanParas, hyphenWords, joinBroken, pageNumberLines, stripFootnoteMarkers } from '../clean';
import { decodeText, rtfToText } from '../importers/decode';
import { chaptersFromText, looksLikeHeading, parasFromText, prettyTitle } from '../importers/structure';
import { finalize, textBook } from '../importers';

const o = { removeLineNumbers: true, removeFootnoteMarkers: true };

describe('footnote markers (D4, A6)', () => {
  it('keeps numbers that belong to the text', () => {
    const s =
      'See p.12 of the report and table No.5 for the totals. Under s.12 of the Act the fee is £40. The covid19 rules and the mp3 files were checked; the team uses web3. Revenue rose 4% in year2.';
    expect(stripFootnoteMarkers(s)).toBe(s);
    for (const t of ['Use a4 paper', '40 km2', '40 m²', 'E = mc²', 'vitamin b12', 'see l.23 and ll.4', 'the 19th century', 'x³ grows'])
      expect(stripFootnoteMarkers(t)).toBe(t);
  });
  it('still removes real note markers', () => {
    expect(stripFootnoteMarkers('the wine-dark sea.12 Then')).toBe('the wine-dark sea. Then');
    expect(stripFootnoteMarkers('as Smith argues,3 the case')).toBe('as Smith argues, the case');
    expect(stripFootnoteMarkers('the end.”4 Next')).toBe('the end.” Next');
    expect(stripFootnoteMarkers('a word¹ here')).toBe('a word here');
    expect(stripFootnoteMarkers('a note[3] here')).toBe('a note here');
    expect(stripFootnoteMarkers('a dagger† here')).toBe('a dagger here');
  });
});

describe('lone numbers (A5)', () => {
  it('keeps table figures, years and headings', () => {
    const paras = ['Region', '2023', '2024', 'North', '450', '512', 'Year', '1914', 'Deaths', '250', 'The war began in the summer.'].map((text) => ({ text }));
    expect(cleanParas(paras, o).map((p) => p.text)).toEqual(paras.map((p) => p.text));
    expect(cleanParas([{ text: '1984', heading: true }, { text: 'It was a bright cold day.' }], o)[0].text).toBe('1984');
  });
  it('removes page numbers a page apart', () => {
    const page = (n: number) => ({ text: Array.from({ length: 30 }, (_, i) => `word${n}x${i} and more words here.`).join(' ') });
    const paras = [page(1), { text: '12' }, page(2), { text: '13' }, page(3), { text: '14' }, page(4)];
    expect(pageNumberLines(paras).size).toBe(3);
    expect(cleanParas(paras, o).some((p) => /^\d+$/.test(p.text))).toBe(false);
  });
  it('finds chapters headed 1, 2, 3', () => {
    const body = 'It was the best of times, it was the worst of times, it was the age of wisdom.';
    const ch = chaptersFromText(['1', body, body, '2', body, '3', body].map((text) => ({ text })));
    expect(ch.map((c) => c.title)).toEqual(['1', '2', '3']);
  });
});

describe('chapter headings (A24, A26)', () => {
  it('rejects ordinary sentences', () => {
    for (const t of ['Book now.', 'Act fast.', 'Letter? What letter?', 'Part of me wanted to stay!', 'Volume up.', 'Chapter closed.', 'Part I wanted to go'])
      expect(looksLikeHeading(t), t).toBe(false);
    for (const t of [
      'Chapter 12',
      'BOOK IV',
      'Part One',
      'BOOK THE FIRST—RECALLED TO LIFE',
      'CHAPTER I.',
      'Prologue',
      'Letter 4',
      'Chapter Twenty-Five',
      'BOOK 1The Boy',
    ])
      expect(looksLikeHeading(t), t).toBe(true);
  });
  it('takes a scene with its place in two sentences as a heading, but not prose (QA6 #1)', () => {
    for (const t of [
      'SCENE V. Inverness. A Room in Macbeth’s Castle.',
      'SCENE II. Elsinore. A room of state in the Castle.',
      'ACT I. SCENE I. Elsinore. A platform before the castle.',
    ])
      expect(looksLikeHeading(t), t).toBe(true);
    for (const t of ['Chapter 1. It was long. Then more.', 'Book 2. She left. He stayed.', 'Scene 2. it was late. we left.'])
      expect(looksLikeHeading(t), t).toBe(false);
  });
  it('joins a heading and subtitle cleanly, and leaves dialogue out', () => {
    const body = 'It was the best of times, it was the worst of times, it was the age of wisdom.';
    const ch = chaptersFromText(['CHAPTER I.', 'The Period', body, 'CHAPTER II.', '“Is he married or single?”', body].map((text) => ({ text })));
    expect(ch.map((c) => c.title)).toEqual(['Chapter I: The Period', 'Chapter II']);
    expect(ch[1].paras[1].heading).toBeFalsy();
    expect(prettyTitle('CHAPTER I.: The Period')).toBe('Chapter I: The Period');
    expect(prettyTitle('Chapter I: : The Period')).toBe('Chapter I: The Period');
  });
  it('does not mark a short line as a heading because the title contains it', () => {
    const b = finalize(
      { title: 'T', chapters: [{ title: 'Notes on a Scandal', paras: [{ text: 'No.' }, { text: 'She said it twice, and then she left the room.' }] }] },
      'txt',
      o,
    );
    expect(b.chapters[0].paras[0].heading).toBeFalsy();
  });
});

describe('hyphens at line ends (A25)', () => {
  it('keeps compounds the book writes with a hyphen', () => {
    const text = 'She walked into the drawing-\nroom, where a well-known face waited.\nThe drawing-room was cold.';
    expect(parasFromText(text)[0].text).toContain('drawing-room, where');
    expect(parasFromText('a compli-\ncated man who was complicated')[0].text).toBe('a complicated man who was complicated');
  });
  it('keeps every hyphen in Project Gutenberg texts', () => {
    const hw = hyphenWords('', true);
    expect(joinBroken('a well-', 'known face', hw)).toBe('a well-known face');
  });
  it('keeps a suspended hyphen', () => {
    expect(joinBroken('pre-', 'and post-war', hyphenWords(''))).toBe('pre- and post-war');
  });
  it('reads Gutenberg compounds whole', () => {
    const body = Array.from({ length: 20 }, () => 'She walked into the drawing-\nroom and sat down by the fire.').join('\n');
    const b = textBook(`*** START OF THE PROJECT GUTENBERG EBOOK X ***\n\n${body}\n\n*** END OF THE PROJECT GUTENBERG EBOOK X ***`, 'x');
    expect(b.chapters[0].paras[0].text).toContain('drawing-room');
  });
});

describe('text encodings (A3)', () => {
  it('reads Windows-1252, UTF-16 and declared encodings', () => {
    const cp1252 = new Uint8Array([0x43, 0x61, 0x66, 0xe9, 0x20, 0x97, 0x20, 0x93, 0x6e, 0x61, 0xef, 0x76, 0x65, 0x94, 0x20, 0x69, 0x74, 0x92, 0x73]);
    expect(decodeText(cp1252)).toBe('Café — “naïve” it’s');
    const u16 = new Uint8Array([0xff, 0xfe, 0x48, 0, 0x69, 0, 0xe9, 0]);
    expect(decodeText(u16)).toBe('Hié');
    const fb2 = new Uint8Array([...new TextEncoder().encode('<?xml version="1.0" encoding="windows-1251"?><p>'), 0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);
    expect(decodeText(fb2)).toContain('Привет');
    expect(decodeText(new TextEncoder().encode('naïve ’'))).toBe('naïve ’');
  });
});

describe('RTF (A4)', () => {
  it('reads Word quotes and dashes', () => {
    const rtf =
      '{\\rtf1\\ansi\\ansicpg1252{\\fonttbl{\\f0\\froman Times;}}\\f0 It\\rquote s a \\ldblquote test\\rdblquote  \\emdash  don\\rquote t panic.\\par}';
    expect(rtfToText(rtf).trim()).toBe('It’s a “test” — don’t panic.');
  });
  it('reads TextEdit files', () => {
    const rtf =
      "{\\rtf1\\ansi\\ansicpg1252\\cocoartf2639\n{\\fonttbl\\f0\\fswiss\\fcharset0 Helvetica;}\n{\\colortbl;\\red255\\green255\\blue255;}\n\\f0\\fs24 Chapter One\\\n\\\nIt\\'92s the first \\'93caf\\'e9\\'94 \\'97 paragraph.\\\nSecond paragraph.}";
    const t = rtfToText(rtf);
    expect(t).not.toContain('Helvetica');
    expect(t).not.toMatch(/[\u0080-\u009f\\]/);
    expect(
      t
        .split(/\n\s*\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    ).toEqual(['Chapter One', 'It’s the first “café” — paragraph.', 'Second paragraph.']);
  });
  it('skips the fallback after a Unicode character', () => {
    expect(rtfToText("{\\rtf1\\uc1 don\\u8217\\'92t stop}")).toBe('don’t stop');
  });
});
