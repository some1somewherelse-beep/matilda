import type { Quote } from './types';

/** One paragraph of an essay plan: its point and the saved quotes that back it up, by quote id. */
export interface EssayPara {
  id: string;
  point: string;
  quoteIds: string[];
}

/**
 * An essay plan, kept under `essay:<id>`. Quotes are held by id only, so a plan never carries
 * the words of a book kept on this device only to the sync server.
 */
export interface EssayPlan {
  id: string;
  question: string;
  argument: string;
  paras: EssayPara[];
  /** The book the plan was started from, used to filter the quotes offered. */
  bookId?: string;
  createdAt: number;
  updatedAt: number;
}

const rid = () => Math.random().toString(36).slice(2, 10);

export function newPlan(id: string, bookId?: string, now = Date.now()): EssayPlan {
  return { id, question: '', argument: '', paras: [newPara()], ...(bookId ? { bookId } : {}), createdAt: now, updatedAt: now };
}

export const newPara = (point = ''): EssayPara => ({ id: rid(), point, quoteIds: [] });

/** Nothing typed and no quotes: not worth keeping. */
export const isEmptyPlan = (p: EssayPlan) => !p.question.trim() && !p.argument.trim() && p.paras.every((x) => !x.point.trim() && !x.quoteIds.length);

/** AI feedback on one paragraph, as "Check my argument" gives it by paragraph number. */
export interface ParaVerdict {
  n: number;
  verdict: 'supports' | 'partly' | 'off';
  comment: string;
}

/** Feedback held by paragraph id, with what each paragraph said when it was checked. */
export interface PlanFeedback {
  overall: string;
  /** The question and argument as checked. */
  argued: string;
  paras: Record<string, { verdict: ParaVerdict['verdict']; comment: string; was: string }>;
}

const paraKey = (x: EssayPara) => `${x.point.trim()}\u0000${x.quoteIds.join(',')}`;
const arguedKey = (p: EssayPlan) => `${p.question.trim()}\u0000${p.argument.trim()}`;

/** Tie feedback given by paragraph number to the paragraphs of the plan that was checked, so it moves with them. */
export function feedbackFor(checked: EssayPlan, result: { overall: string; paragraphs: ParaVerdict[] }): PlanFeedback {
  const paras: PlanFeedback['paras'] = {};
  for (const f of result.paragraphs) {
    const x = checked.paras[f.n - 1];
    if (x && !paras[x.id]) paras[x.id] = { verdict: f.verdict, comment: f.comment, was: paraKey(x) };
  }
  return { overall: result.overall, argued: arguedKey(checked), paras };
}

/** A paragraph's feedback, and whether the paragraph has changed since it was checked. */
export function paraFeedback(fb: PlanFeedback | undefined, x: EssayPara): { verdict: ParaVerdict['verdict']; comment: string; stale: boolean } | null {
  const f = fb?.paras[x.id];
  return f ? { verdict: f.verdict, comment: f.comment, stale: f.was !== paraKey(x) } : null;
}

/** The question or argument has changed since the plan was checked. */
export const overallStale = (fb: PlanFeedback, p: EssayPlan) => fb.argued !== arguedKey(p);

