import type { Chapter, ParsedBook, Para } from '../types';
import { cleanParas, hyphenWords, normalizeChars, pageNumberLines, type CleanOptions } from '../clean';
import { decodeText, rtfToText } from './decode';
import { parseHtmlString, walkHtml } from './html';
import { autoChapters, chaptersFromHeadings, looksLikeHeading, mergeVerseLines, parasFromText, prettyTitle, wordCount } from './structure';
import { docxEdition } from './edition';
import { looksLikeMarkdown, pasteTitle } from '../paste';
import { placeNotes, withoutMarks } from './notes';
import { emlBook, splitThread, threadBook } from '../email';

// Extensions plus MIME types: some phone file pickers (iOS in particular) grey out files matched only by extension.
export const ACCEPT = [
  '.pdf,.epub,.docx,.txt,.text,.md,.markdown,.html,.htm,.xhtml,.rtf,.odt,.fb2,.json,.eml',
  'application/pdf,application/epub+zip,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain,text/markdown,text/html,application/xhtml+xml,application/rtf,text/rtf,application/vnd.oasis.opendocument.text,application/json,message/rfc822',
].join(',');
export const FORMATS_LABEL = 'PDF, EPUB, Word, text, Markdown, web pages, RTF, OpenDocument, FB2 and saved emails (.eml)';

const titleFromName = (name: string) =>
  name
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'Untitled';

function htmlBook(html: string, name: string, o: CleanOptions): ParsedBook {
  const doc = parseHtmlString(html);
  // A saved web page: read only the article, not the site's menus and footer.
  const articles = doc.querySelectorAll('article');
  const root: Element | Document = doc.querySelector('main') ?? (articles.length === 1 ? articles[0] : null) ?? doc;
  if (root === doc) doc.querySelectorAll('body > header, body > footer').forEach((e) => e.remove());
  const paras = walkHtml(root, o);
  const title = doc.querySelector('title')?.textContent?.trim() || doc.querySelector('h1')?.textContent?.trim() || titleFromName(name);
  // Use the highest heading level that appears more than once as chapters.
  const levels = ['h1', 'h2', 'h3'].map((h) => root.getElementsByTagName(h).length);
  const lvl = levels.findIndex((n) => n >= 2);
  if (lvl >= 0) {
    const chapterHeads = new Set(Array.from(root.getElementsByTagName(`h${lvl + 1}`)).map((e) => (e.textContent ?? '').replace(/\s+/g, ' ').trim()));
    const marked = paras.map((p) => ({ ...p, heading: p.heading && chapterHeads.has(p.text.replace(/\s+/g, ' ')) ? true : undefined }));
    return { title, chapters: chaptersFromHeadings(marked, 'Opening') };
  }
  return { title, chapters: autoChapters(paras, title) };
}

function markdownBook(text: string, name: string): ParsedBook {
  const paras: Para[] = [];
  const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? titleFromName(name);
  const body = text.replace(/```[\s\S]*?```/g, '');
  const addText = (t: string) => {
    const plain = t
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^\s*[-*+>]\s+/gm, '')
      .replace(/^\s*\d+\.\s+/gm, '')
      .replace(/[*_`~]+/g, '')
      .replace(/\n/g, ' ');
    if (plain.trim()) paras.push({ text: plain.trim() });
  };
  for (const block of body.split(/\n\s*\n/)) {
    if (!block.trim()) continue;
    // A heading line can come straight before or after text, with no blank line between.
    let rest: string[] = [];
    for (const line of block.split('\n')) {
      const h = line.trim().match(/^(#{1,6})\s+(.+?)(\s+#+)?$/);
      if (!h) {
        rest.push(line);
        continue;
      }
      addText(rest.join('\n'));
      rest = [];
      paras.push({ text: h[2].replace(/[*_`]/g, ''), heading: h[1].length <= 2 ? true : undefined });
    }
    addText(rest.join('\n'));
  }
  const chapters = paras.some((p) => p.heading) ? chaptersFromHeadings(paras, title) : autoChapters(paras, title);
  return { title, chapters };
}

