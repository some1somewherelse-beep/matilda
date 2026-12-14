import type { BookMeta, Edition, Progress, Quote, Settings, StoredBook } from './types';
import { divisions } from './lines';
import { allProgress, bookOfKey, getShelves, listBooks, listQuotes, listStamps, loadBook, saveBook, saveProgress, saveShelves, setStamp } from './storage';
import { getExams, getWantToRead, saveExams, saveWantToRead } from './storage';
import { getWords, saveWords } from './storage';
import { mergeWords, type WordList } from './words';
import { mergeShelves, type Shelves } from './shelves';
import { mergeWants, type WantList } from './wantToRead';
import { mergeExams, type ExamList } from './exams';
import { mergeTimelines, sameTimeline, type Timeline } from './timeline';
import { mergePeople, samePeople, type People } from './people';
import { mergePractice, samePractice, tidyPractice } from './practice';
import { get, keys, set } from 'idb-keyval';

/** "Homer, The Odyssey, Book 1: The Boy and the Goddess, p. 102" */
export function citation(q: Quote, style: 'plain' | 'md' = 'plain'): string {
  const title = style === 'md' ? `*${q.bookTitle}*` : q.bookTitle;
  return [q.author, title, q.chapterTitle, q.page ? `p. ${q.page}` : '', q.lines ? `lines ${q.lines}` : ''].filter(Boolean).join(', ');
}

export type CiteStyle = 'full' | 'mla' | 'harvard' | 'chicago';
export const CITE_STYLES: [CiteStyle, string][] = [
  ['full', 'Full reference'],
  ['mla', 'MLA'],
  ['harvard', 'Harvard'],
  ['chicago', 'Chicago footnote'],
];

/** The first author's surname: "Jane Austen" → "Austen", "Homer; trans. Emily Wilson" → "Homer". */
export function surname(author?: string): string {
  const first = (author ?? '')
    .split(/;|\band\b|&|,/)[0]
    .replace(/\(.*?\)/g, '')
    .trim();
  return first.split(/\s+/).filter(Boolean).at(-1) ?? '';
}

/** Where a verse quotation is: "1.25–30" in a numbered book (MLA style), else "lines 505–512". */
export function verseLocation(q: Pick<Quote, 'lines' | 'chapterTitle'>): string | undefined {
  if (!q.lines) return undefined;
  const d = divisions(q.chapterTitle);
  return d ? `${d}.${q.lines}` : `lines ${q.lines}`;
}

/** A quotation ready to paste into an essay, in the reader's citation style. */
export function citeAs(q: Quote, style: CiteStyle, edition?: Edition): string {
  const who = surname(q.author);
  const verse = verseLocation(q);
  switch (style) {
    case 'mla':
      // MLA in-text: (Austen 42), (Homer 1.25–30), (Homer, lines 505–12). Without an author, a short title stands in.
      if (verse && !verse.startsWith('lines')) return `“${q.text}” (${[who || q.bookTitle, verse].join(' ')})`;
      if (verse) return `“${q.text}” (${[who || q.bookTitle, verse].join(', ')})`;
      return `“${q.text}” (${[who || q.bookTitle, q.page].filter(Boolean).join(' ')})`;
    case 'harvard':
      return `“${q.text}” (${[who || q.bookTitle, edition?.year, verse ?? (q.page ? `p. ${q.page}` : '')].filter(Boolean).join(', ')})`;
    case 'chicago': {
      const facts = publication(edition, 'chicago');
      const head = [q.author, q.bookTitle].filter(Boolean).join(', ') + chicagoContributors(edition) + (facts ? ` (${facts})` : '');
      return `“${q.text}”\n${[head, verse ?? q.page].filter(Boolean).join(', ')}.`;
    }
    default:
      return `“${q.text}” (${citation(q)})`;
  }
}

// ---- Works cited: one entry per book, in the chosen style ----

/** What a reference list needs to know about a book. */
export interface BookRef {
  title: string;
  author?: string;
  edition?: Edition;
}

