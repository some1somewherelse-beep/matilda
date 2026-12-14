import { describe, expect, it } from 'vitest';
import {
  QUESTION_SHAPES,
  attemptFileName,
  attemptMarkdown,
  attemptText,
  bookThemes,
  checkQuotes,
  clockLabel,
  countWords,
  fillQuestion,
  mergePractice,
  minutes,
  parseFeedback,
  questionNames,
  putAttempt,
  removeAttempt,
  samePractice,
  secondsLeft,
  tidyPractice,
  tidyQuestions,
  timerCue,
  NO_PRACTICE,
  type Attempt,
} from '../practice';

const shape = (id: string) => QUESTION_SHAPES.find((s) => s.id === id)!;

describe('question shapes', () => {
  it('fills a shape with the book’s names and themes', () => {
    expect(fillQuestion(shape('char-trait'), { title: 'The Odyssey', writer: 'Homer', character: 'Telemachus', trait: 'growing up.' })).toBe(
      'How does Homer present Telemachus as growing up?',
    );
    expect(fillQuestion(shape('theme'), { title: 'Emma', theme: 'Marriage' })).toBe('Explore the significance of marriage in Emma.');
    expect(fillQuestion(shape('theme-agree'), { title: 'Emma', theme: 'class' })).toBe('‘Class is at the heart of Emma.’ How far do you agree?');
  });
  it('says “the writer” without an author, capitalised at the start', () => {
    expect(fillQuestion(shape('char'), { title: 'Memo', character: 'Ann' })).toBe('How does the writer present Ann in Memo?');
    expect(fillQuestion(shape('setting'), { title: 'Memo' })).toBe('How does the writer use setting in Memo to shape the reader’s response?');
  });
  it('gives nothing while a blank it needs is empty', () => {
    expect(fillQuestion(shape('char-trait'), { title: 'Emma', character: 'Emma' })).toBeNull();
    expect(fillQuestion(shape('theme'), { title: 'Emma', theme: '  ' })).toBeNull();
  });
  it('takes themes from motifs then tags, most frequent first, else common ones', () => {
    expect(bookThemes(['Hospitality', 'disguise', 'hospitality'], ['Homecoming', 'Disguise', 'hospitality']).themes).toEqual([
      'hospitality',
      'disguise',
      'homecoming',
    ]);
    const none = bookThemes([], []);
    expect(none.common).toBe(true);
    expect(none.themes).toContain('power');
  });
  it('offers names met often enough, leaving out words of the title', () => {
    const names = [
      { name: 'Odysseus', count: 90 },
      { name: 'Odyssey', count: 12 },
      { name: 'Mentes', count: 2 },
      { name: 'Mrs Bennet', count: 5 },
    ];
    expect(questionNames(names, 'The Odyssey')).toEqual(['Odysseus', 'Mrs Bennet']);
  });
  it('keeps only real suggested questions', () => {
    expect(
      tidyQuestions({ questions: ['1. How does Austen present Emma as a matchmaker?', 'x', 'How does Austen present Emma as a matchmaker?', ''] }),
    ).toEqual(['How does Austen present Emma as a matchmaker?']);
    expect(tidyQuestions('nope')).toEqual([]);
    expect(tidyQuestions({ questions: Array.from({ length: 9 }, (_, i) => `Question number ${i} about the novel?`) })).toHaveLength(6);
  });
});

describe('timer', () => {
  it('counts down quietly in whole minutes', () => {
    expect(secondsLeft(30, 60)).toBe(1740);
    expect(secondsLeft(null, 60)).toBeNull();
    expect(clockLabel(1740, 60)).toBe('29 min left');
    expect(clockLabel(1741, 59)).toBe('30 min left');
    expect(clockLabel(45, 1755)).toBe('Under a minute left');
    expect(clockLabel(0, 1800)).toBe('Time’s up');
    expect(clockLabel(-150, 1950)).toBe('Time’s up · 2 min over');
    expect(clockLabel(null, 130)).toBe('2 min so far');
  });
  it('announces five minutes left and time up once each', () => {
    expect(timerCue(30, 1499, 1500)).toBe('five');
    expect(timerCue(30, 1500, 1501)).toBeNull();
    expect(timerCue(30, 1799, 1800)).toBe('up');
    expect(timerCue(30, 1800, 1801)).toBeNull();
    // Skipping past both at once (a sleeping laptop) says time's up.
    expect(timerCue(30, 100, 2000)).toBe('up');
    expect(timerCue(null, 1, 99999)).toBeNull();
  });
  it('says how long in words', () => {
    expect(minutes(30)).toBe('under a minute');
    expect(minutes(65)).toBe('1 min');
    expect(minutes(3900)).toBe('1 hr 5 min');
    expect(minutes(3600)).toBe('1 hr');
  });
  it('counts words', () => {
    expect(countWords('')).toBe(0);
    expect(countWords('Homer’s “grey-eyed” Athena, 2 times.')).toBe(5);
  });
});

const att = (id: string, updatedAt: number, extra: Partial<Attempt> = {}): Attempt => ({
  id,
  question: `Q ${id}`,
  limit: 30,
  used: 600,
  text: 'Some words here',
  startedAt: updatedAt,
  updatedAt,
  ...extra,
});