function fb2Book(text: string, name: string): ParsedBook {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const title = doc.querySelector('book-title')?.textContent?.trim() || titleFromName(name);
  const a = doc.querySelector('title-info author');
  const author = a ? [a.querySelector('first-name')?.textContent, a.querySelector('last-name')?.textContent].filter(Boolean).join(' ') : undefined;
  const chapters: Chapter[] = [];
  const body = doc.querySelector('body:not([name="notes"])') ?? doc.querySelector('body');
  const sections = body ? Array.from(body.children).filter((e) => e.tagName === 'section') : [];
  for (const sec of sections) {
    const head = sec.querySelector(':scope > title')?.textContent?.replace(/\s+/g, ' ').trim() || `Chapter ${chapters.length + 1}`;
    const paras: Para[] = [];
    sec.querySelectorAll('p, stanza').forEach((el) => {
      if (el.tagName === 'stanza')
        paras.push({
          text: Array.from(el.querySelectorAll('v'))
            .map((v) => v.textContent ?? '')
            .join('\n'),
          verse: true,
        });
      else if (!el.closest('stanza')) paras.push({ text: el.textContent ?? '', heading: el.closest('title') ? true : undefined });
    });
    chapters.push({ title: head, paras });
  }
  return { title, author, chapters };
}

async function odtBook(data: ArrayBuffer, name: string): Promise<ParsedBook> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(data);
  const xml = await zip.file('content.xml')?.async('string');
  if (!xml) throw new Error('This OpenDocument file has no text content.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const paras: Para[] = [];
  const all = doc.getElementsByTagName('*');
  for (const el of Array.from(all)) {
    if (el.localName === 'h' || (el.localName === 'p' && el.parentElement?.localName !== 'note-body')) {
      const clone = el.cloneNode(true) as Element;
      Array.from(clone.getElementsByTagName('*')).forEach((n) => {
        if (n.localName === 'note') n.remove();
        if (n.localName === 'line-break') n.replaceWith('\n');
        if (n.localName === 's' || n.localName === 'tab') n.replaceWith(' ');
      });
      const text = clone.textContent ?? '';
      if (text.trim()) paras.push({ text, heading: el.localName === 'h' ? true : undefined, verse: text.includes('\n') ? true : undefined });
    }
  }
  const meta = await zip.file('meta.xml')?.async('string');
  const metaDoc = meta ? new DOMParser().parseFromString(meta, 'application/xml') : null;
  const title = metaDoc?.getElementsByTagName('dc:title')[0]?.textContent?.trim() || titleFromName(name);
  const author = metaDoc?.getElementsByTagName('meta:initial-creator')[0]?.textContent?.trim() || undefined;
  return { title, author, chapters: paras.some((p) => p.heading) ? chaptersFromHeadings(paras, title) : autoChapters(paras, title) };
}

export interface ImportResult extends ParsedBook {
  format: string;
  wordCount: number;
  /** Pictures that may be the book's cover, best first (EPUB only). */
  coverImages?: Blob[];
}

