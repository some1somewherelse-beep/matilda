import JSZip from 'jszip';
import type { Chapter, ParsedBook, Para } from '../types';
import { walkHtml, type WalkOptions } from './html';
import { chaptersFromHeadings, chaptersFromText, evenSections, pickStructure, wordCount } from './structure';
import { epubAuthor, epubEdition } from './edition';
import { buildNoteIndex, byId, onlyNotesLeft } from './notes';
import { coverCandidates, imageType, pageImageRefs, type ManifestItem } from '../cover';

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

export async function parseEpub(data: ArrayBuffer, o: WalkOptions): Promise<ParsedBook & { coverImages?: Blob[] }> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch {
    throw new Error('This file isn’t a readable EPUB. It may be damaged or only partly downloaded; try downloading it again.');
  }
  const encryption = await zip.file('META-INF/encryption.xml')?.async('string');
  // Font obfuscation is harmless; encrypted chapter files mean DRM.
  if (encryption && /<(\w+:)?CipherReference[^>]*URI="[^"]*\.x?html?"/i.test(encryption)) {
    throw new Error('This EPUB is copy-protected (DRM), so its text can’t be read outside the store’s own app. A DRM-free copy of the book will work.');
  }
  const container = await zip.file('META-INF/container.xml')?.async('string');
  if (!container) throw new Error('This EPUB is missing its container file, so it may be damaged.');
  const opfPath = xml(container).getElementsByTagName('rootfile')[0]?.getAttribute('full-path') ?? '';
  const opfText = await zip.file(opfPath)?.async('string');
  if (!opfText) throw new Error('This EPUB is missing its package file, so it may be damaged.');
  const opf = xml(opfText);

  const meta = (tag: string) => opf.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', tag)[0]?.textContent?.trim();
  const title = meta('title') || 'Untitled';
  const author = epubAuthor(opf);
  const edition = epubEdition(opf);

  const manifest = new Map<string, { href: string; type: string }>();
  for (const i of Array.from(opf.getElementsByTagName('item'))) {
    manifest.set(i.getAttribute('id') ?? '', { href: resolve(opfPath, i.getAttribute('href') ?? ''), type: i.getAttribute('media-type') ?? '' });
  }
  const spine = Array.from(opf.getElementsByTagName('itemref'))
    .filter((r) => r.getAttribute('linear') !== 'no')
    .map((r) => manifest.get(r.getAttribute('idref') ?? ''))
    .filter((x): x is { href: string; type: string } => !!x && /html|xml/.test(x.type));

  const toc = (await readToc(zip, opf, opfPath)).filter((t) => t.title);

  // Load every spine document once.
  const docs: { href: string; doc: Document }[] = [];
  for (const item of spine) {
    const text = await zip.file(item.href)?.async('string');
    if (!text) continue;
    let doc = xml(text, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length) doc = xml(text, 'text/html');
    docs.push({ href: item.href, doc });
  }

  // The edition's notes, which often sit in a notes file of their own (sometimes left out of the reading order).
  const notes = await noteIndex(zip, docs);

  // Many converted books (Calibre from PDF, for example) have a useless TOC
  // but a printed contents page full of links. Collect those as well.
  const contents = findContentsPage(docs);
  const candidates: TocEntry[][] = [toc, contents].filter((c) => c.length >= 2);

  // Walk every document, recording where each candidate anchor lands.
  const anchorsByFile = new Map<string, Set<string>>();
  for (const list of candidates)
    for (const e of list) {
      if (!e.frag) continue;
      if (!anchorsByFile.has(e.file)) anchorsByFile.set(e.file, new Set());
      anchorsByFile.get(e.file)!.add(e.frag);
    }
  const allParas: Para[] = [];
  const fileStart = new Map<string, number>();
  const anchorAt = new Map<string, number>();
  for (const { href, doc } of docs) {
    fileStart.set(href, allParas.length);
    const base = allParas.length;
    let paras = walkHtml(doc, {
      ...o,
      notes: notes.index,
      anchors: anchorsByFile.get(href),
      onAnchor: (id, at) => {
        if (!anchorAt.has(`${href}#${id}`)) anchorAt.set(`${href}#${id}`, base + at);
      },
    });
    // A notes file is left with only its "Notes" heading: it isn't a chapter.
    if (notes.docs.has(doc) && onlyNotesLeft(paras)) paras = [];
    allParas.push(...paras);
  }

  const fromEntries = (list: TocEntry[]): Chapter[] => {
    const starts: { at: number; title: string }[] = [];
    for (const e of list) {
      const at = e.frag ? (anchorAt.get(`${e.file}#${e.frag}`) ?? fileStart.get(e.file)) : fileStart.get(e.file);
      if (at !== undefined) starts.push({ at, title: e.title });
    }
    starts.sort((x, y) => x.at - y.at);
    const out: Chapter[] = [];
    if (starts.length && starts[0].at > 0) out.push({ title: 'Opening pages', paras: allParas.slice(0, starts[0].at) });
    starts.forEach((st, k) => {
      const end = k + 1 < starts.length ? starts[k + 1].at : allParas.length;
      if (end > st.at) out.push({ title: st.title, paras: allParas.slice(st.at, end) });
    });
    return out;
  };

  const options: Chapter[][] = candidates.map(fromEntries);
  options.push(chaptersFromText(allParas));
  if (!options.slice(0, candidates.length).some((o) => o.length >= 2)) {
    // No usable contents: try the book's own files, then its headings.
    const files: Chapter[] = [];
    docs.forEach(({ href }, k) => {
      const from = fileStart.get(href)!;
      const to = k + 1 < docs.length ? fileStart.get(docs[k + 1].href)! : allParas.length;
      const paras = allParas.slice(from, to);
      if (!paras.length) return;
      // A cover or title page joins the file after it.
      const prev = files[files.length - 1];
      if (prev && wordCount(prev.paras) < 40) {
        prev.paras.push(...paras);
        if (/^Section \d+$/.test(prev.title)) prev.title = fileTitle(paras, files.length);
      } else files.push({ title: fileTitle(paras, files.length + 1), paras });
    });
    options.push(files, chaptersFromHeadings(allParas, 'Opening pages'));
  }
  const chapters = pickStructure(options);
  // A cover is a nicety: a book whose cover can't be found or read still imports.
  const coverImages = await findCover(zip, opf, opfPath, spine[0]?.href).catch(() => undefined);
  return {
    title,
    author,
    edition,
    chapters: chapters.length >= 2 || wordCount(allParas) <= 3500 ? chapters : evenSections(allParas, title),
    ...(coverImages?.length ? { coverImages } : {}),
  };
}

