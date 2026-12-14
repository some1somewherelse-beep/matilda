import { describe, expect, it } from 'vitest';
import { pasteChapters, pastedBook, textBook } from '../importers';
import { forgetPaste, looksLikeMarkdown, pasteKey, pasteTitle, recentPaste, rememberPaste } from '../paste';

describe('textBook titles', () => {
  it('ignores Title and Author lines in ordinary text', () => {
    const b = textBook('Minutes of the meeting\n\nTitle: Not this one\nAuthor: Nobody\n\nWe agreed to read more.', 'Minutes of the meeting');
    expect(b.title).toBe('Minutes of the meeting');
    expect(b.author).toBeUndefined();
  });
  it('reads them from a Project Gutenberg header', () => {
    const t =
      'The Project Gutenberg eBook of Emma\n\nTitle: Emma\n\nAuthor: Jane Austen\n\n*** START OF THE PROJECT GUTENBERG EBOOK EMMA ***\n\nCHAPTER I\n\nEmma Woodhouse, handsome, clever, and rich.\n\n*** END OF THE PROJECT GUTENBERG EBOOK EMMA ***';
    const b = textBook(t, 'emma');
    expect(b.title).toBe('Emma');
    expect(b.author).toBe('Jane Austen');
  });
  it('keeps a title the reader typed', () => {
    const t = 'Title: Emma\n\n*** START OF THE PROJECT GUTENBERG EBOOK EMMA ***\n\nEmma Woodhouse, handsome, clever, and rich.';
    expect(textBook(t, 'My Emma', true).title).toBe('My Emma');
  });
});

const o = { removeLineNumbers: true, removeFootnoteMarkers: true };

describe('pasted documents', () => {
  it('takes the title from the first heading, else the first line', () => {
    expect(pasteTitle('Some text\nMore', 'The heading')).toBe('The heading');
    expect(pasteTitle('\n\n  Quarterly review  \nWe grew.')).toBe('Quarterly review');
    expect(pasteTitle('# Notes on Emma\n\nText')).toBe('Notes on Emma');
    expect(pasteTitle('   \n***\n')).toBe('Pasted text');
  });
  it('cuts a long first line at a word', () => {
    const t = pasteTitle('It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.');
    expect(t.length).toBeLessThanOrEqual(71);
    expect(t).toBe('It is a truth universally acknowledged, that a single man in…');
  });
  it('gives the same key to the same words however they are spaced', () => {
    expect(pasteKey('Hello  world\n\nagain')).toBe(pasteKey('Hello world again '));
    expect(pasteKey('Hello world')).not.toBe(pasteKey('Hello world!'));
  });
  it('finds the same paste within a day, while it is on the shelf', () => {
    const now = 1_000_000_000;
    const log = rememberPaste({}, 'k', 'b1', now);
    expect(recentPaste(log, 'k', now + 3_600_000, () => true)).toBe('b1');
    expect(recentPaste(log, 'k', now + 3_600_000, () => false)).toBeUndefined();
    expect(recentPaste(log, 'k', now + 25 * 3_600_000, () => true)).toBeUndefined();
    expect(recentPaste(forgetPaste(log, 'k'), 'k', now, () => true)).toBeUndefined();
    // Old entries are dropped as new ones are added.
    expect(Object.keys(rememberPaste(log, 'j', 'b2', now + 25 * 3_600_000))).toEqual(['j']);
  });
  it('spots Markdown headings but not hashtags', () => {
    expect(looksLikeMarkdown('# Title\n\nText')).toBe(true);
    expect(looksLikeMarkdown('Intro\n## Part one\nText')).toBe(true);
    expect(looksLikeMarkdown('#metoo was trending')).toBe(false);
  });
  it('reads plain pasted text with the first line as its title', () => {
    const b = pastedBook('Minutes of the meeting\n\nTitle: Not this one\n\nWe agreed to read more.', undefined, o);
    expect(b.title).toBe('Minutes of the meeting');
    expect(b.chapters.flatMap((c) => c.paras.map((p) => p.text)).join(' ')).toContain('We agreed');
  });
  it('keeps a typed title', () => {
    expect(pastedBook('Minutes of the meeting\n\nWe agreed.', undefined, o, ' Tuesday ').title).toBe('Tuesday');
  });
  it('makes sections of pasted Markdown headings', () => {
    const b = pastedBook('# Report\n\nIntro text here.\n\n## Findings\n\nWe found things.\n\n## Next steps\n\nWe will do things.', undefined, o);
    expect(b.title).toBe('Report');
    expect(b.chapters.map((c) => c.title)).toEqual(['Report', 'Findings', 'Next steps']);
  });
  it('makes a section of each heading in pasted HTML', () => {
    const paras = [{ text: 'Report', heading: true }, { text: 'Intro.' }, { text: 'Findings', heading: true }, { text: 'We found things.' }];
    expect(pasteChapters(paras, 'Report').map((c) => c.title)).toEqual(['Report', 'Findings']);
  });
});
