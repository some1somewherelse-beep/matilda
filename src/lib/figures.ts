import type { Tokenized } from './rsvp';
import { wordIndexAt } from './search';

/** Key figures in reports and board papers: money, percentages, dates and periods, and counts with a unit. */
export type FigureKind = 'money' | 'percent' | 'date' | 'quantity';

/** The filter chips in the drawer's Figures tab: one for every kind. */
export const FIGURE_FILTERS: { id: 'all' | FigureKind; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'money', label: 'Money' },
  { id: 'percent', label: 'Percentages' },
  { id: 'date', label: 'Dates' },
  { id: 'quantity', label: 'Counts' },
];

export interface FigureSpan {
  kind: FigureKind;
  start: number;
  end: number;
  text: string;
}

export interface Figure {
  kind: FigureKind;
  /** The figure as written ("£4.2m", "12 March 2026"). */
  text: string;
  chapter: number;
  /** Token index of the figure's first word, for jumping there. */
  index: number;
  page?: string;
  /** The sentence around the figure, split so the figure can be marked. */
  before: string;
  after: string;
}

// A number: 12, 1,250, 3.5 (not the middle of 3.2.1 or of a longer run of digits).
const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?![.,]?\d)`;
// A minus sign written straight before a number: −2.1%, -0.5 per cent, $-3bn.
const SIGN = String.raw`(?:[-−](?=\d))?`;
// An accounting negative in brackets: £(2.3)m.
const BRACKETED = String.raw`\(${NUM}\)`;
const RANGE = String.raw`(?:\s?(?:[-–]|to)\s?[£$€¥]?${SIGN}${NUM})?`;
const NOT_YEAR = String.raw`(?!(?:19|20)\d{2}\b)`;
const SCALE = String.raw`(?:\s?(?:thousand|million|billion|trillion|mn|bn|tn)\b|(?:k|m|bn)\b)`;
const CODES = 'GBP|USD|EUR|JPY|CHF|AUD|CAD|CNY|INR';
const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec';
// Words that count something in a report. Lower case only, so a numbered heading ("5.3 Staff costs") isn't a count.
const UNITS = [
  'staff',
  'employees?',
  'people',
  'persons?',
  'customers?',
  'clients?',
  'users?',
  'members?',
  'patients?',
  'pupils?',
  'students?',
  'visitors?',
  'households?',
  'homes?',
  'houses?',
  'properties',
  'sites?',
  'stores?',
  'shops?',
  'branches',
  'offices?',
  'beds?',
  'schools?',
  'hospitals?',
  'vehicles?',
  'passengers?',
  'jobs?',
  'roles?',
  'posts?',
  'FTEs?',
  'units?',
  'items?',
  'orders?',
  'calls?',
  'complaints?',
  'cases?',
  'incidents?',
  'applications?',
  'contracts?',
  'suppliers?',
  'projects?',
  'countries',
  'markets?',
  'products?',
  'transactions?',
  'accounts?',
  'subscribers?',
  'downloads?',
  'visits?',
  'meals?',
  'tonnes?',
  'tons?',
  'kg',
  'kilograms?',
  'litres?',
  'liters?',
  'km',
  'kilometres?',
  'kilometers?',
  'miles?',
  'metres?',
  'meters?',
  'sq ft',
  'square (?:metres|meters|feet|miles|kilometres)',
  'acres?',
  'hectares?',
  'MW',
  'GW',
  'kW',
  'kWh',
  'MWh',
  'GWh',
  'TWh',
  'MB',
  'GB',
  'TB',
  'hours?',
  'hrs',
  'minutes?',
  'mins',
  'days?',
  'weeks?',
  'months?',
  'years?',
].join('|');

// Each pattern in order of preference when two overlap at the same place.
const PATTERNS: [FigureKind, RegExp][] = [
  // £4.2m, $1,200, €3bn, ¥500 million, US$20m, £5–7m
  // −£1.5m, $-3bn, £(2.3)m
  ['money', new RegExp(String.raw`(?<![\w.])(?:[-−](?=(?:US|A|C|NZ|HK)?[£$€¥]))?(?:US|A|C|NZ|HK)?[£$€¥](?:${SIGN}${NUM}${RANGE}|${BRACKETED})${SCALE}?`, 'g')],
  // GBP 4m, USD1.2bn, GBP (4)m
  ['money', new RegExp(String.raw`\b(?:${CODES})\s?(?:${SIGN}${NUM}${RANGE}|${BRACKETED})${SCALE}?`, 'g')],
  // 4m GBP, 300 million euros, 50 pence
  [
    'money',
    new RegExp(String.raw`(?<![\w.,])${SIGN}${NUM}${RANGE}${SCALE}?\s?(?:(?:${CODES})\b|(?:pounds?|dollars?|euros?|pence|yen)\b(?: sterling\b)?)`, 'g'),
  ],
  // 12%, 4.5 per cent, 3 percentage points, 2pp, 25 bps, 5 to 7 per cent
  ['percent', new RegExp(String.raw`(?<![\w.,])${SIGN}${NUM}${RANGE}\s?(?:%|(?:per\s?cent|percent|percentage points?|pp|ppts?|bps|basis points?)\b)`, 'g')],
  // 12 March 2026, 1st of May, 3 Dec. 2025
  ['date', new RegExp(String.raw`(?<![\w.,])\d{1,2}(?:st|nd|rd|th)?\s(?:of\s)?(?:${MONTHS})\b\.?(?:,?\s(?:19|20)\d{2}\b)?`, 'g')],
  // March 12, 2026
  ['date', new RegExp(String.raw`\b(?:${MONTHS})\.?\s\d{1,2}(?:st|nd|rd|th)?,?\s(?:19|20)\d{2}\b`, 'g')],
  // March 2026
  ['date', new RegExp(String.raw`\b(?:${MONTHS})\.?\s(?:19|20)\d{2}\b`, 'g')],
  // Q3 2026, Q3 FY26, Q1
  ['date', new RegExp(String.raw`\bQ[1-4](?:\s?(?:FY\s?'?\d{2}(?:\d{2})?|'\d{2}|(?:19|20)\d{2}))?\b`, 'g')],
  // H1 2025, H2 FY26
  ['date', new RegExp(String.raw`\bH[12]\s?(?:FY\s?)?(?:'\d{2}|(?:19|20)\d{2}|\d{2})\b`, 'g')],
  // FY26, FY2025/26, FY 2026
  ['date', new RegExp(String.raw`\bFY\s?'?(?:(?:19|20)\d{2}(?:[/–-](?:\d{2}|(?:19|20)\d{2}))?|\d{2}(?:[/–-]\d{2})?)\b`, 'g')],
  // the third quarter of 2026
  ['date', new RegExp(String.raw`\b(?:first|second|third|fourth|final|last) (?:quarter|half) of (?:19|20)\d{2}\b`, 'g')],
  // 2025/26, 2025–26 (a financial or academic year)
  ['date', new RegExp(String.raw`(?<![\w./–-])(?:19|20)\d{2}[/–](?:\d{2}|(?:19|20)\d{2})(?![\w/–-])`, 'g')],
  // 12/03/2026, 2026-03-12
  ['date', new RegExp(String.raw`(?<![\w./-])(?:\d{1,2}/\d{1,2}/(?:\d{4}|\d{2})|(?:19|20)\d{2}-\d{2}-\d{2})(?![\w/-])`, 'g')],
  // 7 in 10 customers, 1 out of 4 staff, 3 in 5
  [
    'quantity',
    new RegExp(String.raw`(?<![\w.,£$€¥/])${NUM}\s(?:in|out of)\s${NOT_YEAR}${NUM}(?:\s(?:thousand|million|billion))?(?:[\s-]?(?:${UNITS})(?![\w]))?`, 'g'),
  ],
  // (rose) from 1,180 to 1,240
  ['quantity', new RegExp(String.raw`(?<=\b[Ff]rom\s)${NOT_YEAR}${NUM}\sto\s${NOT_YEAR}${NUM}(?![\w%]|\s(?:of\s)?(?:${MONTHS})\b)`, 'g')],
  // 2,400 staff, 1.2 million customers, 350 MW, a 12-month pilot, −40 staff
  ['quantity', new RegExp(String.raw`(?<![\w.,£$€¥/])${SIGN}${NUM}${RANGE}(?:\s(?:thousand|million|billion)|k|m|bn)?[\s-]?(?:${UNITS})(?![\w])`, 'g')],
];

