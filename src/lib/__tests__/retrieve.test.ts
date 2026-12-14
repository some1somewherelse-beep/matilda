import { describe, expect, it } from 'vitest';
import { tokenize } from '../rsvp';
import { askBudget, chunksOf, indexOf, rank, renumber, retrieve, terms } from '../retrieve';

const filler = (n: number, w = 'lorem') => Array.from({ length: n }, (_, i) => `${w}${i % 50}`).join(' ') + '.';

describe('terms', () => {
  it('lowercases, drops stop words and folds plural s', () => {
    expect(terms('The Ships of the Suitors sailed')).toEqual(['ship', 'suitor', 'sailed']);
    expect(terms('glass bus basis')).toEqual(['glass', 'bus', 'basis']);
  });
});

describe('chunks', () => {
  it('cuts a long verse paragraph into passages at line ends', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line ${i} has some words in it,`).join('\n');
    const tk = tokenize([{ title: 'Book 1', paras: [{ text: lines, verse: true }] }]);
    const cs = chunksOf(tk);
    expect(cs.length).toBeGreaterThan(3);
    expect(cs.every((c) => c.words <= 220)).toBe(true);
    expect(cs.reduce((a, c) => a + c.words, 0)).toBe(tk.tokens.length);
    expect(cs[0].text.split('\n').length).toBeGreaterThan(5);
  });
  it('skips headings and keeps short paragraphs whole', () => {
    const tk = tokenize([{ title: 'A', paras: [{ text: 'Chapter One', heading: true }, { text: 'A short paragraph here.' }] }]);
    expect(chunksOf(tk).map((c) => c.text)).toEqual(['A short paragraph here.']);
  });
});

describe('ranking and retrieval', () => {
  const tk = tokenize([
    {
      title: 'One',
      paras: [{ text: filler(200) }, { text: 'The budget for the harbour project was cut by a third in March.' }, { text: filler(200, 'ipsum') }],
    },
    {
      title: 'Two',
      paras: [{ text: filler(200, 'dolor') }, { text: 'Risks include delays to the harbour works and rising costs.' }, { text: filler(200, 'sit') }],
    },
  ]);
  it('ranks the paragraph that answers first', () => {
    const ix = indexOf(tk);
    const r = rank(ix, 'What happened to the budget?');
    expect(ix.chunks[r[0].chunk].text).toContain('budget');
    expect(rank(ix, 'harbour risks')[0].chunk).toBe(ix.chunks.findIndex((c) => c.text.startsWith('Risks')));
  });
  it('takes hits with their neighbours, in book order, within the budget', () => {
    const r = retrieve(tk, 'harbour budget', 500);
    expect(r.whole).toBe(false);
    expect(r.chunks.reduce((a, c) => a + c.words, 0)).toBeLessThanOrEqual(500);
    const starts = r.chunks.map((c) => c.start);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(r.chunks.some((c) => c.text.includes('budget'))).toBe(true);
  });
  it('sends the whole text when it fits', () => {
    expect(retrieve(tk, 'anything', 100000).whole).toBe(true);
  });
  it('has budgets for each AI', () => {
    expect(askBudget('local')).toBe(1800);
    expect(askBudget('ollama')).toBe(12000);
    expect(askBudget('gemini')).toBe(20000);
  });
});

describe('renumber', () => {
  it('drops unconfirmed references and renumbers the markers', () => {
    const r = renumber('It was cut [1]. Risks grew [2]. Both [1, 3].', ['a', 'b', 'c'], (c) => c !== 'b');
    expect(r.refs).toEqual(['a', 'c']);
    expect(r.dropped).toBe(1);
    expect(r.answer).toBe('It was cut [1]. Risks grew. Both [1, 2].');
  });
});

import { briefSections } from '../retrieve';
describe('briefing input', () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
  it('sends the full text to the cloud models when it fits', () => {
    const r = briefSections([{ title: 'One', text: words(500) }, { title: 'Two', text: words(500) }], [], 'gemini');
    expect(r.outline).toBe(false);
    expect(r.sections.map((s) => s.n)).toEqual([1, 2]);
    expect(r.sections[0].text.split(' ').length).toBe(500);
  });
  it('sends an outline of summaries and openings that fits the small model', () => {
    const chapters = Array.from({ length: 40 }, (_, i) => ({ title: `Chapter ${i + 1}`, text: words(5000) }));
    const summaries = chapters.map((_, i) => (i % 2 ? words(105) : undefined));
    const r = briefSections(chapters, summaries, 'local');
    expect(r.outline).toBe(true);
    const total = r.sections.reduce((a, s) => a + s.text.split(/\s+/).filter(Boolean).length + s.title.split(' ').length, 0);
    expect(total).toBeLessThanOrEqual(1800);
    expect(r.sections).toHaveLength(40);
    expect(r.sections[0].text.endsWith('…')).toBe(true);
  });
  it('uses an outline for Gemini past its budget, and for Ollama', () => {
    expect(briefSections([{ title: 'A', text: words(160000) }], [], 'gemini').outline).toBe(true);
    expect(briefSections([{ title: 'A', text: words(50) }], [], 'ollama').outline).toBe(true);
  });
});