export async function importFile(file: File, o: CleanOptions, onProgress?: (f: number) => void): Promise<ImportResult> {
  const ext = (file.name.match(/\.([^.]+)$/)?.[1] ?? '').toLowerCase();
  let book: ParsedBook & { coverImages?: Blob[] };
  switch (ext) {
    case 'pdf': {
      const { parsePdf } = await import('./pdf');
      book = await parsePdf(await file.arrayBuffer(), titleFromName(file.name), onProgress);
      break;
    }
    case 'epub': {
      const { parseEpub } = await import('./epub');
      book = await parseEpub(await file.arrayBuffer(), o);
      break;
    }
    case 'docx': {
      const mammoth = await import('mammoth');
      const res = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }).catch(() => {
        throw new Error('This file isn’t a readable Word document. It may be damaged, or it may be an older .doc file renamed to .docx.');
      });
      book = htmlBook(res.value, file.name, o);
      // The document's own title and author, when Word has them.
      const { default: JSZip } = await import('jszip');
      const zip = await JSZip.loadAsync(await file.arrayBuffer()).catch(() => undefined);
      const props = async (path: string) => {
        const entry = zip?.file(path);
        const text = entry ? await entry.async('string').catch(() => undefined) : undefined;
        return text ? new DOMParser().parseFromString(text, 'application/xml') : null;
      };
      const meta = await props('docProps/core.xml');
      const metaTitle = meta?.getElementsByTagName('dc:title')[0]?.textContent?.trim();
      const metaAuthor = meta?.getElementsByTagName('dc:creator')[0]?.textContent?.trim();
      book.title = metaTitle && metaTitle.length > 1 ? metaTitle : titleFromName(file.name);
      if (metaAuthor) book.author = metaAuthor;
      book.edition = docxEdition(meta, await props('docProps/custom.xml'));
      break;
    }
    case 'html':
    case 'htm':
    case 'xhtml':
      book = htmlBook(decodeText(await file.arrayBuffer()), file.name, o);
      break;
    case 'md':
    case 'markdown':
      book = markdownBook(decodeText(await file.arrayBuffer()), file.name);
      break;
    case 'rtf': {
      const text = rtfToText(decodeText(await file.arrayBuffer()));
      book = { title: titleFromName(file.name), chapters: autoChapters(parasFromText(text), titleFromName(file.name)) };
      break;
    }
    case 'odt':
      book = await odtBook(await file.arrayBuffer(), file.name).catch((e) => {
        throw /zip/i.test(String(e)) ? new Error('This file isn’t a readable OpenDocument file. It may be damaged.') : e;
      });
      break;
    case 'fb2':
      book = fb2Book(decodeText(await file.arrayBuffer()), file.name);
      break;
    case 'eml':
      book = emlBook(decodeText(await file.arrayBuffer()), titleFromName(file.name));
      break;
    case 'mobi':
    case 'azw':
    case 'azw3':
    case 'kfx':
      throw new Error('Matilda can’t open Kindle files (MOBI, AZW). Convert the book to EPUB with the free Calibre app, then add the EPUB.');
    case 'doc':
      throw new Error('Older Word .doc files can’t be read in the browser. Open it in Word or Google Docs and save it as .docx, then import that.');
    case 'pages':
      throw new Error('Pages files can’t be read in the browser. In Pages, choose File, Export To, Word or EPUB, then import that file.');
    default: {
      const text = decodeText(await file.arrayBuffer());
      const thread = splitThread(text);
      if (/^\s*<(!doctype html|html)/i.test(text)) book = htmlBook(text, file.name, o);
      // An email thread saved as text: one section per message, oldest first.
      else if (thread) book = threadBook(thread, titleFromName(file.name));
      else book = textBook(text, titleFromName(file.name));
    }
  }
  return finalize(book, ext || 'txt', o);
}

/**
 * Plain text as a book. Title and author come from a Project Gutenberg header when there is one (and
 * `keepTitle` isn't set, as when the reader typed a title); a "Title:" line anywhere else is just text.
 */
export function textBook(text: string, title: string, keepTitle = false): ParsedBook {
  const t = normalizeChars(text);
  // Project Gutenberg wrappers: keep only the book itself.
  const start = t.search(/\*\*\*\s*START OF (THE|THIS) PROJECT GUTENBERG[^\n]*\n/i);
  const end = t.search(/\*\*\*\s*END OF (THE|THIS) PROJECT GUTENBERG/i);
  let body = t;
  if (start >= 0) body = t.slice(t.indexOf('\n', start) + 1, end > start ? end : undefined);
  const header = start >= 0 ? t.slice(0, start) : '';
  const banner = (start >= 0 ? header : t).slice(0, 2000).match(/Project Gutenberg e?Book of (.+?)(?:,? by ([^\n]+))?\s*$/im);
  const gTitle = keepTitle ? undefined : header.match(/^Title:\s*(.+)$/m)?.[1]?.trim() || banner?.[1]?.trim();
  const author = header.match(/^Author:\s*(.+)$/m)?.[1]?.trim() || banner?.[2]?.trim();
  // Project Gutenberg wraps lines between words, so a hyphen at a line end belongs to the word ("drawing-room").
  const hw = hyphenWords(body, start >= 0 || !!banner);
  return { title: gTitle || title, author, chapters: autoChapters(parasFromText(body, hw), gTitle || title) };
}

/**
 * Text from the clipboard as a document. Formatted text (HTML) keeps its headings as sections; plain text
 * is read like a text file, or as Markdown when it has Markdown headings. The title is the one the reader
 * typed, else the first heading or line.
 */