/** "Jane Austen" → "Austen, Jane"; names already written "Austen, Jane" are kept. */
function inverted(name: string): string {
  if (name.includes(',')) return name;
  const parts = name.trim().split(/\s+/);
  return parts.length < 2 ? name.trim() : `${parts.at(-1)}, ${parts.slice(0, -1).join(' ')}`;
}

/** "Jane Austen" → "Austen, J." */
function initialled(name: string): string {
  const [last, first] = inverted(name).split(/,\s*/);
  if (!first) return last;
  return `${last}, ${first
    .split(/[\s.]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + '.')
    .join('')}`;
}

function authorsOf(author?: string): string[] {
  return (author ?? '')
    .split(/;|\s+and\s+|\s*&\s*/)
    .map((a) => a.replace(/\(.*?\)/g, '').trim())
    .filter(Boolean);
}

/** "3" → "3rd ed." (MLA, Chicago) or "3rd edn" (Harvard); anything else as typed. */
function editionLabel(raw: string | undefined, style: CiteStyle): string {
  const t = raw?.trim();
  if (!t) return '';
  const n = t.match(/^(\d+)(st|nd|rd|th)?\.?$/i)?.[1];
  if (!n) return t;
  const v = Number(n);
  const suffix = v % 100 >= 11 && v % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][v % 10] ?? 'th');
  return `${v}${suffix} ${style === 'harvard' ? 'edn' : 'ed.'}`;
}

/** "New York: W. W. Norton, 2018" (Chicago) or "New York: W. W. Norton" (Harvard), from what is known. */
function publication(e: Edition | undefined, style: CiteStyle): string {
  if (!e) return '';
  const where = [e.place?.trim(), e.publisher?.trim()].filter(Boolean).join(': ');
  return style === 'harvard' ? where : [where, e.year?.trim()].filter(Boolean).join(', ');
}

function chicagoContributors(e?: Edition): string {
  return (e?.editor ? `, ed. ${e.editor.trim()}` : '') + (e?.translator ? `, trans. ${e.translator.trim()}` : '');
}

const end = (s: string) => (/[.?!]$/.test(s) ? s : s + '.');

/**
 * One reference list entry, in pieces so the title can be set in italics:
 * the text before the title, the title, and the text after it.
 */
export function referenceParts(b: BookRef, style: CiteStyle): [string, string, string] {
  const e = b.edition ?? {};
  const names = authorsOf(b.author);
  const ed = editionLabel(e.edition, style);
  if (style === 'harvard') {
    const who =
      names.length === 0 ? '' : names.length === 1 ? initialled(names[0]) : names.slice(0, -1).map(initialled).join(', ') + ' and ' + initialled(names.at(-1)!);
    const before = who ? `${who} (${e.year?.trim() || 'n.d.'}) ` : '';
    const after = [
      ed ? end(ed) : '',
      e.editor ? `Edited by ${end(e.editor.trim())}` : '',
      e.translator ? `Translated by ${end(e.translator.trim())}` : '',
      publication(e, 'harvard') ? end(publication(e, 'harvard')) : '',
      !who && e.year ? `(${e.year.trim()})` : '',
    ].filter(Boolean);
    return [before, b.title, (/[.?!]$/.test(b.title) ? '' : '.') + (after.length ? ' ' + after.join(' ') : '')];
  }
  if (style === 'chicago') {
    const who =
      names.length === 0
        ? ''
        : names.length === 1
          ? inverted(names[0])
          : `${inverted(names[0])}, ${names
              .slice(1, -1)
              .map((n) => n + ', ')
              .join('')}and ${names.at(-1)}`;
    const after = [
      e.editor ? `Edited by ${end(e.editor.trim())}` : '',
      e.translator ? `Translated by ${end(e.translator.trim())}` : '',
      ed ? end(ed) : '',
      publication(e, 'chicago') ? end(publication(e, 'chicago')) : '',
    ].filter(Boolean);
    return [who ? end(who) + ' ' : '', b.title, (/[.?!]$/.test(b.title) ? '' : '.') + (after.length ? ' ' + after.join(' ') : '')];
  }
  // MLA 9 (also used for "Full reference").
  const who =
    names.length === 0
      ? ''
      : names.length === 1
        ? inverted(names[0])
        : names.length === 2
          ? `${inverted(names[0])}, and ${names[1]}`
          : `${inverted(names[0])}, et al`;
  const tail = [
    e.translator ? `Translated by ${e.translator.trim()}` : '',
    e.editor ? `${e.translator ? 'edited' : 'Edited'} by ${e.editor.trim()}` : '',
    ed,
    e.publisher?.trim(),
    e.year?.trim(),
  ].filter(Boolean) as string[];
  return [who ? end(who) + ' ' : '', b.title, (/[.?!]$/.test(b.title) ? '' : '.') + (tail.length ? ' ' + end(tail.join(', ')) : '')];
}

