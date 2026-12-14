import { describe, expect, it } from 'vitest';
import {
  addedLabel,
  earlierTitle,
  changesChapters,
  changesOnly,
  sameParagraphs,
  diffSeq,
  diffVersions,
  flatten,
  normalise,
  similarity,
  summary,
  withWordChanges,
  wordDiff,
  type Run,
} from '../versions';

/** Apply an edit script to check it really turns a into b. */
function apply(a: string[], b: string[], runs: Run[]): string[] {
  const out: string[] = [];
  for (const r of runs) {
    if (r.op === 'same') {
      for (let k = 0; k < r.n; k++) expect(a[r.a + k]).toBe(b[r.b + k]);
      out.push(...a.slice(r.a, r.a + r.n));
    } else if (r.op === 'ins') out.push(...b.slice(r.b, r.b + r.n));
  }
  return out;
}
const kept = (runs: Run[]) => runs.filter((r) => r.op === 'same').reduce((n, r) => n + r.n, 0);

describe('the edit script', () => {
  it('finds the longest common run of items', () => {
    const a = 'a b c a b b a'.split(' ');
    const b = 'c b a b a c'.split(' ');
    const runs = diffSeq(a, b);
    expect(apply(a, b, runs)).toEqual(b);
    expect(kept(runs)).toBe(4);
  });

  it('handles empty sides and identical lists', () => {
    expect(diffSeq([], [])).toEqual([]);
    expect(diffSeq(['x'], [])).toEqual([{ op: 'del', a: 0, b: 0, n: 1 }]);
    expect(diffSeq([], ['x', 'y'])).toEqual([{ op: 'ins', a: 0, b: 0, n: 2 }]);
    expect(diffSeq(['x', 'y'], ['x', 'y'])).toEqual([{ op: 'same', a: 0, b: 0, n: 2 }]);
  });

  it('stays right on large inputs, using unique items as anchors', () => {
    const a = Array.from({ length: 3000 }, (_, i) => `para ${i}`);
    const b = [...a];
    b.splice(2500, 3, 'new one', 'new two');
    b.splice(1200, 0, 'inserted');
    b.splice(10, 1);
    b[700] = 'edited';
    const t = performance.now();
    const runs = diffSeq(a, b);
    expect(performance.now() - t).toBeLessThan(500);
    expect(apply(a, b, runs)).toEqual(b);
    expect(kept(runs)).toBe(3000 - 3 - 1 - 1);
  });
});

describe('comparing two versions of a document', () => {
  const v1 = [
    'Terms of service',
    'You must be 18 or over to use the service.',
    'We may change these terms at any time by posting a notice on our website.',
    'Payments are due within 30 days of the invoice date.',
    'This agreement is governed by the law of England and Wales.',
  ];
  const v2 = [
    'Terms of service',
    'You must be 18 or over to use the service.',
    'We may change these terms at any time by emailing you at least 14 days before.',
    'Payments are due within 30 days of the invoice date.',
    'Late payments carry interest at 4% a year above the base rate.',
    'This agreement is governed by the law of Scotland.',
  ];

  it('finds changed, added and removed paragraphs', () => {
    const d = withWordChanges(diffVersions(v1, v2), v1, v2);
    expect(d.counts).toEqual({ added: 1, removed: 0, changed: 2, same: 3 });
    expect(d.items.map((c) => c.kind)).toEqual(['same', 'same', 'changed', 'same', 'added', 'changed']);
    const terms = d.items[2];
    expect(terms.kind === 'changed' && terms.parts).toEqual([
      { kind: 'same', text: 'We may change these terms at any time by' },
      { kind: 'del', text: 'posting a notice on our website.' },
      { kind: 'ins', text: 'emailing you at least 14 days before.' },
    ]);
    expect(summary(d.counts)).toBe('2 paragraphs changed and 1 added.');
  });

  it('shows a rewritten paragraph as removed and added, not changed', () => {
    const d = diffVersions(['The cat sat on the mat.'], ['Completely different wording here today.']);
    expect(d.items.map((c) => c.kind)).toEqual(['removed', 'added']);
    expect(summary(d.counts)).toBe('1 paragraph added and 1 removed.');
  });

  it('pairs each edited paragraph with its own new version, in order', () => {
    const a = ['Alpha beta gamma delta epsilon.', 'One two three four five six.', 'Red orange yellow green blue.'];
    const b = ['One two three four five seven.', 'Red orange yellow green indigo.', 'A brand new paragraph about something else.'];
    const d = diffVersions(a, b);
    expect(d.items).toMatchObject([
      { kind: 'removed', a: 0 },
      { kind: 'changed', a: 1, b: 0 },
      { kind: 'changed', a: 2, b: 1 },
      { kind: 'added', b: 2 },
    ]);
  });

  it('ignores curly quotes, dashes and spacing', () => {
    expect(normalise('“It’s  here” — she said')).toBe(`"It's here" - she said`);
    const d = diffVersions(['“It’s here,” she said.'], ['"It\'s here,"  she said.']);
    expect(d.counts).toEqual({ added: 0, removed: 0, changed: 0, same: 1 });
    expect(summary(d.counts)).toBe('No changes: the two versions have the same text.');
  });

  it('measures how alike paragraphs are', () => {
    expect(similarity('The cat sat.', 'the CAT sat')).toBe(1);
    expect(similarity('a b c d', 'a b x y')).toBe(0.5);
    expect(similarity('', '')).toBe(1);
    expect(similarity('a', '')).toBe(0);
  });

  it('marks word changes inside a paragraph', () => {
    expect(wordDiff('Pay within 30 days.', 'Pay within 14 days.')).toEqual([
      { kind: 'same', text: 'Pay within' },
      { kind: 'del', text: '30' },
      { kind: 'ins', text: '14' },
      { kind: 'same', text: 'days.' },
    ]);
  });

  it('is quick on a 2,000-paragraph document', () => {
    const para = (i: number) => `Clause ${i}. The supplier shall provide the services described in schedule ${i % 7} with reasonable skill and care.`;
    const a = Array.from({ length: 2000 }, (_, i) => para(i));
    const b = [...a];
    for (let i = 50; i < 2000; i += 97) b[i] = b[i].replace('reasonable', 'all reasonable');
    b.splice(1000, 0, 'A new clause about data protection and the handling of personal information.');
    b.splice(300, 2);
    const t = performance.now();
    const d = withWordChanges(diffVersions(a, b), a, b);
    expect(performance.now() - t).toBeLessThan(1500);
    expect(d.counts.changed).toBe(21);
    expect(d.counts.added).toBe(1);
    expect(d.counts.removed).toBe(2);
  });

  it('copes with two unrelated large documents', () => {
    const a = Array.from({ length: 2500 }, (_, i) => `Old paragraph number ${i} with some words.`);
    const b = Array.from({ length: 2500 }, (_, i) => `Fresh text ${i * 3} entirely unlike the other.`);
    const t = performance.now();
    const d = diffVersions(a, b);
    expect(performance.now() - t).toBeLessThan(3000);
    expect(d.counts.same).toBe(0);
    expect(d.counts.added + d.counts.changed).toBe(2500);
  });
});