export function pastedBook(text: string, html: string | undefined, o: CleanOptions, typedTitle = '', tidyEmail = true): ImportResult {
  const typed = typedTitle.trim();
  let book: ParsedBook | undefined;
  // An email thread: one section per message, oldest first (unless the reader said not to).
  const thread = tidyEmail ? splitThread(text) : null;
  if (thread) book = { ...threadBook(thread), ...(typed ? { title: typed } : {}) };
  if (!book && html?.trim()) {
    const doc = parseHtmlString(html);
    const paras = walkHtml(doc.body ?? doc, o);
    if (paras.some((p) => /[\p{L}\p{N}]/u.test(p.text))) {
      const title = typed || pasteTitle(text, paras.slice(0, 3).find((p) => p.heading)?.text);
      book = { title, chapters: pasteChapters(paras, title) };
    }
  }
  if (!book && looksLikeMarkdown(text)) {
    book = markdownBook(text, 'Pasted text');
    book.title = typed || pasteTitle(text, text.match(/^#{1,3}[ \t]+(.+)$/m)?.[1]);
  }
  if (!book) book = textBook(text, typed || pasteTitle(text), !!typed);
  return finalize(book, 'txt', o);
}

/** Pasted paragraphs in sections: every heading starts one; with no headings, the usual chapter finding. */
export function pasteChapters(paras: Para[], title: string): Chapter[] {
  return paras.some((p) => p.heading) ? chaptersFromHeadings(paras, title) : autoChapters(paras, title);
}

export function finalize(book: ParsedBook & { coverImages?: Blob[] }, format: string, o: CleanOptions): ImportResult {
  const chapters = (o.removeLineNumbers ? withoutPageNumbers(book.chapters) : book.chapters)
    .map((c) => ({
      title: prettyTitle(normalizeChars(withoutMarks(c.title))) || 'Untitled section',
      paras: placeNotes(cleanParas(mergeVerseLines(markTitleLines(c.title, c.paras)), o)),
    }))
    .filter((c) => c.paras.length > 0);
  if (!chapters.length) throw new Error('No readable text was found in this file.');
  const wc = chapters.reduce((n, c) => n + wordCount(c.paras), 0);
  return { ...book, ...titleAndAuthor(book.title, book.author), chapters, format, wordCount: wc };
}

/** Page numbers left in the text (a run of lone numbers a page apart), found across the whole book. */
function withoutPageNumbers(chapters: Chapter[]): Chapter[] {
  const all = chapters.flatMap((c) => c.paras);
  const drop = pageNumberLines(all);
  if (!drop.size) return chapters;
  let at = 0;
  return chapters.map((c) => ({
    ...c,
    paras: c.paras.map((p) => {
      const pi = at++;
      const lines = p.text.split('\n');
      if (!lines.some((_, li) => drop.has(`${pi}:${li}`))) return p;
      const keep = lines.map((_, li) => !drop.has(`${pi}:${li}`));
      return { ...p, text: lines.filter((_, li) => keep[li]).join('\n'), linePages: p.linePages?.filter((_, li) => keep[li]) };
    }),
  }));
}

/** Tidy metadata: drop placeholder authors and split "Title by Author". */
export function titleAndAuthor(rawTitle: string, rawAuthor?: string): { title: string; author?: string } {
  let title = normalizeChars(rawTitle)
    .trim()
    .replace(/^The Project Gutenberg e?Book of\s+/i, '');
  let author = rawAuthor ? normalizeChars(rawAuthor).trim() : undefined;
  if (author && /^(unknown|anonymous|n\/?a|none|author|calibre.*|admin(istrator)?|user)$/i.test(author)) author = undefined;
  const by = title.match(/^(.{2,}?),?\s+by\s+([A-Z][\p{L}.'’ -]{2,60})$/u);
  if (by && (!author || by[2].trim().toLowerCase() === author.toLowerCase())) {
    title = by[1].trim();
    author = by[2].trim();
  }
  return { title, author };
}

/** Lines at the top of a chapter that repeat its title are headings, not text to run on from. */
function markTitleLines(title: string, paras: Para[]): Para[] {
  const key = (t: string) =>
    t
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const titles = [key(title), key(prettyTitle(title))].map((t) => ` ${t} `);
  return paras.map((p, i) => {
    if (p.heading || p.text.includes('\n')) return p;
    const k = key(p.text);
    // Whole words of the title ("BOOK 1", "The Boy and the Goddess"), not any few letters ("No.").
    const inTitle = i < 4 && (k.includes(' ') || k.length >= 4 || titles.some((t) => t === ` ${k} `)) && titles.some((t) => t.includes(` ${k} `));
    if (inTitle || looksLikeHeading(p.text)) return { ...p, heading: true };
    return p;
  });
}
