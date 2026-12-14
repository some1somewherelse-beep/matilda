import type { Para, ParaNote } from '../types';
import { buildNoteIndex, NOTE_MARK, placeNotes, type NoteIndex } from './notes';

const BLOCK = new Set([
  'P',
  'DIV',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'LI',
  'BLOCKQUOTE',
  'PRE',
  'TR',
  'DD',
  'DT',
  'SECTION',
  'ARTICLE',
  'HEADER',
  'FOOTER',
  'ASIDE',
  'FIGCAPTION',
  'TABLE',
  'UL',
  'OL',
  'DL',
  'BODY',
  'MAIN',
  'NAV',
  'FIGURE',
  'HR',
  'TD',
  'TH',
  'ADDRESS',
  'CENTER',
]);
const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'IMG', 'HEAD', 'TITLE', 'IFRAME', 'OBJECT', 'BUTTON', 'MATH', 'NAV']);
const LINE_NUMBER_CLASS = /(^|[\s_-])(line-?num(ber)?s?|lineno|linenum|lnum|ln|margin-?num|verse-?num|marginal)([\s_-]|$)/i;
const PAGE_NUMBER_CLASS = /(page-?num|pagebreak|page-?break|pg-?num)/i;

export interface WalkOptions {
  removeLineNumbers: boolean;
  removeFootnoteMarkers: boolean;
  /** Ids where a new chapter starts, reported via onAnchor. */
  anchors?: Set<string>;
  onAnchor?: (id: string, parasSoFar: number) => void;
  /** The book's notes, when they can sit in other documents (EPUB); else found in this document. */
  notes?: NoteIndex;
}

function isFootnoteRef(el: Element, before: string): boolean {
  const type = el.getAttribute('epub:type') ?? el.getAttribute('role') ?? '';
  if (/noteref|doc-noteref/.test(type)) return true;
  if (el.tagName === 'SUP') {
    if (el.querySelector('a[href*="#"]')) return true;
    const t = el.textContent?.trim() ?? '';
    // Ordinals ("19th"), powers ("10⁶", "m²") and other real superscripts stay.
    if (/^(st|nd|rd|th|er|e|re|o|a|ème)$/i.test(t)) return false;
    if (/^[*†‡§]{1,3}$/.test(t)) return true;
    if (!/^\d{1,3}$/.test(t)) return false;
    return !superscriptStays(before);
  }
  if (el.tagName === 'A') {
    const t = el.textContent?.trim() ?? '';
    const href = el.getAttribute('href') ?? '';
    return /^\[?\d{1,3}\]?$/.test(t) && href.includes('#');
  }
  return false;
}

/** A bare superscript number after a digit or a short unit ("10", "km", "mc") is a power, not a note. */
function superscriptStays(before: string): boolean {
  if (/\s$/.test(before) || !before) return false;
  const word = before.match(/[\p{L}\p{N}]+$/u)?.[0] ?? '';
  return /\d$/.test(word) || (word.length > 0 && word.length <= 3);
}

const SUPERSCRIPT: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };

function isLineNumber(el: Element): boolean {
  const cls = (el.getAttribute('class') ?? '') + ' ' + (el.getAttribute('id') ?? '');
  if (LINE_NUMBER_CLASS.test(cls)) return /^\s*\d{1,5}\s*$/.test(el.textContent ?? '');
  return false;
}

function isPageNumber(el: Element): boolean {
  const type = el.getAttribute('epub:type') ?? el.getAttribute('role') ?? '';
  if (/pagebreak|doc-pagebreak/.test(type)) return true;
  return PAGE_NUMBER_CLASS.test(el.getAttribute('class') ?? '') && (el.textContent?.trim().length ?? 0) < 8;
}

function isFootnoteBody(el: Element): boolean {
  const type = el.getAttribute('epub:type') ?? el.getAttribute('role') ?? '';
  return /(^|\s)(footnote|endnote|rearnote|doc-footnote|doc-endnote)s?(\s|$)/.test(type) && el.tagName === 'ASIDE';
}