/** One reference list entry as text; in Markdown the title is in italics. */
export function reference(b: BookRef, style: CiteStyle, format: 'plain' | 'md' = 'plain'): string {
  const [a, t, z] = referenceParts(b, style);
  return a + (format === 'md' ? `*${t}*` : t) + z;
}

export function worksCitedHeading(style: CiteStyle): string {
  return style === 'harvard' ? 'Reference list' : style === 'chicago' ? 'Bibliography' : 'Works Cited';
}

/** Sort key for a reference list: by the entry's first word, ignoring "The", "A", "An". */
const sortKey = (b: BookRef, style: CiteStyle) =>
  reference(b, style)
    .replace(/^(the|a|an)\s+/i, '')
    .toLowerCase();

/** A reference list for these books, alphabetical, one entry per book. */
export function worksCited(books: BookRef[], style: CiteStyle, format: 'plain' | 'md' = 'plain'): string {
  const unique = [...new Map(books.map((b) => [reference(b, style), b])).values()].sort((x, y) => sortKey(x, style).localeCompare(sortKey(y, style)));
  const lines = unique.map((b) => reference(b, style, format));
  return format === 'md'
    ? [`## ${worksCitedHeading(style)}`, '', ...lines.flatMap((l) => [l, ''])].join('\n')
    : [worksCitedHeading(style), '', ...lines].join('\n');
}

/** The books behind these quotes, with their edition details when the shelf has them. */
export function refsForQuotes(quotes: Quote[], books: Pick<BookMeta, 'id' | 'title' | 'author' | 'edition'>[] = []): BookRef[] {
  const byId = new Map(books.map((b) => [b.id, b]));
  const out = new Map<string, BookRef>();
  for (const q of quotes) {
    if (out.has(q.bookId)) continue;
    const b = byId.get(q.bookId);
    out.set(q.bookId, { title: b?.title ?? q.bookTitle, author: b ? b.author : q.author, edition: b?.edition });
  }
  return [...out.values()];
}

function groupByBook(quotes: Quote[]): Quote[][] {
  const m = new Map<string, Quote[]>();
  // Oldest first within a book reads in book order more often than not.
  for (const q of [...quotes].reverse()) {
    if (!m.has(q.bookId)) m.set(q.bookId, []);
    m.get(q.bookId)!.push(q);
  }
  return [...m.values()];
}

type ShelfBook = Pick<BookMeta, 'id' | 'title' | 'author' | 'edition'>;

/** Quotes as Markdown, grouped by book, ending with a works cited list in the chosen style. */
export function quotesMarkdown(quotes: Quote[], style: CiteStyle = 'full', books: ShelfBook[] = []): string {
  const parts = ['# Quotations', ''];
  for (const group of groupByBook(quotes)) {
    const first = group[0];
    parts.push(`## ${first.author ? first.author + ', ' : ''}*${first.bookTitle}*`, '');
    for (const q of group) {
      parts.push(
        `> ${q.text}`,
        '',
        `${q.chapterTitle}${q.page ? `, p. ${q.page}` : ''}${q.lines ? `, lines ${q.lines}` : ''}${q.tags?.length ? `  \nTags: ${q.tags.join(', ')}` : ''}`,
        '',
      );
      if (q.note) parts.push(`Note: ${q.note}`, '');
    }
  }
  if (quotes.length) parts.push(worksCited(refsForQuotes(quotes, books), style, 'md'));
  return parts.join('\n');
}