/** A short name for a plan: its question, else its argument, else "Untitled plan". */
export function planTitle(p: EssayPlan, max = 70): string {
  const t = (p.question.trim() || p.argument.trim() || 'Untitled plan').replace(/\s+/g, ' ');
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** Move an item one place up (-1) or down (1); out of range leaves the list as it was. */
export function moveItem<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (i < 0 || i >= list.length || j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

const withParas = (p: EssayPlan, paras: EssayPara[]): EssayPlan => ({ ...p, paras });
const mapPara = (p: EssayPlan, paraId: string, fn: (x: EssayPara) => EssayPara) =>
  withParas(
    p,
    p.paras.map((x) => (x.id === paraId ? fn(x) : x)),
  );

export const addPara = (p: EssayPlan, point = '') => withParas(p, [...p.paras, newPara(point)]);
export const removePara = (p: EssayPlan, paraId: string) =>
  withParas(
    p,
    p.paras.filter((x) => x.id !== paraId),
  );
export const movePara = (p: EssayPlan, paraId: string, by: -1 | 1) =>
  withParas(
    p,
    moveItem(
      p.paras,
      p.paras.findIndex((x) => x.id === paraId),
      by,
    ),
  );
export const setPoint = (p: EssayPlan, paraId: string, point: string) => mapPara(p, paraId, (x) => ({ ...x, point }));

/** Attach a quote to a paragraph; a quote already there is left where it is. */
export const attachQuote = (p: EssayPlan, paraId: string, quoteId: string) =>
  mapPara(p, paraId, (x) => (x.quoteIds.includes(quoteId) ? x : { ...x, quoteIds: [...x.quoteIds, quoteId] }));
export const detachQuote = (p: EssayPlan, paraId: string, quoteId: string) =>
  mapPara(p, paraId, (x) => ({ ...x, quoteIds: x.quoteIds.filter((q) => q !== quoteId) }));
export const moveQuote = (p: EssayPlan, paraId: string, quoteId: string, by: -1 | 1) =>
  mapPara(p, paraId, (x) => ({ ...x, quoteIds: moveItem(x.quoteIds, x.quoteIds.indexOf(quoteId), by) }));

/** Quotes a plan uses that are no longer in the notebook (deleted, or from a book kept on another device). */
export const missingQuotes = (p: EssayPlan, quotes: Quote[]) => {
  const have = new Set(quotes.map((q) => q.id));
  return p.paras.flatMap((x) => x.quoteIds).filter((id) => !have.has(id));
};

/** The quotes of the notebook that a plan uses, in plan order, without repeats. */
export function planQuotes(p: EssayPlan, quotes: Quote[]): Quote[] {
  const byId = new Map(quotes.map((q) => [q.id, q]));
  return [...new Set(p.paras.flatMap((x) => x.quoteIds))].map((id) => byId.get(id)).filter((q): q is Quote => !!q);
}

/* ---- Choosing quotes from the notebook ---- */

export interface QuoteFilter {
  book?: string;
  tag?: string;
  find?: string;
}

export function filterQuotes(quotes: Quote[], f: QuoteFilter): Quote[] {
  const needle = (f.find ?? '').trim().toLowerCase();
  return quotes
    .filter((q) => !f.book || q.bookId === f.book)
    .filter((q) => !f.tag || q.tags?.includes(f.tag))
    .filter((q) => !needle || [q.text, q.note, q.chapterTitle, q.bookTitle, ...(q.tags ?? [])].some((x) => x?.toLowerCase().includes(needle)));
}

/** Where a quote is: "The Odyssey, Book 1, p. 12, lines 505–512". */
export function quoteWhere(q: Quote, withBook = true): string {
  const lines = q.lines ? `${/[–-]/.test(q.lines) ? 'lines' : 'line'} ${q.lines}` : '';
  return [withBook ? q.bookTitle : '', q.chapterTitle, q.page ? `p. ${q.page}` : '', lines].filter(Boolean).join(', ');
}

/** The full reference: "Homer, The Odyssey, Book 1, p. 12, lines 505–512" (title in italics for Markdown). */
export function quoteReference(q: Quote, md = false): string {
  const title = md ? `*${q.bookTitle}*` : q.bookTitle;
  return [q.author, title, quoteWhere(q, false)].filter(Boolean).join(', ');
}

/** A quote in quotation marks with its reference. Quote marks inside become single ones. */
export function quoted(q: Quote, md = false): string {
  const text = q.text
    .replace(/\s*\n\s*/g, ' / ')
    .replace(/[“”]/g, (m) => (m === '“' ? '‘' : '’'))
    .trim();
  return `“${text}” (${quoteReference(q, md)})`;
}

/* ---- Export ---- */

/** The plan as Markdown: question, argument, then each paragraph's point with its quotes. */
export function planMarkdown(p: EssayPlan, quotes: Quote[]): string {
  const byId = new Map(quotes.map((q) => [q.id, q]));
  const out = [`# Essay plan`, ''];
  if (p.question.trim()) out.push(`**Question:** ${p.question.trim()}`, '');
  if (p.argument.trim()) out.push(`**Argument:** ${p.argument.trim()}`, '');
  p.paras.forEach((x, i) => {
    out.push(`## ${i + 1}. ${x.point.trim() || 'Paragraph'}`.trimEnd(), '');
    const qs = x.quoteIds.map((id) => byId.get(id)).filter((q): q is Quote => !!q);
    for (const q of qs) out.push(`- ${quoted(q, true)}`);
    if (qs.length) out.push('');
  });
  return out.join('\n').trimEnd() + '\n';
}

/** The plan as plain text, for pasting anywhere. */
export function planText(p: EssayPlan, quotes: Quote[]): string {
  const byId = new Map(quotes.map((q) => [q.id, q]));
  const out = ['Essay plan', ''];
  if (p.question.trim()) out.push(`Question: ${p.question.trim()}`, '');
  if (p.argument.trim()) out.push(`Argument: ${p.argument.trim()}`, '');
  p.paras.forEach((x, i) => {
    out.push(`${i + 1}. ${x.point.trim() || 'Paragraph'}`);
    for (const id of x.quoteIds) {
      const q = byId.get(id);
      if (q) out.push(`   - ${quoted(q)}`);
    }
    out.push('');
  });
  return out.join('\n').trimEnd() + '\n';
}

/** A file name for a plan: "Essay plan - How does Homer present hospitality.md". */
export function planFileName(p: EssayPlan, ext: 'md' | 'txt'): string {
  const base = planTitle(p, 60)
    .replace(/…$/, '')
    .replace(/[^\p{L}\p{N} ,'’-]+/gu, '')
    .trim();
  return `Essay plan${base && base !== 'Untitled plan' ? ` - ${base}` : ''}.${ext}`;
}

/** Keep a plan's shape sound after loading it from storage or sync. */
export function tidyPlan(v: unknown): EssayPlan | null {
  const p = v as Partial<EssayPlan> | null;
  if (!p || typeof p !== 'object' || typeof p.id !== 'string') return null;
  const paras = Array.isArray(p.paras)
    ? p.paras
        .filter((x) => x && typeof x === 'object')
        .map((x) => ({
          id: typeof x.id === 'string' ? x.id : rid(),
          point: String(x.point ?? ''),
          quoteIds: Array.isArray(x.quoteIds) ? x.quoteIds.map(String) : [],
        }))
    : [];
  return {
    id: p.id,
    question: String(p.question ?? ''),
    argument: String(p.argument ?? ''),
    paras,
    ...(p.bookId ? { bookId: String(p.bookId) } : {}),
    createdAt: Number(p.createdAt) || 0,
    updatedAt: Number(p.updatedAt) || 0,
  };
}