// Numbers that label something rather than measure it: "clause 4", "section 3.2", "page 12".
const LABEL =
  /\b(?:clause|section|sections|paragraph|para|article|item|note|notes|page|pages|p|pp|chapter|figure|fig|table|appendix|annex|schedule|rule|regulation|line|lines|no|number|ref|version|v|tel|phone|telephone|mobile|fax|room|box|step|stage|part|book|books|act|scene|canto|verse|vol|volume|issue|episode|letter|psalm|question|year|level|grade|phase|tier|band|option)\.?\s*$/i;
// Part of a phone number or a longer run of figures ("020 7946 0958").
const RUN = /(?:\d[\s-]|\+)$/;

/** Every figure in a piece of text, in order, without overlaps. */
export function findFigures(text: string): FigureSpan[] {
  const found: (FigureSpan & { rank: number })[] = [];
  PATTERNS.forEach(([kind, re], rank) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (!m[0]) {
        re.lastIndex++;
        continue;
      }
      const raw = m[0].replace(/\s+$/, '');
      const start = m.index;
      const pre = text.slice(Math.max(0, start - 24), start);
      if (/^\d/.test(raw) && ((kind !== 'date' && LABEL.test(pre)) || RUN.test(pre))) continue;
      // A phone number written with spaces: 0800 123 4567.
      if (/^0\d/.test(raw) && kind !== 'date') continue;
      // "15 in 10 minutes" isn't a share: leave it to "10 minutes".
      const share = /^([\d,.]+) (?:in|out of) ([\d,.]+)/.exec(raw);
      if (share && parseFloat(share[1].replace(/,/g, '')) > parseFloat(share[2].replace(/,/g, ''))) continue;
      found.push({ kind, start, end: start + raw.length, text: raw, rank });
    }
  });
  found.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start) || a.rank - b.rank);
  const out: FigureSpan[] = [];
  let reach = -1;
  for (const f of found) {
    if (f.start < reach) continue;
    out.push({ kind: f.kind, start: f.start, end: f.end, text: f.text });
    reach = f.end;
  }
  return out;
}

