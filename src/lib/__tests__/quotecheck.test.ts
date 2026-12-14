import { describe, expect, it } from 'vitest';
import { tokenize } from '../rsvp';
import {
  addReferences,
  bookWording,
  checkQuotation,
  findQuotations,
  hasReference,
  indexBook,
  inTextReference,
  parseQuotation,
  quoteFor,
  sameWords,
  wordingParts,
} from '../quotecheck';
import type { Chapter } from '../types';

const chapters: Chapter[] = [
  {
    title: 'Chapter 1',
    paras: [
      {
        text: 'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.',
        page: '1',
      },
      {
        text: 'However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one or other of their daughters.',
        page: '1',
      },
      { text: '“My dear Mr. Bennet,” said his lady to him one day, “have you heard that Netherfield Park is let at last?”', page: '2' },
    ],
  },
  {
    title: 'Book 1: The Boy and the Goddess',
    paras: [
      {
        text: 'Tell me about a complicated man.\nMuse, tell me how he wandered and was lost\nwhen he had wrecked the holy town of Troy,\nand where he went, and who he met, the pain\nhe suffered in the storms at sea.',
        verse: true,
        page: '105',
        lineNos: [1, 2, 3, 4, 5],
      },
      { text: 'The sea-nymph spoke to Telemachus about his father’s colour and honour.', page: '106' },
      { text: 'All the other Greeks sailed safely home to their own wives—except this man alone. Poor fools, they ate the Sun God’s cattle.', page: '107' },
    ],
  },
];
const tk = tokenize(chapters);
const idx = indexBook(tk.tokens);
const check = (q: string) => checkQuotation(idx, q);

describe('findQuotations', () => {
  it('finds curly and straight double quotes of three words or more', () => {
    const essay = 'Austen opens with “a truth universally acknowledged” and then "a single man" but “too short” is skipped.';
    expect(findQuotations(essay).map((q) => q.text)).toEqual(['a truth universally acknowledged', 'a single man']);
  });

  it('finds British single quotes but not apostrophes', () => {
    const essay = 'Elizabeth doesn’t agree: Dickens’ heroes and Austen’s heroines differ, as ‘a single man in possession’ shows.';
    const found = findQuotations(essay);
    expect(found.map((q) => q.text)).toEqual(['a single man in possession']);
    expect(found[0].mark).toBe('single');
    expect(essay.slice(found[0].start, found[0].end)).toBe('‘a single man in possession’');
  });

  it('prefers a later closing mark over a possessive s’', () => {
    const essay = 'She notes ‘the Bennets’ house is let at last’ with some glee.';
    expect(findQuotations(essay).map((q) => q.text)).toEqual(['the Bennets’ house is let at last']);
  });

  it('accepts a quotation that ends in s’ when nothing better follows', () => {
    const essay = 'It speaks of ‘the minds of the surrounding families’ and nothing else.';
    expect(findQuotations(essay).map((q) => q.text)).toEqual(['the minds of the surrounding families']);
  });

  it('stops at the next opening quote when a quotation ends in s’ before a word', () => {
    const essay =
      "Homer calls Odysseus's crew ‘poor fools’ because they ‘ate the Sun God’s cattle’, and 'the deathless gods' and his complaint is that 'mortals blame the gods!' Yet he is 'sea all around him, sea on every sides' and that 'Poseidon's anger never ceased'.";
    // ‘poor fools’ is found but, at two words, too short to check.
    expect(findQuotations(essay).map((q) => q.text)).toEqual([
      'ate the Sun God’s cattle',
      'the deathless gods',
      'mortals blame the gods!',
      'sea all around him, sea on every sides',
      "Poseidon's anger never ceased",
    ]);
  });

  it('still reads past a possessive s’ when no quotation opens before the close', () => {
    expect(findQuotations("He visits 'in Father Zeus' palace' and 'the Greeks' homecoming' too.").map((q) => q.text)).toEqual([
      "in Father Zeus' palace",
      "the Greeks' homecoming",
    ]);
  });

  it('keeps quotes inside quotes as part of the outer quotation', () => {
    const essay = 'Austen writes ‘his lady said “have you heard” to him’, and later “he said ‘my dear sir’ twice”.';
    expect(findQuotations(essay).map((q) => q.text)).toEqual(['his lady said “have you heard” to him', 'he said ‘my dear sir’ twice']);
  });

  it('handles verse breaks, ellipses and brackets', () => {
    const essay = 'Homer begins: “Muse, tell me how he wandered / and was lost” and “a truth … acknowledged, that [Darcy] must be in want”.';
    const found = findQuotations(essay);
    expect(found).toHaveLength(2);
    expect(found[1].text).toBe('a truth … acknowledged, that [Darcy] must be in want');
  });

  it('never runs over a blank line', () => {
    const essay = '“An unfinished quotation runs on\n\nand a new paragraph “starts here with four words” today.';
    expect(findQuotations(essay).map((q) => q.text)).toEqual(['starts here with four words']);
  });

  it('a straight single quote can be an apostrophe or a quote mark', () => {
    const essay = "It's said that 'a truth universally acknowledged' can't be denied.";
    expect(findQuotations(essay).map((q) => q.text)).toEqual(['a truth universally acknowledged']);
  });
});

