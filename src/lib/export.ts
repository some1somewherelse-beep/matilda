import type { BookMeta, Progress, Quote, Settings, StoredBook } from './types';
import { allProgress, bookOfKey, listBooks, listQuotes, listStamps, loadBook, saveBook, saveProgress, setStamp } from './storage';
import { get, keys, set } from 'idb-keyval';

/** "Homer, The Odyssey, Book 1: The Boy and the Goddess, p. 102" */
export function citation(q: Quote, style: 'plain' | 'md' = 'plain'): string {
  const title = style === 'md' ? `*${q.bookTitle}*` : q.bookTitle;
  return [q.author, title, q.chapterTitle, q.page ? `p. ${q.page}` : ''].filter(Boolean).join(', ');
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
  const first = (author ?? '').split(/;|\band\b|&|,/)[0].replace(/\(.*?\)/g, '').trim();
  return first.split(/\s+/).filter(Boolean).at(-1) ?? '';
}

/** A quotation ready to paste into an essay, in the reader's citation style. */
export function citeAs(q: Quote, style: CiteStyle): string {
  const who = surname(q.author);
  switch (style) {
    case 'mla':
      // MLA in-text: (Austen 42). Without an author, a short title stands in.
      return `“${q.text}” (${[who || q.bookTitle, q.page].filter(Boolean).join(' ')})`;
    case 'harvard':
      return `“${q.text}” (${[who || q.bookTitle, q.page ? `p. ${q.page}` : ''].filter(Boolean).join(', ')})`;
    case 'chicago':
      return `“${q.text}”\n${[q.author, q.bookTitle, q.page].filter(Boolean).join(', ')}.`;
    default:
      return `“${q.text}” (${citation(q)})`;
  }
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

export function quotesMarkdown(quotes: Quote[]): string {
  const parts = ['# Quotations', ''];
  for (const group of groupByBook(quotes)) {
    const first = group[0];
    parts.push(`## ${first.author ? first.author + ', ' : ''}*${first.bookTitle}*`, '');
    for (const q of group) {
      parts.push(`> ${q.text}`, '', `${q.chapterTitle}${q.page ? `, p. ${q.page}` : ''}${q.tags?.length ? `  \nTags: ${q.tags.join(', ')}` : ''}`, '');
      if (q.note) parts.push(`Note: ${q.note}`, '');
    }
  }
  return parts.join('\n');
}

export async function quotesDocx(quotes: Quote[]): Promise<Blob> {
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
        ...(q.note ? [new Paragraph({ indent: { left: 720 }, spacing: { after: 160 }, children: [new TextRun({ text: q.note, italics: true, size: 22 })] })] : []),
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
  /** Bookmarks, chapter summaries, AI notes, quiz scores and journal entries, by their stored key. */
  extras?: Record<string, unknown>;
  /** When each summary and AI note was written. */
  stamps?: Record<string, number>;
}

/** Keys, sync details and anything else secret never go in a backup, and a backup never replaces them. */
export const SECRET_SETTINGS = ['apiKey', 'geminiKey', 'syncUrl', 'syncKey'] as const;
export function withoutSecrets(s: Partial<Settings>): Partial<Settings> {
  const out = { ...s };
  for (const k of SECRET_SETTINGS) delete out[k];
  return out;
}

const EXTRA = /^(bookmarks|summary|ai|quizscores|journal):/;

export async function makeBackup(settings: Settings): Promise<Blob> {
  const metas = await listBooks();
  const books = (await Promise.all(metas.map((m) => loadBook(m.id)))).filter((b): b is StoredBook => !!b);
  const ids = new Set(metas.map((m) => m.id));
  const extras: Record<string, unknown> = {};
  for (const k of (await keys()).map(String)) {
    const id = bookOfKey(k);
    if (EXTRA.test(k) && id && ids.has(id)) extras[k] = await get(k);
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
    if (EXTRA.test(k) && id && shelf.has(id) && v !== undefined && v !== null) await mergeExtra(k, v, data.stamps?.[k]);
  }
  const quotes = await listQuotes();
  const ids = new Set(quotes.map((q) => q.id));
  const newQuotes = (data.quotes ?? []).filter((q) => !ids.has(q.id));
  await set(
    'quotes',
    [...newQuotes, ...quotes].sort((a, b) => b.createdAt - a.createdAt),
  );
  return { books: added, quotes: newQuotes.length, settings: withoutSecrets(data.settings ?? {}) };
}

/** Chapter summaries as revision notes, in book order. */
export function summariesMarkdown(book: { title: string; author?: string; chapters: { title: string }[] }, summaryFor: (c: number) => string | undefined): string {
  const out = [`# ${book.title}${book.author ? `, ${book.author}` : ''}: chapter summaries`, ''];
  book.chapters.forEach((c, i) => {
    const s = summaryFor(i);
    if (s) out.push(`## ${c.title}`, '', s, '');
  });
  out.push('_Written by AI from the text. Check anything you quote or rely on._', '');
  return out.join('\n');
}

export async function summariesDocx(book: { title: string; author?: string; chapters: { title: string }[] }, summaryFor: (c: number) => string | undefined): Promise<Blob> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import('docx');
  const children = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: book.title, italics: true }), new TextRun(book.author ? `, ${book.author}` : '')] }),
    new Paragraph({ children: [new TextRun({ text: 'Chapter summaries', size: 28 })] }),
  ];
  book.chapters.forEach((c, i) => {
    const s = summaryFor(i);
    if (s) children.push(new Paragraph({ text: c.title, heading: HeadingLevel.HEADING_2 }), new Paragraph({ spacing: { after: 200 }, children: [new TextRun(s)] }));
  });
  children.push(new Paragraph({ children: [new TextRun({ text: 'Written by AI from the text. Check anything you quote or rely on.', italics: true, size: 18, color: '777777' })] }));
  const doc = new Document({ styles: { default: { document: { run: { font: 'Calisto MT', size: 24 } } } }, sections: [{ children }] });
  return Packer.toBlob(doc);
}