describe('attempts', () => {
  it('adds, replaces and deletes attempts, newest first', () => {
    let p = putAttempt(NO_PRACTICE, att('a', 1), 10);
    p = putAttempt(p, att('b', 2), 11);
    p = putAttempt(p, att('a', 1, { text: 'changed', updatedAt: 3 }), 12);
    expect(p.attempts.map((a) => a.id)).toEqual(['b', 'a']);
    expect(p.attempts[1].text).toBe('changed');
    p = removeAttempt(p, 'b', 20);
    expect(p.attempts.map((a) => a.id)).toEqual(['a']);
    expect(p.gone).toEqual({ b: 20 });
    expect(p.updatedAt).toBe(20);
  });
  it('merges attempt by attempt, keeping both sides and the newer copy of each', () => {
    const mine = { updatedAt: 50, attempts: [att('a', 10), att('b', 40, { text: 'mine' })], gone: {} };
    const theirs = { updatedAt: 30, attempts: [att('b', 20, { text: 'theirs' }), att('c', 30)], gone: {} };
    const m = mergePractice(mine, theirs);
    expect(m.attempts.map((a) => a.id).sort()).toEqual(['a', 'b', 'c']);
    expect(m.attempts.find((a) => a.id === 'b')!.text).toBe('mine');
    expect(m.updatedAt).toBe(50);
    expect(samePractice(m, mergePractice(theirs, mine))).toBe(true);
    expect(samePractice(m, tidyPractice(mine))).toBe(false);
  });
  it('lets a deletion beat older copies, but not an edit made after it', () => {
    const mine = { updatedAt: 50, attempts: [att('b', 40)], gone: { a: 45 } };
    const theirs = { updatedAt: 30, attempts: [att('a', 30), att('b', 30)], gone: { b: 35 } };
    const m = mergePractice(mine, theirs);
    expect(m.attempts.map((a) => a.id)).toEqual(['b']);
    expect(m.gone).toEqual({ a: 45, b: 35 });
  });
  it('tidies stored records', () => {
    expect(tidyPractice(undefined)).toEqual({ updatedAt: 0, attempts: [], gone: {} });
    const p = tidyPractice({ updatedAt: 5, attempts: [{ id: 'x', limit: null, text: 3, feedback: { band: 'nope' } }, { no: 'id' }], gone: { y: 'bad' } });
    expect(p.attempts).toHaveLength(1);
    expect(p.attempts[0]).toMatchObject({ id: 'x', limit: null, text: '3' });
    expect(p.attempts[0].feedback).toBeUndefined();
    expect(p.gone).toEqual({});
  });
});

describe('feedback', () => {
  const essay = 'Homer shows that “the gods are watching” and the suitors ignore every warning.';
  const book = (q: string) => /rosy-fingered dawn appeared/i.test(q);
  const reply = {
    band: 'clear',
    why: 'A relevant argument.',
    aos: [
      { ao: 'AO1', comment: 'You quote “the gods are watching” well.' },
      { ao: 'AO2', comment: 'Look at “rosy-fingered Dawn appeared” too.' },
      { ao: 'AO3', comment: 'Homer wrote “in the age of heroes and kings” about it.' },
    ],
    strengths: ['Clear line of argument.', 'Good use of ‘the suitors ignore every warning’.', 'A third one.'],
    nextSteps: ['Say more about form.', 'Add context.'],
  };
  it('reads the reply and leaves out quotations in neither the essay nor the book', () => {
    const f = parseFeedback(reply, essay, book, 99);
    expect(f.band).toBe('clear');
    expect(f.aos.AO1).toContain('“the gods are watching”');
    expect(f.aos.AO2).toContain('“rosy-fingered Dawn appeared”');
    expect(f.aos.AO3).not.toContain('age of heroes');
    expect(f.aos.AO3).toContain('left out');
    expect(f.strengths).toHaveLength(2);
    expect(f.strengths[1]).toContain('‘the suitors ignore every warning’');
    expect(f.dropped).toBe(1);
    expect(f.at).toBe(99);
  });
  it('refuses a reply without a band in words', () => {
    expect(() => parseFeedback({ band: 'A*' }, essay, book)).toThrow(/unexpected shape/);
  });
  it('leaves short quotations and apostrophes alone', () => {
    expect(checkQuotes('Your word “dark” works; don’t stop.', '', () => false)).toEqual({ text: 'Your word “dark” works; don’t stop.', dropped: 0 });
  });
});

describe('export', () => {
  const a = att('a', Date.UTC(2026, 11, 14), {
    used: 1700,
    question: 'How does Homer present Telemachus?',
    text: 'He grows up.',
    issues: [{ text: 'grey eyed goddess', status: 'close', wording: 'grey-eyed goddess Athena' }],
    feedback: {
      band: 'clear',
      why: 'Relevant.',
      aos: { AO1: 'Good.', AO2: 'Some.', AO3: '' },
      strengths: ['One.', 'Two.'],
      nextSteps: ['Three.', 'Four.'],
      dropped: 0,
      at: 1,
    },
  });
  const book = { title: 'The Odyssey', author: 'Homer' };
  it('writes Markdown and text with question, time, words and feedback', () => {
    const md = attemptMarkdown(a, book);
    expect(md).toContain('# Practice answer: The Odyssey');
    expect(md).toContain('**Time taken:** 28 min of 30 min');
    expect(md).toContain('**Words:** 3');
    expect(md).toContain('**Band:** Clear.');
    expect(md).toContain('the book has “grey-eyed goddess Athena”');
    expect(md).not.toContain('AO3');
    const txt = attemptText({ ...a, limit: null, feedback: undefined }, book);
    expect(txt).toContain('Time taken: 28 min (untimed)');
    expect(txt).not.toContain('**');
    expect(attemptFileName(a, book, 'md')).toBe('Practice answer - The Odyssey - 2026-12-14.md');
  });
});
