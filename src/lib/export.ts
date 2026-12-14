import type { BookMeta, Progress, Quote, Settings, StoredBook } from './types';
import { allProgress, listBooks, listQuotes, loadBook, saveBook, saveProgress } from './storage';
import { set } from 'idb-keyval';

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
}

export async function makeBackup(settings: Settings): Promise<Blob> {
  const metas = await listBooks();
  const books = (await Promise.all(metas.map((m) => loadBook(m.id)))).filter((b): b is StoredBook => !!b);
  // The API key stays on this device.
  const { apiKey: _omit, ...rest } = settings;
  void _omit;
  const data: Backup = { app: 'matilda', version: 1, exportedAt: Date.now(), books, progress: await allProgress(metas.map((m) => m.id)), quotes: await listQuotes(), settings: rest };
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}

/** Merge a backup in: newer progress wins, quotes and books are added. */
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
    const theirs = data.progress[b.id];
    const mine = here[b.id];
    if (theirs && (!mine || theirs.updatedAt > mine.updatedAt)) await saveProgress(b.id, theirs);
  }
  const quotes = await listQuotes();
  const ids = new Set(quotes.map((q) => q.id));
  const newQuotes = (data.quotes ?? []).filter((q) => !ids.has(q.id));
  await set('quotes', [...newQuotes, ...quotes].sort((a, b) => b.createdAt - a.createdAt));
  return { books: added, quotes: newQuotes.length, settings: data.settings ?? {} };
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
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: book.title, italics: true }), new TextRun(book.author ? `, ${book.author}` : '')] }),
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
        children: [new TextRun({ text: 'Summaries written by AI from the text. Check anything you quote or rely on.', italics: true, size: 18, color: '777777' })],
      }),
    );
  const doc = new Document({ styles: { default: { document: { run: { font: 'Calisto MT', size: 24 } } } }, sections: [{ children }] });
  return Packer.toBlob(doc);
}