// Full stops that don't end a sentence.
const NOT_END =
  /(?:\b(?:Mr|Mrs|Ms|Dr|St|Prof|No|Nos|Co|Ltd|Inc|approx|c|ca|vs|etc|e\.g|i\.e|cf|p|pp|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)|\b[A-Z])\.$/;
const flat = (s: string) => s.replace(/\s+/g, ' ');

/** The sentence a span of text sits in, cut to a readable length around it. */
export function sentenceAround(text: string, start: number, end: number, room = 160): { before: string; after: string } {
  let from = 0;
  const stop = /[.!?…]["'’”)\]]*\s+/g;
  let m: RegExpExecArray | null;
  while ((m = stop.exec(text)) && m.index + m[0].length <= start) {
    if (!NOT_END.test(text.slice(Math.max(0, m.index - 6), m.index + 1))) from = m.index + m[0].length;
  }
  let to = text.length;
  const ahead = /[.!?…]["'’”)\]]*(?=\s|$)/g;
  ahead.lastIndex = end;
  while ((m = ahead.exec(text))) {
    if (!NOT_END.test(text.slice(Math.max(0, m.index - 6), m.index + 1))) {
      to = m.index + m[0].length;
      break;
    }
  }
  let before = flat(text.slice(from, start)).replace(/^\s+/, '');
  let after = flat(text.slice(end, to)).replace(/\s+$/, '');
  if (before.length > room) before = '…' + before.slice(-room).replace(/^\S*\s/, '');
  if (after.length > room) after = after.slice(0, room).replace(/\s\S*$/, '') + '…';
  return { before, after };
}

const cache = new WeakMap<Tokenized, Figure[]>();

/** Every figure in a book, in reading order, with its sentence, chapter, page and token index. Headings are left out. */
export function figuresOf(tk: Tokenized): Figure[] {
  const hit = cache.get(tk);
  if (hit) return hit;
  const out: Figure[] = [];
  tk.paras.forEach((p, pi) => {
    if (p.heading || !/\d/.test(p.text)) return;
    for (const f of findFigures(p.text)) {
      const index = tk.paraStart[pi] + Math.max(0, wordIndexAt(p.text, f.start));
      out.push({
        kind: f.kind,
        text: flat(f.text),
        chapter: p.chapter,
        index,
        page: tk.tokens[index]?.page ?? p.page,
        ...sentenceAround(p.text, f.start, f.end),
      });
    }
  });
  cache.set(tk, out);
  return out;
}

/** One cell: on one line, and in quotes when it has a double quote, as Excel and Sheets expect. */
const cell = (s: string) => {
  const t = s.replace(/[\t\r\n]+/g, ' ').trim();
  return t.includes('"') ? `"${t.replace(/"/g, '""')}"` : t;
};

/**
 * Section, page, figure and sentence as tab-separated text, with a heading row, ready to paste into a spreadsheet.
 * The figure's minus sign is a hyphen, so a spreadsheet reads −2.1% as a negative number.
 */
export function figuresTable(figs: Figure[], section: (chapter: number) => string): string {
  const rows = [
    ['Section', 'Page', 'Figure', 'Sentence'],
    ...figs.map((f) => [section(f.chapter), f.page ?? '', f.text.replace(/−/g, '-'), `${f.before}${f.text}${f.after}`]),
  ];
  return rows.map((r) => r.map(cell).join('\t')).join('\n') + '\n';
}