/** Walk a DOM tree and pull readable paragraphs out of it. */
export function walkHtml(root: Element | Document, o: WalkOptions): Para[] {
  const paras: Para[] = [];
  let buf = '';
  let heading = false;
  let verse = false;
  let page: string | undefined;
  let paraPage: string | undefined;
  let pre = 0;
  // Linked notes are always kept (the "Remove footnote markers" setting is for stray numbers).
  const notes = o.notes ?? buildNoteIndex([root.nodeType === 9 ? (root as Document) : (root.ownerDocument as Document)]);
  let pending: { label: string; text: string }[] = [];

  const flush = () => {
    const tidy = buf.replace(/[ \t\r\f\v]+/g, ' ').replace(/ *\n */g, '\n');
    // A blank line inside a poem separates stanzas.
    const parts = verse ? tidy.split(/\n{2,}/) : [tidy];
    for (const part of parts) {
      const text = part.replace(/\n{2,}/g, '\n').trim();
      if (!text) continue;
      const multi = text.includes('\n');
      let para: Para = { text, heading: heading && text.length < 160 ? true : undefined, verse: verse || multi ? true : undefined, page: paraPage ?? page };
      const marks = text.split(NOTE_MARK).length - 1;
      if (marks) {
        para.notes = pending.splice(0, marks).map((n): ParaNote => ({ at: -1, ...n }));
        // Headings aren't cleaned up later, and give chapter titles: place their notes now.
        if (para.heading) para = placeNotes([para])[0];
        if (!para.text) continue;
      }
      paras.push(para);
    }
    pending = [];
    paraPage = undefined;
    buf = '';
    heading = false;
    verse = false;
  };

  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      // Inside <pre> (a poem, lyrics) the line breaks are the text's own.
      buf += pre > 0 ? (node.nodeValue ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ') : (node.nodeValue ?? '').replace(/\s+/g, ' ');
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP.has(tag)) return;
    // Project Gutenberg's licence header and footer in its HTML and EPUB editions.
    if (el.id === 'pg-header' || el.id === 'pg-footer' || el.classList?.contains('pg-boilerplate')) return;
    // A linked note: a placeholder glued to the word before, the note kept on the paragraph.
    const note = notes.refs.get(el);
    if (note) {
      const space = buf.match(/\s*$/)?.[0] ?? '';
      buf = buf.slice(0, buf.length - space.length) + NOTE_MARK + space;
      pending.push(note);
      return;
    }
    if (notes.skip.has(el)) return;
    if (o.removeFootnoteMarkers && isFootnoteRef(el, buf)) return;
    // A power kept as a superscript number reads as one: "10⁶", "m²".
    if (tag === 'SUP' && /^\d{1,3}$/.test(el.textContent?.trim() ?? '') && superscriptStays(buf)) {
      buf += (el.textContent ?? '').trim().replace(/\d/g, (d) => SUPERSCRIPT[d]);
      return;
    }
    if (isFootnoteBody(el)) return;
    if (o.removeLineNumbers && isLineNumber(el)) return;
    if (isPageNumber(el)) {
      const label = el.getAttribute('title') ?? el.getAttribute('aria-label') ?? el.textContent ?? '';
      const m = label.match(/(\d+|[ivxlc]+)\s*$/i);
      if (m) page = m[1];
      return;
    }
    if ((el as HTMLElement).hidden || el.getAttribute('aria-hidden') === 'true') return;

    const id = el.getAttribute('id');
    if (id && o.anchors?.has(id)) {
      flush();
      o.onAnchor?.(id, paras.length);
    }
    if (tag === 'BR') {
      buf += '\n';
      return;
    }
    const cls = el.getAttribute('class') ?? '';
    const lineEl = /(^|\s)(line|l|verse-line|poem-line|stanza-line)(\s|$)/i.test(cls);
    const block = BLOCK.has(tag) && !lineEl;
    if (block) flush();
    // Page markers: id="page_102", id="p102", id="pg102".
    const pm = id?.match(/^(?:page|pg|p)[_-]?(\d+|[ivxlc]+)$/i);
    if (pm) {
      page = pm[1];
      if (!buf.trim()) paraPage = page;
    }
    if (/^H[1-6]$/.test(tag)) heading = true;
    if (tag === 'PRE' || /(^|\s)(poem|verse|stanza|line|poetry|lg)(\s|$)/i.test(cls)) verse = true;
    // <span class="line"> or <p class="line"> inside a poem is a verse line.
    if (lineEl) {
      if (buf.trim() && !buf.endsWith('\n')) buf += '\n';
      verse = true;
    }
    const keepsLines = tag === 'PRE' || /white-space\s*:\s*pre(-wrap|-line)?\b/i.test(el.getAttribute('style') ?? '');
    if (keepsLines) pre++;
    for (const c of Array.from(el.childNodes)) visit(c);
    if (keepsLines) pre--;
    if (lineEl) buf += '\n';
    if (block) flush();
  };

  const start = 'body' in root && root.body ? root.body : root;
  visit(start as Node);
  flush();
  return paras;
}

export function parseHtmlString(html: string, type: DOMParserSupportedType = 'text/html'): Document {
  return new DOMParser().parseFromString(html, type);
}