export async function quotesDocx(quotes: Quote[], style: CiteStyle = 'full', books: ShelfBook[] = []): Promise<Blob> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import('docx');
  const children = [new Paragraph({ text: 'Quotations', heading: HeadingLevel.TITLE })];
  for (const group of groupByBook(quotes)) {
    const first = group[0];
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        children: [new TextRun(first.author ? `${first.author}, ` : ''), new TextRun({ text: first.bookTitle, italics: true })],
      }),
    );
    for (const q of group) {
      children.push(
        new Paragraph({
          indent: { left: 720 },
          spacing: { before: 200 },
          children: [new TextRun(`“${q.text}”`)],
        }),
        new Paragraph({
          indent: { left: 720 },
          spacing: { after: 120 },
          children: [
            new TextRun({ text: `(${citation(q)})`, size: 20 }),
            ...(q.tags?.length ? [new TextRun({ text: `   Tags: ${q.tags.join(', ')}`, size: 18, color: '777777' })] : []),
          ],
        }),
        ...(q.note
          ? [new Paragraph({ indent: { left: 720 }, spacing: { after: 160 }, children: [new TextRun({ text: q.note, italics: true, size: 22 })] })]
          : []),
      );
    }
  }
  if (quotes.length) {
    children.push(new Paragraph({ text: worksCitedHeading(style), heading: HeadingLevel.HEADING_1 }));
    const refs = refsForQuotes(quotes, books).sort((x, y) => sortKey(x, style).localeCompare(sortKey(y, style)));
    for (const b of refs) {
      const [before, title, after] = referenceParts(b, style);
      // Hanging indent, as reference lists are set.
      children.push(
        new Paragraph({
          indent: { left: 720, hanging: 720 },
          spacing: { after: 120 },
          children: [new TextRun(before), new TextRun({ text: title, italics: true }), new TextRun(after)],
        }),
      );
    }
  }
  const doc = new Document({
    styles: { default: { document: { run: { font: 'Calisto MT', size: 24 } } } },
    sections: [{ children }],
  });
  return Packer.toBlob(doc);
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---- Backup file: everything on this device, to move to another one ----

interface Backup {
  app: 'matilda';
  version: 1;
  exportedAt: number;
  books: StoredBook[];
  progress: Record<string, Progress>;
  quotes: Quote[];
  settings: Partial<Settings>;
  /** Bookmarks, chapter summaries, AI notes, quiz scores, journal entries, timelines, character notes, practice answers and essay plans, by their stored key. */
  extras?: Record<string, unknown>;
  /** When each summary and AI note was written. */
  stamps?: Record<string, number>;
  /** The reader's own shelves. */
  shelves?: Shelves;
  /** Books the reader wants to read. */
  wantToRead?: WantList;
  /** Words the reader looked up. */
  words?: WordList;
  /** Exams and their revision timetables. */
  exams?: ExamList;
}

/** Keys, sync details and anything else secret never go in a backup, and a backup never replaces them. */
export const SECRET_SETTINGS = ['apiKey', 'geminiKey', 'syncUrl', 'syncKey'] as const;
export function withoutSecrets(s: Partial<Settings>): Partial<Settings> {
  const out = { ...s };
  for (const k of SECRET_SETTINGS) delete out[k];
  return out;
}

const EXTRA = /^(bookmarks|summary|ai|quizscores|journal|timeline|people|practice|cover):/;

