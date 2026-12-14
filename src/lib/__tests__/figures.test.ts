import { describe, expect, it } from 'vitest';
import { FIGURE_FILTERS, figuresOf, figuresTable, findFigures, sentenceAround } from '../figures';
import { tokenize } from '../rsvp';

const texts = (s: string) => findFigures(s).map((f) => f.text);
const kinds = (s: string) => findFigures(s).map((f) => `${f.kind}:${f.text}`);

describe('finding figures', () => {
  it('finds money with symbols, codes and scales', () => {
    expect(texts('Revenue was £4.2m, up from £3,900k, and costs were $1.2bn.')).toEqual(['£4.2m', '£3,900k', '$1.2bn']);
    expect(texts('We spent €300 million and ¥5bn last year.')).toEqual(['€300 million', '¥5bn']);
    expect(texts('A budget of GBP 4m, USD1.5 billion and 20m EUR.')).toEqual(['GBP 4m', 'USD1.5 billion', '20m EUR']);
    expect(texts('The fee is 50 pence, or 300 million pounds in all.')).toEqual(['50 pence', '300 million pounds']);
    expect(texts('A saving of £5–7m is expected.')).toEqual(['£5–7m']);
    expect(findFigures('£12').map((f) => f.kind)).toEqual(['money']);
  });

  it('finds percentages in every common form', () => {
    expect(texts('Margin rose 12% to 4.5 per cent, then 3 percentage points, 2pp and 25 bps.')).toEqual([
      '12%',
      '4.5 per cent',
      '3 percentage points',
      '2pp',
      '25 bps',
    ]);
    expect(texts('Between 5 to 7 percent of 1 basis point.')).toEqual(['5 to 7 percent', '1 basis point']);
    expect(findFigures('up 8%')[0].kind).toBe('percent');
  });

  it('finds dates and periods', () => {
    expect(kinds('The board met on 12 March 2026 and again in March 2026.')).toEqual(['date:12 March 2026', 'date:March 2026']);
    expect(texts('Results for Q3 2026, FY26 and H1 2025 are below; Q4 is next.')).toEqual(['Q3 2026', 'FY26', 'H1 2025', 'Q4']);
    expect(texts('The plan for 2025/26 starts on March 4, 2026, or 04/03/2026, or 2026-03-04.')).toEqual([
      '2025/26',
      'March 4, 2026',
      '04/03/2026',
      '2026-03-04',
    ]);
    expect(texts('Due by the 1st of May, FY2025/26 and the third quarter of 2026.')).toEqual(['1st of May', 'FY2025/26', 'third quarter of 2026']);
  });

  it('finds counts with a unit', () => {
    expect(kinds('We employ 2,400 staff across 35 sites and serve 1.2 million customers.')).toEqual([
      'quantity:2,400 staff',
      'quantity:35 sites',
      'quantity:1.2 million customers',
    ]);
    expect(texts('A 12-month pilot used 350 MW and 40 tonnes over 6 weeks.')).toEqual(['12-month', '350 MW', '40 tonnes', '6 weeks']);
  });

  it('leaves out bare years, clause numbers, phone numbers and headings numbers', () => {
    expect(texts('In 2025 the company grew. See clause 4.2 and section 12.')).toEqual([]);
    expect(texts('Call 020 7946 0958 or +44 20 7946 0958 for help.')).toEqual([]);
    expect(texts('Call 0800 123 4567 days a week.')).toEqual([]);
    expect(texts('5.3 Staff costs')).toEqual([]);
    expect(texts('Paragraph 3.2.1 says 3 days.')).toEqual(['3 days']);
    expect(texts('See page 12 of the report, and note 4 on the accounts.')).toEqual([]);
    expect(texts('The 1990s and 24/7 support.')).toEqual([]);
    expect(texts('In Book 9 calls on his father; Year 9 pupils.')).toEqual([]);
    expect(texts('The plan for the financial year 2025/26 and page 12 March 2026.')).toEqual(['2025/26', '12 March 2026']);
  });

  it('keeps the minus sign and reads accounting brackets as money', () => {
    expect(kinds('Costs fell by −2.1% and margins by -0.5 per cent, from −2 to −1%.')).toEqual(['percent:−2.1%', 'percent:-0.5 per cent', 'percent:−2 to −1%']);
    expect(kinds('The deficit narrowed to £(2.3)m, after −£1.5m, $-3bn and GBP (4)m.')).toEqual([
      'money:£(2.3)m',
      'money:−£1.5m',
      'money:$-3bn',
      'money:GBP (4)m',
    ]);
    expect(kinds('Net change: −40 staff.')).toEqual(['quantity:−40 staff']);
    // A hyphen after a word or number is not a minus sign.
    expect(texts('A 3-5% rise on pre-5% levels, 2025-26 and Covid-19 patients.')).toEqual(['3-5%', '5%', '19 patients']);
    expect(texts('Costs of £3m-£5m.')).toEqual(['£3m', '£5m']);
  });

  it('reads “7 in 10 customers” and “from 1,180 to 1,240” whole', () => {
    expect(kinds('Some 7 in 10 customers paid on time, 1 out of 4 staff left and 3 in 5 said yes.')).toEqual([
      'quantity:7 in 10 customers',
      'quantity:1 out of 4 staff',
      'quantity:3 in 5',
    ]);
    expect(kinds('Staff numbers rose from 1,180 to 1,240, and from 3 to 5 days.')).toEqual(['quantity:1,180 to 1,240', 'quantity:3 to 5 days']);
    expect(kinds('From 2019 to 2023 we met from 2 to 3 June, then 1 in 2026, and scored 15 in 10 minutes.')).toEqual(['date:3 June', 'quantity:10 minutes']);
  });

  it('prefers the longer figure when two overlap', () => {
    expect(kinds('£1.5m customers')).toEqual(['money:£1.5m']);
    expect(kinds('on 3 May 2026')).toEqual(['date:3 May 2026']);
  });
});

