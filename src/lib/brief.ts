import type { Brief } from './ai';
import type { Tokenized } from './rsvp';
import { matchQuote } from './locate';

/** A point of the briefing, with its quotation in the book's own words once it has matched word for word. */
export interface BriefPoint {
  text: string;
  quote?: string;
  /** Token index where the quotation starts, its chapter and printed page. */
  index?: number;
  chapter?: number;
  page?: string;
}

/** A briefing as it is shown and kept: quotations checked, section numbers turned into chapters. */
export interface Briefing {
  bottomLine: string;
  points: BriefPoint[];
  actions: { who: string; what: string; when: string }[];
  risks: BriefPoint[];
  read: { chapter: number; why: string }[];
  /** Written from section titles, summaries and openings rather than the full text. */
  outline: boolean;
  /** Quotations that couldn’t be found in the document, so were left out. */
  dropped: number;
  at: number;
}

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
// Models sometimes fill a field they were told to leave empty.
const unstated = (v: unknown) => {
  const t = s(v);
  return /^(n\/?a|none|not (stated|specified|given|mentioned)|unspecified|unknown|tbc|-|—)\.?$/i.test(t) ? '' : t;
};

/**
 * Check a briefing against the document: every quotation must match word for word (it is then kept in the
 * book's own words, with where it is), or it is left out and counted. Section numbers outside the document
 * are dropped, and each section is listed once.
 */
export function checkBrief(b: Partial<Brief>, tk: Tokenized, outline: boolean, at = Date.now()): Briefing {
  let dropped = 0;
  const check = (p: { text?: unknown; quote?: unknown }): BriefPoint | null => {
    const text = s(p?.text);
    if (!text) return null;
    const q = s(p?.quote).replace(/^[“"‘']+|[”"’']+$/g, '');
    if (!q) return { text };
    const m = matchQuote(tk, q);
    if (!m) {
      dropped++;
      return { text };
    }
    const t = tk.tokens[m.start];
    return { text, quote: m.text, index: m.start, chapter: t.chapter, page: t.page };
  };
  const points = (Array.isArray(b.points) ? b.points : [])
    .map(check)
    .filter((p): p is BriefPoint => !!p)
    .slice(0, 6);
  const risks = (Array.isArray(b.risks) ? b.risks : []).map(check).filter((p): p is BriefPoint => !!p);
  const actions = (Array.isArray(b.actions) ? b.actions : [])
    .map((a) => ({ who: unstated(a?.who), what: s(a?.what), when: unstated(a?.when) }))
    .filter((a) => a.what);
  const chapters = tk.chapterStart.length;
  const seen = new Set<number>();
  const read: Briefing['read'] = [];
  for (const r of Array.isArray(b.read) ? b.read : []) {
    const c = Math.round(Number(r?.section)) - 1;
    if (!Number.isFinite(c) || c < 0 || c >= chapters || seen.has(c)) continue;
    seen.add(c);
    read.push({ chapter: c, why: s(r?.why) });
  }
  return { bottomLine: s(b.bottomLine), points, actions, risks, read: read.slice(0, 6), outline, dropped, at };
}

/** Where a quotation is, as “Chapter title, p. 12”. */
export const whereOf = (p: BriefPoint, titles: string[]) =>
  [p.chapter !== undefined ? titles[p.chapter] : '', p.page ? `p. ${p.page}` : ''].filter(Boolean).join(', ');

/** The briefing as plain text, to paste into an email or notes. */
export function briefText(b: Briefing, book: { title: string; author?: string }, titles: string[], readingTime?: (chapter: number) => string): string {
  const out: string[] = [`Briefing: ${book.title}${book.author ? `, ${book.author}` : ''}`];
  if (b.outline) out.push('Based on section openings and summaries.');
  const quoted = (p: BriefPoint, indent: string) => {
    const where = whereOf(p, titles);
    return p.quote ? `\n${indent}“${p.quote}”${where ? ` (${where})` : ''}` : '';
  };
  if (b.bottomLine) out.push(`Bottom line\n${b.bottomLine}`);
  if (b.points.length) out.push(`Key points\n${b.points.map((p, i) => `${i + 1}. ${p.text}${quoted(p, '   ')}`).join('\n')}`);
  if (b.actions.length)
    out.push(
      `Decisions and actions\n${b.actions
        .map((a) => {
          const extra = [a.who && `who: ${a.who}`, a.when && `when: ${a.when}`].filter(Boolean);
          return `- ${a.what}${extra.length ? ` (${extra.join('; ')})` : ''}`;
        })
        .join('\n')}`,
    );
  if (b.risks.length) out.push(`Risks and caveats\n${b.risks.map((p) => `- ${p.text}${quoted(p, '  ')}`).join('\n')}`);
  if (b.read.length)
    out.push(
      `Read these sections\n${b.read
        .map((r) => {
          const time = readingTime?.(r.chapter);
          return `- ${titles[r.chapter] ?? `Section ${r.chapter + 1}`}${time ? ` (${time})` : ''}${r.why ? `: ${r.why}` : ''}`;
        })
        .join('\n')}`,
    );
  out.push('Written by AI from the document. Quotations checked against it word for word.');
  return out.join('\n\n');
}