export async function makeBackup(settings: Settings): Promise<Blob> {
  const metas = await listBooks();
  const books = (await Promise.all(metas.map((m) => loadBook(m.id)))).filter((b): b is StoredBook => !!b);
  const ids = new Set(metas.map((m) => m.id));
  const extras: Record<string, unknown> = {};
  for (const k of (await keys()).map(String)) {
    const id = bookOfKey(k);
    if ((EXTRA.test(k) && id && ids.has(id)) || k.startsWith('essay:')) extras[k] = await get(k);
  }
  const allStamps = await listStamps();
  const stamps = Object.fromEntries(Object.entries(allStamps).filter(([k]) => k in extras));
  const data: Backup = {
    app: 'matilda',
    version: 1,
    exportedAt: Date.now(),
    books,
    progress: await allProgress(metas.map((m) => m.id)),
    quotes: await listQuotes(),
    settings: withoutSecrets(settings),
    extras,
    stamps,
    shelves: await getShelves(),
    wantToRead: await getWantToRead(),
    words: await getWords(),
    exams: await getExams(),
  };
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}

type Scores = Record<string, { at?: number }>;
const newer = (a: unknown, b: unknown) => {
  const t = (v: unknown) =>
    v && typeof v === 'object' && typeof (v as { updatedAt?: unknown }).updatedAt === 'number' ? (v as { updatedAt: number }).updatedAt : 0;
  return t(a) > t(b);
};

/** Merge one saved extra into this device: whichever is newer wins, and nothing here is lost. */
async function mergeExtra(key: string, theirs: unknown, theirStamp: number | undefined): Promise<void> {
  const mine = await get(key);
  if (mine === undefined) {
    await set(key, theirs);
    if (theirStamp) await setStamp(key, theirStamp);
    return;
  }
  const kind = key.split(':')[0];
  if (kind === 'quizscores') {
    const out: Scores = { ...(mine as Scores) };
    for (const [c, v] of Object.entries((theirs ?? {}) as Scores)) if (!out[c] || (v?.at ?? 0) > (out[c].at ?? 0)) out[c] = v;
    await set(key, out);
  } else if (kind === 'summary' || kind === 'ai') {
    const here = (await listStamps())[key] ?? 1;
    if ((theirStamp ?? 1) > here) {
      await set(key, theirs);
      await setStamp(key, theirStamp!);
    }
  } else if (kind === 'timeline' || kind === 'people') {
    // Merged entry by entry, so what was added on this device since isn't lost.
    const merged = kind === 'timeline' ? mergeTimelines(mine as Timeline, theirs as Timeline) : mergePeople(mine as People, theirs as People);
    const same = kind === 'timeline' ? sameTimeline(merged as Timeline, mine as Timeline) : samePeople(merged as People, mine as People);
    if (!same) await set(key, { ...merged, updatedAt: Math.max(Date.now(), merged.updatedAt) });
  } else if (kind === 'practice') {
    // Attempt by attempt, so practice written on either device is kept.
    const out = mergePractice(mine, theirs);
    if (!samePractice(out, tidyPractice(mine))) await set(key, { ...out, updatedAt: Date.now() });
  } else if (newer(theirs, mine)) await set(key, theirs);
}

