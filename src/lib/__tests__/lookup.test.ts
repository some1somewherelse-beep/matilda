import { describe, expect, it } from 'vitest';
import { tokenize } from '../rsvp';
import { baseForms, isSingleWord, sameWord, searchBook, traceWord } from '../concord';
import { earlierMentions, isName, mentionsOf, neverLowerCase, trackerNotes } from '../mentions';
import { findTerms, spellsOut, termAt } from '../terms';
import type { Chapter } from '../types';

const ch = (title: string, ...paras: (string | { text: string; verse: true })[]): Chapter => ({
  title,
  paras: paras.map((p) => (typeof p === 'string' ? { text: p } : p)),
});

describe('search', () => {
  const verse = {
    text: 'Tell me about a complicated man.\nMuse, tell me how he wandered and was lost\nwhen he had wrecked the holy town of Troy,\nwives—except this one.',
    verse: true as const,
  };
  const tk = tokenize([ch('Book 1', verse, 'Circe and Circe again. Then Circe.'), ch('Book 2', 'Circe once more.')]);

  it('lists every match in a paragraph, with the right word', () => {
    const { hits } = searchBook(tk, 'circe');
    expect(hits.length).toBe(4);
    expect(hits.map((h) => tk.tokens[h.index].text)).toEqual(['Circe', 'Circe', 'Circe.', 'Circe']);
    expect(hits[3].chapter).toBe(1);
  });
  it('finds phrases across a verse line break', () => {
    const { hits } = searchBook(tk, 'complicated man. Muse, tell me');
    expect(hits.length).toBe(1);
    expect(tk.tokens[hits[0].index].text).toBe('complicated');
    expect(hits[0].hit).toBe('complicated man. Muse, tell me');
    expect(searchBook(tk, 'wives—except this').hits.length).toBe(1);
    expect(searchBook(tk, 'wives-except  this').hits.length).toBe(1);
  });
  it('finds a match in the middle of a word', () => {
    const { hits } = searchBook(tk, 'ander');
    expect(tk.tokens[hits[0].index].text).toBe('wandered');
  });
  it('stops at the limit and says there are more', () => {
    const r = searchBook(tk, 'circe', 2);
    expect(r.hits.length).toBe(2);
    expect(r.more).toBe(true);
  });
  it('treats straight and curly apostrophes alike', () => {
    const t2 = tokenize([ch('One', 'It wasn’t me.')]);
    expect(searchBook(t2, "wasn't").hits.length).toBe(1);
  });
});

describe('trace a word', () => {
  const tk = tokenize([
    ch('One', 'The fog came. Fog, fog everywhere; a foggy night.'),
    ch('Two', 'No weather here.'),
    ch('Three', 'The light lights the lighted room. She was lighting a sea-fog lamp.'),
  ]);
  it('counts uses per chapter', () => {
    const t = traceWord(tk, 'fog');
    expect(t.hits.length).toBe(4);
    expect(t.perChapter).toEqual([3, 0, 1]);
    expect(t.chaptersWithUse).toBe(2);
  });
  it('can include other forms', () => {
    expect(traceWord(tk, 'light').hits.length).toBe(1);
    const t = traceWord(tk, 'light', true);
    expect(t.hits.length).toBe(4);
    expect(t.forms.map((f) => f.form).sort()).toEqual(['light', 'lighted', 'lighting', 'lights']);
  });
  it('knows word forms without false friends', () => {
    expect(sameWord('move', 'moving')).toBe(true);
    expect(sameWord('stop', 'stopped')).toBe(true);
    expect(sameWord('carry', 'carried')).toBe(true);
    expect(sameWord('speed', 'speeding')).toBe(true);
    expect(sameWord('the', 'thing')).toBe(false);
    expect(sameWord('bed', 'bing')).toBe(false);
    expect(baseForms('lights').has('light')).toBe(true);
  });
  it('knows a single word', () => {
    expect(isSingleWord('fog')).toBe(true);
    expect(isSingleWord('fo')).toBe(false);
    expect(isSingleWord('sea fog')).toBe(false);
    expect(isSingleWord('rosy-fingered')).toBe(true);
    expect(isSingleWord('102')).toBe(false);
  });
});