/** The pictures that may be the book's cover, best first (at most three), read from the EPUB. */
async function findCover(zip: JSZip, opf: Document, opfPath: string, firstPage?: string): Promise<Blob[]> {
  const items: ManifestItem[] = Array.from(opf.getElementsByTagName('item')).map((i) => ({
    id: i.getAttribute('id') ?? '',
    href: resolve(opfPath, i.getAttribute('href') ?? ''),
    type: i.getAttribute('media-type') ?? '',
    properties: i.getAttribute('properties') ?? undefined,
  }));
  const metaCover = Array.from(opf.getElementsByTagName('meta'))
    .find((m) => m.getAttribute('name') === 'cover')
    ?.getAttribute('content')
    ?.trim();
  const ref = Array.from(opf.getElementsByTagName('reference')).find((r) => (r.getAttribute('type') ?? '').toLowerCase() === 'cover');
  const guideHref = ref?.getAttribute('href') ? resolve(opfPath, ref.getAttribute('href')!) : undefined;
  const imagesIn = async (page?: string) => {
    const html = page && /\.x?html?$/i.test(page) ? await zip.file(page)?.async('string') : undefined;
    return html ? pageImageRefs(html).map((src) => resolve(page!, src)) : [];
  };
  const guideImages = await imagesIn(guideHref);
  const firstPageImages: { href: string; size: number }[] = [];
  for (const href of (await imagesIn(firstPage)).slice(0, 8)) {
    const bytes = await zip.file(href)?.async('uint8array');
    if (bytes) firstPageImages.push({ href, size: bytes.byteLength });
  }
  const out: Blob[] = [];
  for (const href of coverCandidates({ items, metaCover, guideHref, guideImages, firstPageImages }).slice(0, 3)) {
    const bytes = await zip.file(href)?.async('uint8array');
    const type = items.find((i) => i.href === href && /^image\//.test(i.type))?.type ?? imageType(href);
    if (bytes?.byteLength) out.push(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
  }
  return out;
}

/** Notes across the book's files, loading any notes file that isn't in the reading order. */
async function noteIndex(zip: JSZip, docs: { href: string; doc: Document }[]) {
  const byHref = new Map(docs.map((d) => [d.href, d.doc]));
  const hrefOf = new Map(docs.map((d) => [d.doc, d.href]));
  const extra = new Set<string>();
  for (const { href, doc } of docs) {
    const links = doc.getElementsByTagName('a');
    for (let i = 0; i < links.length; i++) {
      const raw = links[i].getAttribute('href') || '';
      if (!raw.includes('#') || raw.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
      const file = resolve(href, raw);
      if (!byHref.has(file) && /\.x?html?$/i.test(file) && zip.file(file)) extra.add(file);
    }
  }
  const all = docs.map((d) => d.doc);
  for (const file of extra) {
    const text = await zip.file(file)?.async('string');
    if (!text) continue;
    let doc = xml(text, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length) doc = xml(text, 'text/html');
    byHref.set(file, doc);
    hrefOf.set(doc, file);
    all.push(doc);
  }
  const index = buildNoteIndex(all, (from, href) => {
    const base = hrefOf.get(from);
    if (base === undefined) return null;
    const doc = href.startsWith('#') ? from : byHref.get(resolve(base, href));
    const frag = href.slice(href.indexOf('#') + 1);
    if (!doc || !frag) return null;
    let id = frag;
    try {
      id = decodeURIComponent(frag);
    } catch {
      /* keep it as written */
    }
    return byId(doc, id);
  });
  return { index, docs: new Set(Array.from(index.skip, (e) => e.ownerDocument)) };
}

/** A chapter title from a file's first heading, else its number. */
function fileTitle(paras: Para[], n: number): string {
  const h = paras.slice(0, 6).find((p) => p.heading);
  return h ? h.text.replace(/\s+/g, ' ').trim().slice(0, 80) : `Section ${n}`;
}

/**
 * A printed contents page: one document whose links mostly point forward to
 * other documents in the book. Notes pages link backwards, so they're skipped.
 */
function findContentsPage(docs: { href: string; doc: Document }[]): TocEntry[] {
  const order = new Map(docs.map((d, i) => [d.href, i]));
  let best: TocEntry[] = [];
  docs.forEach(({ href, doc }, i) => {
    if (i > docs.length / 2) return;
    const links = Array.from(doc.getElementsByTagName('a'));
    const entries: TocEntry[] = [];
    let forward = 0;
    for (const a of links) {
      const raw = a.getAttribute('href') ?? '';
      if (!raw || /^[a-z]+:/i.test(raw)) continue;
      const file = resolve(href, raw);
      const target = order.get(file);
      if (target === undefined || file === href) continue;
      if (target > i) forward++;
      let text = (a.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!text) {
        const block = a.closest('p, li, div, h1, h2, h3, h4, h5, h6, td');
        text = block ? spacedText(block) : '';
      }
      if (!text || /^\[?\d{1,3}\]?$/.test(text)) continue;
      entries.push({ title: text, file, frag: raw.split('#')[1] });
    }
    const files = new Set(entries.map((e) => e.file));
    if (entries.length >= 5 && files.size >= 3 && forward / entries.length > 0.7 && entries.length > best.length) best = entries;
  });
  return best;
}

/** Text of an element with a space between child elements ("BOOK 1" + "The Boy"). */
function spacedText(el: Element): string {
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) parts.push(n.nodeValue ?? '');
    else
      n.childNodes.forEach((c) => {
        walk(c);
        if (c.nodeType === 1) parts.push(' ');
      });
  };
  walk(el);
  return parts.join('').replace(/\s+/g, ' ').trim();
}
