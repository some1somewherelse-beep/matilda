import { describe, expect, it } from 'vitest';
import { tokenize } from '../rsvp';
import { briefText, checkBrief } from '../brief';

const tk = tokenize([
  { title: 'Summary', paras: [{ text: 'Spending rose by a tenth in the year to March.', page: '3' }] },
  { title: 'Risks', paras: [{ text: 'The self-interest of suppliers could raise costs again.', page: '7' }] },
]);

describe('checkBrief', () => {
  it('keeps quotations that match word for word, in the book’s own words, and counts the rest', () => {
    const b = checkBrief(
      {
        bottomLine: ' Costs rose. They may rise again. ',
        points: [
          { text: 'Spending is up.', quote: '“spending rose by a tenth”' },
          { text: 'Made up.', quote: 'spending fell by a half' },
          { text: 'No quote here.', quote: '' },
          { text: '', quote: '' },
        ],
        risks: [{ text: 'Suppliers.', quote: 'self interest of suppliers' }],
        actions: [],
        read: [],
      },
      tk,
      false,
      1,
    );
    expect(b.bottomLine).toBe('Costs rose. They may rise again.');
    expect(b.points).toHaveLength(3);
    expect(b.points[0]).toMatchObject({ quote: 'Spending rose by a tenth', chapter: 0, page: '3' });
    expect(b.points[1]).toEqual({ text: 'Made up.' });
    expect(b.risks[0]).toMatchObject({ quote: 'self-interest of suppliers', chapter: 1, page: '7' });
    expect(b.dropped).toBe(1);
  });
  it('turns section numbers into chapters, once each, and drops ones outside the document', () => {
    const b = checkBrief(
      {
        read: [
          { section: 2, why: 'Risks.' },
          { section: 2, why: 'Again.' },
          { section: 9, why: 'No.' },
          { section: 0, why: 'No.' },
        ],
      },
      tk,
      true,
    );
    expect(b.read).toEqual([{ chapter: 1, why: 'Risks.' }]);
    expect(b.outline).toBe(true);
  });
  it('leaves out who and when that the document doesn’t state', () => {
    const b = checkBrief(
      {
        actions: [
          { who: 'Not stated', what: 'Review prices', when: 'N/A' },
          { who: 'Finance', what: '', when: '' },
        ],
      },
      tk,
      false,
    );
    expect(b.actions).toEqual([{ who: '', what: 'Review prices', when: '' }]);
  });
});

describe('briefText', () => {
  it('writes the briefing as plain text, leaving out empty parts', () => {
    const b = checkBrief(
      {
        bottomLine: 'Costs rose.',
        points: [{ text: 'Spending is up.', quote: 'spending rose by a tenth' }],
        actions: [{ who: 'Finance', what: 'Review prices', when: 'May' }],
        risks: [],
        read: [{ section: 2, why: 'The risks.' }],
      },
      tk,
      true,
    );
    const t = briefText(b, { title: 'Budget', author: 'Treasury' }, ['Summary', 'Risks'], () => '2 min');
    expect(t).toContain('Briefing: Budget, Treasury');
    expect(t).toContain('Based on section openings and summaries.');
    expect(t).toContain('1. Spending is up.\n   “Spending rose by a tenth” (Summary, p. 3)');
    expect(t).toContain('- Review prices (who: Finance; when: May)');
    expect(t).toContain('- Risks (2 min): The risks.');
    expect(t).not.toContain('Risks and caveats');
  });
});