describe('mentions', () => {
  const tk = tokenize([
    ch('Book 1', 'Telemachus sat sadly. Athena came to him. He spoke to Athena’s guise.'),
    ch('Book 2', 'Hope was gone, but hope remains. Hope is a word.'),
    ch('Book 3', 'Telemachus sailed. Telemachus prayed. Then Telemachus slept and Telemachus woke.', 'Later Telemachus wept.'),
  ]);
  it('tells names from ordinary capitalised words', () => {
    expect(isName(tk, 'Athena')).toBe(true);
    expect(isName(tk, 'Telemachus,')).toBe(true);
    expect(isName(tk, 'Hope')).toBe(false);
    expect(isName(tk, 'Then')).toBe(false);
    expect(neverLowerCase(tk, 'Athena')).toBe(true);
    expect(neverLowerCase(tk, 'Hope')).toBe(false);
  });
  it('finds possessives too', () => {
    expect(mentionsOf(tk, 'Athena').length).toBe(2);
  });
  it('picks the first and the two latest before the place, one per sentence', () => {
    const here = tk.tokens.findIndex((t) => t.text === 'wept.');
    const r = earlierMentions(tk, 'Telemachus', here);
    // First in Book 1; then the last two sentences before "Later Telemachus wept."
    expect(r.total).toBe(4);
    expect(r.picks.map((m) => m.chapter)).toEqual([0, 2, 2]);
    expect(r.picks[0].sentence).toBe('Telemachus sat sadly.');
    expect(r.picks[2].sentence).toBe('Then Telemachus slept and Telemachus woke.');
  });
  it('matches tracker notes by name part', () => {
    const notes = trackerNotes(
      [{ characters: [{ name: 'Telemachus', note: 'A' }] }, undefined, { characters: [{ name: 'Pallas Athena', note: 'B' }] }],
      'Athena’s',
      2,
    );
    expect(notes).toEqual([{ chapter: 2, name: 'Pallas Athena', note: 'B' }]);
  });
});

describe('terms', () => {
  const tk = tokenize([
    ch(
      '1. Introduction',
      'We propose a new Target Operating Model (TOM) for the unit. Key Performance Indicators (KPIs) follow. Research and Development (R&D) is out of scope.',
    ),
    ch(
      '2. Definitions',
      'This agreement is made between Acme Holdings Ltd, a company registered in England (the "Company") and you (“Employee”).',
      '"Effective Date" means the date on which both parties have signed; and so on.',
      'The PMO (Programme Management Office) reports to the board.',
    ),
    ch('3. Delivery', 'The TOM’s first phase. All KPIs are tracked from the Effective Date by the Company.'),
  ]);
  const terms = findTerms(tk);
  const by = (t: string) => terms.find((x) => x.term === t);

  it('finds acronyms both ways round', () => {
    expect(by('TOM')?.long).toBe('Target Operating Model');
    expect(by('KPI')?.long).toBe('Key Performance Indicators');
    expect(by('RD')).toBeUndefined();
    expect(by('R&D')?.long).toBe('Research and Development');
    expect(by('PMO')?.long).toBe('Programme Management Office');
  });
  it('finds contract definitions', () => {
    expect(by('Company')?.long).toBe('This agreement is made between Acme Holdings Ltd, a company registered in England');
    expect(by('Employee')?.long).toBe('you');
    expect(by('Effective Date')?.long).toBe('the date on which both parties have signed');
  });
  it('lists them A to Z and points at the definition', () => {
    expect(terms.map((t) => t.term)).toEqual(['Company', 'Effective Date', 'Employee', 'KPI', 'PMO', 'R&D', 'TOM']);
    expect(tk.tokens[by('TOM')!.index].text).toBe('Target');
  });
  it('recognises a term in the text, with plurals and possessives', () => {
    const at = (w: string) => tk.tokens.findIndex((t, i) => i > tk.chapterStart[2] && t.text === w);
    expect(termAt(terms, tk, at('TOM’s'))?.term).toBe('TOM');
    expect(termAt(terms, tk, at('KPIs'))?.term).toBe('KPI');
    expect(termAt(terms, tk, at('Effective'))?.term).toBe('Effective Date');
    expect(termAt(terms, tk, at('Date'))?.term).toBe('Effective Date');
    expect(termAt(terms, tk, at('first'))).toBeUndefined();
  });
  it('is case-sensitive and checks initials', () => {
    expect(spellsOut(['Long', 'Form'], 'LF')).toBe(2);
    expect(spellsOut(['the', 'Department', 'of', 'Defence'], 'DD')).toBe(3);
    expect(spellsOut(['a', 'nice', 'day'], 'TOM')).toBe(0);
    const t2 = tokenize([ch('One', 'The company (the "Company") and the company again.')]);
    const tt = findTerms(t2);
    expect(termAt(tt, t2, 8)).toBeUndefined();
  });
});