/** Merge a backup in: newer progress wins, quotes and books are added. This device’s keys are never touched. */
export async function restoreBackup(file: File): Promise<{ books: number; quotes: number; settings: Partial<Settings> }> {
  let data: Backup;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('That file isn’t a Matilda backup.');
  }
  if (data?.app !== 'matilda' || !Array.isArray(data.books)) throw new Error('That file isn’t a Matilda backup.');
  const existing = new Set((await listBooks()).map((b: BookMeta) => b.id));
  const here = await allProgress(data.books.map((b) => b.id));
  let added = 0;
  for (const b of data.books) {
    if (!existing.has(b.id)) {
      await saveBook(b);
      added++;
    }
    const theirs = data.progress?.[b.id];
    const mine = here[b.id];
    if (theirs && (!mine || theirs.updatedAt > mine.updatedAt)) await saveProgress(b.id, theirs);
  }
  const shelf = new Set([...existing, ...data.books.map((b) => b.id)]);
  for (const [k, v] of Object.entries(data.extras ?? {})) {
    const id = bookOfKey(k);
    if (((EXTRA.test(k) && id && shelf.has(id)) || k.startsWith('essay:')) && v !== undefined && v !== null) await mergeExtra(k, v, data.stamps?.[k]);
  }
  if (data.shelves?.names?.length) await saveShelves(mergeShelves(await getShelves(), data.shelves));
  if (Array.isArray(data.wantToRead?.items) && data.wantToRead.items.length) await saveWantToRead(mergeWants(await getWantToRead(), data.wantToRead));
  if (Array.isArray(data.words?.items) && data.words.items.length) await saveWords(mergeWords(await getWords(), data.words));
  if (Array.isArray(data.exams?.exams) && data.exams.exams.length) await saveExams(mergeExams(await getExams(), data.exams));
  const quotes = await listQuotes();
  const ids = new Set(quotes.map((q) => q.id));
  const newQuotes = (data.quotes ?? []).filter((q) => !ids.has(q.id));
  await set(
    'quotes',
    [...newQuotes, ...quotes].sort((a, b) => b.createdAt - a.createdAt),
  );
  return { books: added, quotes: newQuotes.length, settings: withoutSecrets(data.settings ?? {}) };
}

/** Chapter summaries as revision notes, in book order, with the reader's own journal entries marked as theirs. */
export function summariesMarkdown(
  book: { title: string; author?: string; chapters: { title: string }[] },
  summaryFor: (c: number) => string | undefined,
  journalFor?: (c: number) => string | undefined,
): string {
  const anyAi = book.chapters.some((_, i) => summaryFor(i));
  const out = [`# ${book.title}${book.author ? `, ${book.author}` : ''}: ${anyAi ? 'chapter summaries' : 'chapter notes'}`, ''];
  book.chapters.forEach((c, i) => {
    const s = summaryFor(i);
    const j = journalFor?.(i)?.trim();
    if (!s && !j) return;
    out.push(`## ${c.title}`, '');
    if (s) out.push(s, '');
    if (j) out.push(`**Your thoughts:** ${j.replace(/\n+/g, '  \n')}`, '');
  });
  if (anyAi) out.push('_Summaries written by AI from the text. Check anything you quote or rely on._', '');
  return out.join('\n');
}

export async function summariesDocx(
  book: { title: string; author?: string; chapters: { title: string }[] },
  summaryFor: (c: number) => string | undefined,
  journalFor?: (c: number) => string | undefined,
): Promise<Blob> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import('docx');
  const anyAi = book.chapters.some((_, i) => summaryFor(i));
  const children = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [new TextRun({ text: book.title, italics: true }), new TextRun(book.author ? `, ${book.author}` : '')],
    }),
    new Paragraph({ children: [new TextRun({ text: anyAi ? 'Chapter summaries' : 'Chapter notes', size: 28 })] }),
  ];
  book.chapters.forEach((c, i) => {
    const s = summaryFor(i);
    const j = journalFor?.(i)?.trim();
    if (!s && !j) return;
    children.push(new Paragraph({ text: c.title, heading: HeadingLevel.HEADING_2 }));
    if (s) children.push(new Paragraph({ spacing: { after: 200 }, children: [new TextRun(s)] }));
    if (j)
      children.push(
        new Paragraph({
          spacing: { after: 200 },
          children: [
            new TextRun({ text: 'Your thoughts: ', bold: true }),
            ...j.split(/\n+/).map((line, k) => new TextRun({ text: line, italics: true, break: k ? 1 : 0 })),
          ],
        }),
      );
  });
  if (anyAi)
    children.push(
      new Paragraph({
        children: [
          new TextRun({ text: 'Summaries written by AI from the text. Check anything you quote or rely on.', italics: true, size: 18, color: '777777' }),
        ],
      }),
    );
  const doc = new Document({ styles: { default: { document: { run: { font: 'Calisto MT', size: 24 } } } }, sections: [{ children }] });
  return Packer.toBlob(doc);
}
