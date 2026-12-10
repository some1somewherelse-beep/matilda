import JSZip from 'jszip';
import type { Chapter, ParsedBook, Para } from '../types';
import { walkHtml, type WalkOptions } from './html';
import { chaptersFromHeadings } from './structure';

interface TocEntry {
  title: string;
  file: string;
  frag?: string;
}

function resolve(base: string, href: string): string {
  const clean = decodeURIComponent(href.split('#')[0]);
  if (!clean) return base;
  const parts = base.split('/');
  parts.pop();
  for (const seg of clean.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

function xml(text: string, type: DOMParserSupportedType = 'application/xml'): Document {
  return new DOMParser().parseFromString(text, type);
}

/** Read the table of contents from EPUB 3 nav or EPUB 2 NCX. */
async function readToc(zip: JSZip, opf: Document, opfPath: string): Promise<TocEntry[]> {
  const items = Array.from(opf.getElementsByTagName('item'));
  const nav = items.find((i) => (i.getAttribute('properties') ?? '').split(/\s+/).includes('nav'));
  if (nav) {
    const navPath = resolve(opfPath, nav.getAttribute('href') ?? '');
    const text = await zip.file(navPath)?.async('string');
    if (text) {
      const doc = xml(text, 'application/xhtml+xml');
      const navs = Array.from(doc.getElementsByTagName('nav'));
      const toc = navs.find((n) => /toc/.test(n.getAttribute('epub:type') ?? n.getAttribute('type') ?? '')) ?? navs[0];
      if (toc) {
        const out = Array.from(toc.getElementsByTagName('a')).map((a) => {
          const href = a.getAttribute('href') ?? '';
          return { title: (a.textContent ?? '').replace(/\s+/g, ' ').trim(), file: resolve(navPath, href), frag: href.split('#')[1] };
        });
        if (out.length) return out;
      }
    }
  }
  const spine = opf.getElementsByTagName('spine')[0];
  const ncxId = spine?.getAttribute('toc');
  const ncx = items.find((i) => i.getAttribute('id') === ncxId) ?? items.find((i) => i.getAttribute('media-type') === 'application/x-dtbncx+xml');
  if (ncx) {
    const ncxPath = resolve(opfPath, ncx.getAttribute('href') ?? '');
    const text = await zip.file(ncxPath)?.async('string');
    if (text) {
      const doc = xml(text);
      return Array.from(doc.getElementsByTagName('navPoint')).map((np) => {
        const label = np.getElementsByTagName('text')[0]?.textContent ?? '';
        const src = np.getElementsByTagName('content')[0]?.getAttribute('src') ?? '';
        return { title: label.replace(/\s+/g, ' ').trim(), file: resolve(ncxPath, src), frag: src.split('#')[1] };
      });
    }
  }
  return [];
}

export async function parseEpub(data: ArrayBuffer, o: WalkOptions): Promise<ParsedBook> {
  const zip = await JSZip.loadAsync(data);
  const container = await zip.file('META-INF/container.xml')?.async('string');
  if (!container) throw new Error('This EPUB is missing its container file, so it may be damaged.');
  const opfPath = xml(container).getElementsByTagName('rootfile')[0]?.getAttribute('full-path') ?? '';
  const opfText = await zip.file(opfPath)?.async('string');
  if (!opfText) throw new Error('This EPUB is missing its package file, so it may be damaged.');
  const opf = xml(opfText);

  const meta = (tag: string) => opf.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', tag)[0]?.textContent?.trim();
  const title = meta('title') || 'Untitled';
  const author = meta('creator');

  const manifest = new Map<string, { href: string; type: string }>();
  for (const i of Array.from(opf.getElementsByTagName('item'))) {
    manifest.set(i.getAttribute('id') ?? '', { href: resolve(opfPath, i.getAttribute('href') ?? ''), type: i.getAttribute('media-type') ?? '' });
  }
  const spine = Array.from(opf.getElementsByTagName('itemref'))
    .filter((r) => r.getAttribute('linear') !== 'no')
    .map((r) => manifest.get(r.getAttribute('idref') ?? ''))
    .filter((x): x is { href: string; type: string } => !!x && /html|xml/.test(x.type));

  const toc = await readToc(zip, opf, opfPath);
  // Keep only TOC entries we can place, in reading order.
  const byFile = new Map<string, TocEntry[]>();
  for (const t of toc) {
    if (!t.title) continue;
    if (!byFile.has(t.file)) byFile.set(t.file, []);
    byFile.get(t.file)!.push(t);
  }

  const chapters: Chapter[] = [];
  let cur: Chapter | null = null;
  const allParas: Para[] = [];

  for (const item of spine) {
    const text = await zip.file(item.href)?.async('string');
    if (!text) continue;
    let doc = xml(text, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length) doc = xml(text, 'text/html');
    const entries = byFile.get(item.href) ?? [];
    const fragTitles = new Map(entries.filter((e) => e.frag).map((e) => [e.frag!, e.title]));
    const whole = entries.find((e) => !e.frag);
    if (whole) {
      cur = { title: whole.title, paras: [] };
      chapters.push(cur);
    }
    const startMarks: { at: number; title: string }[] = [];
    const paras = walkHtml(doc, {
      ...o,
      anchors: new Set(fragTitles.keys()),
      onAnchor: (id, at) => startMarks.push({ at, title: fragTitles.get(id)! }),
    });
    allParas.push(...paras);
    let k = 0;
    paras.forEach((p, i) => {
      while (k < startMarks.length && startMarks[k].at === i) {
        // Two anchors at the same spot: keep the later (more specific) one.
        if (cur && cur.paras.length === 0 && chapters.length) cur.title = startMarks[k].title;
        else {
          cur = { title: startMarks[k].title, paras: [] };
          chapters.push(cur);
        }
        k++;
      }
      if (!cur) {
        cur = { title: 'Opening pages', paras: [] };
        chapters.push(cur);
      }
      cur.paras.push(p);
    });
  }

  let result = chapters.filter((c) => c.paras.length > 0);
  // Some EPUBs have no usable TOC: fall back to headings in the text.
  if (result.length <= 1 && allParas.some((p) => p.heading)) {
    result = chaptersFromHeadings(allParas, 'Opening pages');
  }
  return { title, author, chapters: result };
}
