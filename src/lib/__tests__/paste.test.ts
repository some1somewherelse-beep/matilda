import { describe, expect, it } from 'vitest';
import { textBook } from '../importers';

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