describe('the Figures tab', () => {
  it('has a filter chip for every kind of figure, counts included', () => {
    const kindsFound = findFigures('£4m, 5%, 3 May 2026 and 40 staff.').map((f) => f.kind);
    expect(FIGURE_FILTERS.map((f) => f.id)).toEqual(['all', ...kindsFound]);
    expect(FIGURE_FILTERS.at(-1)?.label).toBe('Counts');
  });
});

describe('the sentence around a figure', () => {
  it('finds the sentence and cuts long ones', () => {
    const text = 'First sentence here. Revenue rose to £4.2m in Q3. Next one.';
    const f = findFigures(text)[0];
    expect(sentenceAround(text, f.start, f.end)).toEqual({ before: 'Revenue rose to ', after: ' in Q3.' });
    const long = 'Word '.repeat(80) + '£5m ' + 'more '.repeat(80) + 'end.';
    const g = findFigures(long)[0];
    const s = sentenceAround(long, g.start, g.end);
    expect(s.before.startsWith('…')).toBe(true);
    expect(s.after.endsWith('…')).toBe(true);
    expect(s.before.length).toBeLessThan(170);
  });
  it('doesn’t end a sentence at an abbreviation', () => {
    const text = 'Costs fell, e.g. staff costs fell by 5%. Fine.';
    const f = findFigures(text)[0];
    expect(sentenceAround(text, f.start, f.end).before).toBe('Costs fell, e.g. staff costs fell by ');
  });
});

describe('figures in a book', () => {
  const tk = tokenize([
    {
      title: 'Summary',
      paras: [
        { text: 'Summary', heading: true },
        { text: 'Revenue was £4.2m in Q3 2026.', page: '2' },
      ],
    },
    { title: 'Costs', paras: [{ text: 'No figures here.' }, { text: 'Staff costs fell 5% to\n£1.1m.', page: '7' }] },
  ]);
  const figs = figuresOf(tk);
  it('gives each figure its chapter, page and token index', () => {
    expect(figs.map((f) => [f.text, f.chapter, f.page, tk.tokens[f.index].text])).toEqual([
      ['£4.2m', 0, '2', '£4.2m'],
      ['Q3 2026', 0, '2', 'Q3'],
      ['5%', 1, '7', '5%'],
      ['£1.1m', 1, '7', '£1.1m.'],
    ]);
    expect(figuresOf(tk)).toBe(figs);
  });
  it('copies as a tab-separated table', () => {
    const t = figuresTable(figs, (c) => ['Summary', 'Costs'][c]);
    const rows = t.trim().split('\n');
    expect(rows[0]).toBe('Section\tPage\tFigure\tSentence');
    expect(rows[1]).toBe('Summary\t2\t£4.2m\tRevenue was £4.2m in Q3 2026.');
    expect(rows[4]).toBe('Costs\t7\t£1.1m\tStaff costs fell 5% to £1.1m.');
  });

  it('quotes cells with double quotes, and copies a minus sign a spreadsheet can read', () => {
    const t = figuresTable(
      [
        { kind: 'money', text: '£1.25 million', chapter: 0, index: 0, before: '"We expect a strong year," said the director of ', after: '.' },
        { kind: 'percent', text: '−2.1%', chapter: 0, index: 0, page: '3', before: 'Costs fell by ', after: ' in "real" terms.' },
      ],
      () => 'The "Q3" review',
    );
    expect(t.trim().split('\n').slice(1)).toEqual([
      '"The ""Q3"" review"\t\t£1.25 million\t"""We expect a strong year,"" said the director of £1.25 million."',
      '"The ""Q3"" review"\t3\t-2.1%\t"Costs fell by −2.1% in ""real"" terms."',
    ]);
  });
});
