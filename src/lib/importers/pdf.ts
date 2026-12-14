import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Chapter, ParsedBook, Para } from '../types';
import { hyphenWords, joinBroken, stripRunningHeads, type HyphenWords } from '../clean';
import { autoChapters, parasFromLines } from './structure';
import { pdfEdition } from './edition';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

interface Line {
  text: string;
  x: number;
  y: number;
  width: number;
  size: number;
}

interface PagePara extends Para {
  pg: number;
  y: number;
}

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

async function pageLines(page: pdfjs.PDFPageProxy): Promise<Line[]> {
  const content = await page.getTextContent();
  const items = content.items.filter((i): i is Extract<typeof i, { str: string }> => 'str' in i && i.str.trim().length > 0);
  const rows: { y: number; parts: { x: number; s: string; w: number; size: number }[] }[] = [];
  for (const it of items) {
    const [a, b, , , x, y] = it.transform as number[];
    const size = Math.hypot(a, b) || it.height || 10;
    let row = rows.find((r) => Math.abs(r.y - y) < size * 0.45);
    if (!row) {
      row = { y, parts: [] };
      rows.push(row);
    }
    row.parts.push({ x, s: it.str, w: it.width, size });
  }
  rows.sort((p, q) => q.y - p.y);
  return rows.map((r) => {
    r.parts.sort((p, q) => p.x - q.x);
    let text = '';
    let end = -Infinity;
    for (const p of r.parts) {
      const gap = p.x - end;
      if (text && gap > p.size * 0.15 && !text.endsWith(' ') && !p.s.startsWith(' ')) text += gap > p.size * 2.5 ? '   ' : ' ';
      text += p.s;
      end = p.x + p.w;
    }
    const x = r.parts[0].x;
    return { text: text.replace(/\s+$/, ''), x, y: r.y, width: end - x, size: median(r.parts.map((p) => p.size)) };
  });
}