describe('parseQuotation', () => {
  it('turns ellipses and insertions into gaps', () => {
    const p = parseQuotation('a truth ... acknowledged, that [Darcy] must');
    expect(p.words).toEqual(['a', 'truth', 'acknowledged', 'that', 'must']);
    expect(p.gaps[1]?.kind).toBe('ellipsis');
    expect(p.gaps[3]?.kind).toBe('insert');
    expect(p.gaps[3]?.text).toBe('[Darcy]');
  });

  it('unwraps brackets inside a word and drops [sic]', () => {
    expect(parseQuotation('[T]ell me about [sic] a man').words).toEqual(['tell', 'me', 'about', 'a', 'man']);
    expect(parseQuotation('he wander[ed] far').words).toEqual(['he', 'wandered', 'far']);
  });

  it('splits hyphens and dashes like locate.ts', () => {
    expect(parseQuotation('The sea-nymph spoke—to him').words).toEqual(['the', 'sea', 'nymph', 'spoke', 'to', 'him']);
    expect(parseQuotation('a […] b c').gaps[0]?.kind).toBe('ellipsis');
  });
});

describe('checkQuotation', () => {
  it('finds an exact quotation with its chapter and page', () => {
    const r = check('a truth universally acknowledged');
    expect(r.status).toBe('exact');
    expect(tk.tokens[r.start!].page).toBe('1');
    expect(tk.tokens[r.start!].text).toBe('a');
  });

  it('ignores punctuation and case', () => {
    expect(check('My dear Mr Bennet said his lady').status).toBe('exact');
  });

  it('matches across a verse line break written as /', () => {
    const r = check('Muse, tell me how he wandered / and was lost');
    expect(r.status).toBe('exact');
    expect(tk.tokens[r.start!].line).toBe(2);
  });

  it('lets an ellipsis skip words', () => {
    const r = check('It is a truth … that a single man in possession of a good fortune');
    expect(r.status).toBe('exact');
    expect(r.steps!.some((s) => s.k === 'skip')).toBe(true);
  });

  it('lets a bracketed insertion stand for up to three words', () => {
    expect(check('Netherfield Park is let at last, [Mrs Bennet] said').status).not.toBe('exact');
    expect(check('he considered the rightful property').status).not.toBe('exact');
    expect(check('[he] is considered the rightful property of some one').status).toBe('exact');
    expect(check('that [the young man] is considered the rightful property').status).toBe('exact');
    expect(check('this truth is so well fixed in the minds of [them], that he is considered').status).toBe('exact');
  });

  it('marks a slight misquotation as close, with the differences', () => {
    const r = check('a truth universally known, that a single man in possession of a large fortune must be in want of a wife');
    expect(r.status).toBe('close');
    expect(r.score).toBeGreaterThanOrEqual(0.7);
    const parts = wordingParts(idx, r, 'a truth universally known, that a single man in possession of a large fortune must be in want of a wife');
    expect(parts.filter((p) => p.kind === 'differs').map((p) => p.text)).toEqual(['acknowledged,', 'good']);
    expect(parts.filter((p) => p.kind === 'essay').map((p) => p.text)).toEqual(['known', 'large']);
    expect(bookWording(parts)).toBe('a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.');
  });

  it('counts spelling variants as close', () => {
    const r = check('spoke to Telemachus about his father’s color and honor');
    expect(r.status).toBe('close');
    expect(r.score).toBeGreaterThan(0.8);
  });

  it('says an invented quotation is not in the book', () => {
    expect(check('the tragic flaw of the heroine is her pride').status).toBe('missing');
    expect(check('Reader, I married him').status).toBe('missing');
  });

  it('finds a close match even when a word is missing from the book', () => {
    const r = check('However little known the feelings or opinions of such a man may be');
    expect(r.status).toBe('close');
  });

  it('copies the book’s wording keeping the essay’s ellipsis', () => {
    const q = 'It is a truth … that a single man in possession';
    const r = check(q);
    expect(bookWording(wordingParts(idx, r, q))).toBe('It is a truth … that a single man in possession');
  });

  it('turns the book’s double quotes single inside a double-quoted quotation', () => {
    const q = 'My dear Mr. Bennet, said his lady to him';
    const r = check(q);
    expect(bookWording(wordingParts(idx, r, q), 'double')).toBe('My dear Mr. Bennet,’ said his lady to him');
  });
});

