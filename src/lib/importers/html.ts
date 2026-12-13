import type { Para } from '../types';

const BLOCK = new Set([
  'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BLOCKQUOTE', 'PRE', 'TR', 'DD', 'DT',
  'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'ASIDE', 'FIGCAPTION', 'TABLE', 'UL', 'OL', 'DL',
  'BODY', 'MAIN', 'NAV', 'FIGURE', 'HR', 'TD', 'TH', 'ADDRESS', 'CENTER',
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
}

function isFootnoteRef(el: Element): boolean {
  const type = el.getAttribute('epub:type') ?? el.getAttribute('role') ?? '';
  if (/noteref|doc-noteref/.test(type)) return true;
  if (el.tagName === 'SUP') {
    const t = el.textContent?.trim() ?? '';
    return /^[\d*†‡§a-z]{1,4}$/i.test(t) || !!el.querySelector('a[href*="#"]');
  }
  if (el.tagName === 'A') {
    const t = el.textContent?.trim() ?? '';
    const href = el.getAttribute('href') ?? '';
    return /^\[?\d{1,3}\]?$/.test(t) && href.includes('#');
  }
  return false;
}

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

  const flush = () => {
    const text = buf.replace(/[ \t\r\f\v]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
    if (text) {
      const multi = text.includes('\n');
      paras.push({ text, heading: heading && text.length < 160 ? true : undefined, verse: verse || multi ? true : undefined, page: paraPage ?? page });
    }
    paraPage = undefined;
    buf = '';
    heading = false;
    verse = false;
  };

  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      buf += (node.nodeValue ?? '').replace(/\s+/g, ' ');
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName.toUpperCase();
    if (SKIP.has(tag)) return;
    // Project Gutenberg's licence header and footer in its HTML and EPUB editions.
    if (el.id === 'pg-header' || el.id === 'pg-footer' || el.classList?.contains('pg-boilerplate')) return;
    if (o.removeFootnoteMarkers && isFootnoteRef(el)) return;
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
    for (const c of Array.from(el.childNodes)) visit(c);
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