function pageParas(lines: Line[], page: number, bodySize: number, hw?: HyphenWords): PagePara[] {
  if (!lines.length) return [];
  const left = median(lines.map((l) => l.x));
  const maxW = Math.max(...lines.map((l) => l.width));
  const spacing =
    median(
      lines
        .slice(1)
        .map((l, i) => lines[i].y - l.y)
        .filter((g) => g > 0),
    ) || bodySize * 1.2;
  const verseLike = lines.filter((l) => l.width < maxW * 0.8).length / lines.length > 0.55 && lines.length > 6;

  const out: PagePara[] = [];
  let block: Line[] = [];
  const flush = () => {
    if (!block.length) return;
    const isHeading = block.length <= 2 && block[0].size > bodySize * 1.2 && block.map((l) => l.text).join(' ').length < 90;
    if (isHeading) out.push({ text: block.map((l) => l.text).join(' '), heading: true, pg: page, y: block[0].y });
    else if (verseLike) out.push({ text: block.map((l) => l.text).join('\n'), verse: true, pg: page, y: block[0].y });
    else
      for (const p of parasFromLines(
        block.map((l) => l.text),
        hw,
      ))
        out.push({ ...p, pg: page, y: block[0].y });
    block = [];
  };
  lines.forEach((l, i) => {
    const prev = lines[i - 1];
    if (prev) {
      const gap = prev.y - l.y;
      const bigGap = gap > spacing * 1.6;
      const sizeChange = Math.abs(l.size - prev.size) > bodySize * 0.2;
      const indented = !verseLike && l.x > left + bodySize * 0.8 && prev.x <= left + bodySize * 0.5;
      const prevShort = !verseLike && prev.width < maxW * 0.7 && /[.!?:"”’]$/.test(prev.text);
      if (bigGap || sizeChange || indented || prevShort) flush();
    }
    block.push(l);
  });
  flush();
  return out;
}

export async function parsePdf(data: ArrayBuffer, fallbackTitle: string, onProgress?: (f: number) => void): Promise<ParsedBook> {
  // Each document gets its own pdf.js worker: destroy it when done, or it stays alive until the page reloads.
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  try {
    const doc = await task.promise.catch((e: Error) => {
      if (e?.name === 'PasswordException') throw new Error('This PDF is password-protected. Open it, save an unprotected copy, and add that instead.');
      throw new Error('This file isn’t a readable PDF. It may be damaged or only partly downloaded.');
    });
    return await readPdf(doc, fallbackTitle, onProgress);
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

async function readPdf(doc: pdfjs.PDFDocumentProxy, fallbackTitle: string, onProgress?: (f: number) => void): Promise<ParsedBook> {
  const meta = await doc.getMetadata().catch(() => null);
  const info = (meta?.info ?? {}) as { Title?: string; Author?: string; Custom?: Record<string, unknown> };

  const pages: Line[][] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    pages.push(await pageLines(page));
    page.cleanup();
    onProgress?.(i / doc.numPages);
  }
  const chars = pages.reduce((n, p) => n + p.reduce((m, l) => m + l.text.length, 0), 0);
  if (chars < doc.numPages * 40) {
    throw new Error(
      'This PDF looks like scanned page images with no text layer. Run it through OCR first (for example in Adobe Acrobat or Google Drive), then import it again.',
    );
  }

  // Remove running heads and footers by comparing text, keeping positions.
  // Large-type lines are headings, even when a running head repeats their words.
  const bodySize = median(pages.flat().map((l) => l.size)) || 10;
  const kept = stripRunningHeads(pages.map((p) => p.map((l) => l.text)));
  const cleanPages = pages.map((p, i) => {
    const keep = new Set(kept[i]);
    return p.filter((l) => keep.has(l.text) || l.size > bodySize * 1.25);
  });

  const hw = hyphenWords(cleanPages.map((p) => p.map((l) => l.text).join('\n')).join('\n'));
  const paras: PagePara[] = [];
  cleanPages.forEach((lines, i) => {
    const pp = pageParas(lines, i, bodySize, hw);
    // Join a paragraph that runs across a page break.
    const last = paras[paras.length - 1];
    const first = pp[0];
    if (last && first && !last.heading && !first.heading && !last.verse && !first.verse && !/[.!?:"”’]$/.test(last.text) && /^\p{Ll}/u.test(first.text)) {
      // Only the join itself can be a broken word ("pre- and post-war" elsewhere stays as written).
      last.text = /\p{Ll}[-‐]$/u.test(last.text) ? joinBroken(last.text, first.text, hw) : last.text + ' ' + first.text;
      pp.shift();
    }
    paras.push(...pp);
  });

  // Printed page numbers (PDF page labels) when the file has them.
  const labels = await doc.getPageLabels().catch(() => null);
  for (const p of paras) p.page = labels?.[p.pg] || String(p.pg + 1);

  const title = info.Title?.trim() || fallbackTitle;
  const author = info.Author?.trim() || undefined;
  const chapters = await outlineChapters(doc, paras);
  return {
    title,
    author,
    edition: pdfEdition(meta?.metadata, info.Custom),
    chapters:
      chapters ??
      autoChapters(
        paras.map(({ text, verse, heading, page }) => ({ text, verse, heading, page })),
        title,
      ),
  };
}

/** Use the PDF's bookmarks as chapters when it has them. */
async function outlineChapters(doc: pdfjs.PDFDocumentProxy, paras: PagePara[]): Promise<Chapter[] | null> {
  const outline = await doc.getOutline().catch(() => null);
  if (!outline?.length) return null;
  let nodes = outline;
  if (nodes.length < 3) {
    const deeper = nodes.flatMap((n) => [n, ...(n.items ?? [])]);
    if (deeper.length > nodes.length) nodes = deeper;
  }
  const starts: { title: string; page: number; y: number | null }[] = [];
  for (const n of nodes) {
    try {
      const dest = typeof n.dest === 'string' ? await doc.getDestination(n.dest) : n.dest;
      if (!dest) continue;
      const page = typeof dest[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0]);
      const y = dest[1]?.name === 'XYZ' && typeof dest[3] === 'number' ? dest[3] : null;
      starts.push({ title: n.title.trim(), page, y });
    } catch {
      /* unresolvable bookmark: skip */
    }
  }
  if (starts.length < 2) return null;
  starts.sort((a, b) => a.page - b.page || (b.y ?? 1e9) - (a.y ?? 1e9));

  const startIdx = starts.map((s) => {
    const i = paras.findIndex((p) => p.pg > s.page || (p.pg === s.page && (s.y === null || p.y <= s.y + 2)));
    return i === -1 ? paras.length : i;
  });
  const chapters: Chapter[] = [];
  if (startIdx[0] > 0) chapters.push({ title: 'Opening pages', paras: paras.slice(0, startIdx[0]) });
  starts.forEach((s, k) => {
    const from = startIdx[k];
    const to = k + 1 < starts.length ? startIdx[k + 1] : paras.length;
    if (to > from) chapters.push({ title: s.title || `Section ${k + 1}`, paras: paras.slice(from, to) });
  });
  return chapters.length >= 2
    ? chapters.map((c) => ({ ...c, paras: c.paras.map(({ text, verse, heading, page }) => ({ text, verse, heading, page })) }))
    : null;
}