describe('the book’s wording', () => {
  it('cuts a token at the passage’s edge', () => {
    const q = 'All the other Greeks … to their own wives';
    const r = check(q);
    expect(r.status).toBe('exact');
    expect(bookWording(wordingParts(idx, r, q))).toBe('All the other Greeks … to their own wives');
    const q2 = 'except this man alone';
    expect(bookWording(wordingParts(idx, check(q2), q2))).toBe('except this man alone.');
  });

  it('keeps the book’s last word when it differs', () => {
    const q = 'poor fools, they ate the Sun God’s cows';
    const r = check(q);
    expect(r.status).toBe('close');
    const parts = wordingParts(idx, r, q);
    expect(bookWording(parts)).toBe('Poor fools, they ate the Sun God’s cattle.');
    expect(parts.slice(-2)).toEqual([
      { kind: 'essay', text: 'cows' },
      { kind: 'differs', text: 'cattle.' },
    ]);
  });
});

describe('references', () => {
  const book = { id: 'b', title: 'Pride and Prejudice', author: 'Jane Austen', chapters };
  it('builds a quote with page, chapter and token', () => {
    const r = check('a truth universally acknowledged');
    const q = quoteFor(idx, r, book, 'a truth universally acknowledged');
    expect(q).toMatchObject({ bookId: 'b', chapterTitle: 'Chapter 1', page: '1', at: r.start });
  });

  it('writes MLA and Harvard in-text references', () => {
    const q = { author: 'Jane Austen', bookTitle: 'Pride and Prejudice', page: '42', chapterTitle: 'Chapter 1' };
    expect(inTextReference(q, 'mla')).toBe('(Austen 42)');
    expect(inTextReference(q, 'harvard', { year: '1813' })).toBe('(Austen, 1813, p. 42)');
    expect(inTextReference({ ...q, author: 'Homer', lines: '2–3', chapterTitle: 'Book 1: The Boy and the Goddess' }, 'mla')).toBe('(Homer 1.2–3)');
  });

  it('spots a reference that is already there', () => {
    const essay = '“a truth universally acknowledged” (Austen 1). “three more words”, (p. 4) and “another three words” here.';
    const qs = findQuotations(essay);
    expect(hasReference(essay, qs[0].end)).toBe(true);
    expect(hasReference(essay, qs[1].end)).toBe(true);
    expect(hasReference(essay, qs[2].end)).toBe(false);
  });

  it('adds references only where they are missing, before the full stop', () => {
    const essay = 'She is “a truth universally acknowledged”. Then “in want of a wife” (Austen 1). And “a single man” and “a good fortune” (Austen 1).';
    const qs = findQuotations(essay);
    const out = addReferences(
      essay,
      qs.map((quote) => ({ quote, ref: '(Austen 1)', who: 'Austen' })),
    );
    expect(out).toBe(
      'She is “a truth universally acknowledged” (Austen 1). Then “in want of a wife” (Austen 1). And “a single man” and “a good fortune” (Austen 1).',
    );
  });

  it('moves a full stop or comma inside the quote marks after the reference', () => {
    const essay = 'She says “in want of a wife.” Then “a single man,” he adds, and asks “is it let at last?” too.';
    const qs = findQuotations(essay);
    const out = addReferences(
      essay,
      qs.map((quote) => ({ quote, ref: '(Austen 1)' })),
    );
    expect(out).toBe('She says “in want of a wife” (Austen 1). Then “a single man” (Austen 1), he adds, and asks “is it let at last?” (Austen 1) too.');
  });

  it('keeps the full stop after the reference when a quotation ends in ! or ? or a nested ."', () => {
    const essay =
      "Zeus says 'mortals blame the gods!' In Wilson's version, Athena ‘looked at him and answered, “Father, he did deserve to die.”’ Zeus answers. She asks “is it let at last?” too, and “is it let at last?”\n\nNext.";
    const qs = findQuotations(essay);
    expect(qs).toHaveLength(4);
    const out = addReferences(
      essay,
      qs.map((quote, i) => ({ quote, ref: `(Wilson ${i + 1})` })),
    );
    expect(out).toBe(
      "Zeus says 'mortals blame the gods!' (Wilson 1). In Wilson's version, Athena ‘looked at him and answered, “Father, he did deserve to die”’ (Wilson 2). Zeus answers. She asks “is it let at last?” (Wilson 3) too, and “is it let at last?” (Wilson 4).\n\nNext.",
    );
  });

  it('leaves quotations without a reference alone', () => {
    const essay = 'A critic calls it “a novel of manners”.';
    const qs = findQuotations(essay);
    expect(addReferences(essay, [{ quote: qs[0] }])).toBe(essay);
  });

  it('compares quotations by their words', () => {
    expect(sameWords('A truth, universally acknowledged', 'a truth universally acknowledged.')).toBe(true);
    expect(sameWords('a truth', 'a lie')).toBe(false);
  });
});