describe('reading the changes', () => {
  it('lists paragraphs in reader order and makes a chapter for each change', () => {
    const older = {
      chapters: [
        { title: 'One', paras: [{ text: 'Keep this.' }, { text: 'Pay within 30 days.' }] },
        { title: 'Two', paras: [{ text: 'Old clause.' }] },
      ],
    };
    const newer = {
      chapters: [
        { title: 'One', paras: [{ text: 'Keep this.' }, { text: 'Pay within 14 days.' }] },
        { title: 'Two', paras: [{ text: 'A completely new clause here.' }] },
      ],
    };
    const a = flatten(older.chapters);
    const b = flatten(newer.chapters);
    expect(b).toEqual({ texts: ['Keep this.', 'Pay within 14 days.', 'A completely new clause here.'], chapter: [0, 0, 1] });
    const d = diffVersions(a.texts, b.texts);
    expect(changesOnly(d).map((c) => c.kind)).toEqual(['changed', 'removed', 'added']);
    const chapters = changesChapters(d, a.texts, b.texts, (c) => newer.chapters[c.kind === 'removed' ? a.chapter[c.a] : b.chapter[c.b]].title);
    expect(chapters).toEqual([
      { title: 'Change 1 of 3: changed, One', paras: [{ text: 'Pay within 14 days.' }, { text: 'Taken out: 30' }] },
      { title: 'Change 2 of 3: removed, Two', paras: [{ text: 'Removed: Old clause.' }] },
      { title: 'Change 3 of 3: added, Two', paras: [{ text: 'A completely new clause here.' }] },
    ]);
  });
});

describe('telling a revised version from the same text', () => {
  it('counts only quote, dash and spacing differences as the same', () => {
    const one = [{ title: 'A', paras: [{ text: '“Hello,”  she said.' }, { text: 'Pay within 30 days.' }] }];
    expect(sameParagraphs(one, [{ title: 'B', paras: [{ text: '"Hello," she said.' }, { text: 'Pay within 30 days.' }] }])).toBe(true);
    expect(sameParagraphs(one, [{ title: 'A', paras: [{ text: '“Hello,” she said.' }, { text: 'Pay within 14 days.' }] }])).toBe(false);
    expect(sameParagraphs(one, [{ title: 'A', paras: [{ text: '“Hello,” she said.' }] }])).toBe(false);
  });
});

describe('keeping both versions', () => {
  it('names the older copy so the two can be told apart', () => {
    expect(earlierTitle('Services Agreement', ['Services Agreement'])).toBe('Services Agreement (earlier version)');
    expect(earlierTitle('Services Agreement', ['Services Agreement', 'Services Agreement (earlier version)'])).toBe('Services Agreement (earlier version 2)');
    // Keeping both again from a renamed copy doesn't pile up brackets.
    expect(earlierTitle('Services Agreement (earlier version)', ['Services Agreement (earlier version)'])).toBe('Services Agreement (earlier version 2)');
  });

  it('dates each version, with the time when two were added the same day', () => {
    const a = new Date(2026, 11, 14, 9, 5).getTime();
    const b = new Date(2026, 11, 14, 16, 30).getTime();
    const c = new Date(2026, 10, 2, 12, 0).getTime();
    expect(addedLabel(c, [a])).toBe('added 2 November 2026');
    expect(addedLabel(a, [b])).toBe('added 14 December 2026, 09:05');
    expect(addedLabel(b, [a, c])).toBe('added 14 December 2026, 16:30');
    expect(addedLabel(a, [a])).toBe('added 14 December 2026');
  });
});
