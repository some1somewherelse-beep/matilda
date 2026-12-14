/**
 * Book covers: finding an EPUB's cover image, and making the small thumbnail Matilda keeps.
 * The finding is plain logic on what the EPUB's package file says; the thumbnail needs a browser.
 */
import { getCover, saveCover } from './storage';

export interface ManifestItem {
  id: string;
  /** Path inside the EPUB, already resolved against the package file. */
  href: string;
  type: string;
  properties?: string;
}

export interface CoverClues {
  items: ManifestItem[];
  /** EPUB 2: <meta name="cover" content="…">, usually an item id (sometimes a path). */
  metaCover?: string;
  /** <guide><reference type="cover"> href, resolved. */
  guideHref?: string;
  /** Images in the guide's cover page, resolved, in page order. */
  guideImages?: string[];
  /** Images in the first page of the reading order, resolved, with their size in bytes. */
  firstPageImages?: { href: string; size: number }[];
}

/** Images this small on the opening page are ornaments or logos, not covers. */
export const MIN_FIRST_PAGE_COVER = 30 * 1024;

const isImage = (i: ManifestItem | undefined): i is ManifestItem => !!i && /^image\//i.test(i.type);
const looksLikeImage = (href: string) => /\.(jpe?g|png|gif|webp|svg|bmp|avif)$/i.test(href);

/**
 * Where the cover might be, best first: the EPUB 3 cover-image item, the EPUB 2 cover meta,
 * the first image on the guide's cover page, an image called "cover", and finally the first
 * sizeable image on the book's first page (PDF conversions often have only that).
 */
export function coverCandidates(c: CoverClues): string[] {
  const out: string[] = [];
  const push = (href?: string) => {
    if (href && !out.includes(href)) out.push(href);
  };
  const byId = (id: string) => c.items.find((i) => i.id === id);
  const byHref = (href: string) => c.items.find((i) => i.href === href);

  push(c.items.find((i) => isImage(i) && (i.properties ?? '').split(/\s+/).includes('cover-image'))?.href);

  if (c.metaCover) {
    const item = byId(c.metaCover) ?? c.items.find((i) => i.href === c.metaCover || i.href.endsWith(`/${c.metaCover}`));
    if (isImage(item)) push(item.href);
  }

  if (c.guideHref) {
    const item = byHref(c.guideHref);
    if (isImage(item) || (!item && looksLikeImage(c.guideHref))) push(c.guideHref);
    else push(c.guideImages?.[0]);
  }

  push(c.items.find((i) => isImage(i) && /cover/i.test(`${i.id} ${i.href.split('/').pop()}`))?.href);

  push(c.firstPageImages?.find((i) => i.size >= MIN_FIRST_PAGE_COVER)?.href);
  return out;
}

/** The images a page shows, in order, as written: <img src> and SVG <image href>/<image xlink:href>. */
export function pageImageRefs(html: string): string[] {
  const out: string[] = [];
  const re = /<(img|image)\b[^>]*?\s(?:src|xlink:href|href)\s*=\s*(["'])(.*?)\2/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const ref = m[3].trim();
    if (ref && !/^data:/i.test(ref) && !out.includes(ref)) out.push(ref);
  }
  return out;
}

/** The MIME type for an image path, when the manifest doesn't say. */
export function imageType(href: string): string {
  const ext = (href.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase();
  return (
    {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      gif: 'image/gif',
      webp: 'image/webp',
      svg: 'image/svg+xml',
      bmp: 'image/bmp',
      avif: 'image/avif',
    }[ext] ?? 'application/octet-stream'
  );
}

/** Thumbnail size: at most 240 px wide (never wider than the picture), and not absurdly tall. */
export function thumbSize(w: number, h: number, maxW = 240, maxH = 400): { w: number; h: number } {
  if (!(w > 0 && h > 0)) return { w: 0, h: 0 };
  const scale = Math.min(1, maxW / w, maxH / h);
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/* ---- Browser only ---- */

/** Decode a picture: createImageBitmap, or an <img> for SVG and anything it can't take. */
async function decode(blob: Blob): Promise<{ src: CanvasImageSource; w: number; h: number; done: () => void } | null> {
  try {
    const bmp = await createImageBitmap(blob);
    return { src: bmp, w: bmp.width, h: bmp.height, done: () => bmp.close() };
  } catch {
    /* try an <img> instead */
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 240;
    const h = img.naturalHeight || 360;
    return { src: img, w, h, done: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/** A small JPEG of a picture as a data URL, or null when it can't be read. */
export async function makeThumb(blob: Blob): Promise<string | null> {
  const pic = await decode(blob);
  if (!pic) return null;
  try {
    const { w, h } = thumbSize(pic.w, pic.h);
    if (!w) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // JPEG has no transparency: put see-through covers on white paper.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(pic.src, 0, 0, w, h);
    const data = canvas.toDataURL('image/jpeg', 0.82);
    return data.startsWith('data:image/jpeg') ? data : null;
  } catch {
    return null;
  } finally {
    pic.done();
  }
}

/** The first of several pictures that can be read, as a thumbnail. */
export async function firstThumb(blobs: Blob[] | undefined): Promise<string | null> {
  for (const b of blobs ?? []) {
    const t = await makeThumb(b);
    if (t) return t;
  }
  return null;
}

/** Tell open views that a book's cover changed. */
export const coverChanged = (bookId: string) => window.dispatchEvent(new CustomEvent('matilda:cover', { detail: bookId }));

/**
 * Keep the cover found in a book file as the book's cover, unless the reader chose their own.
 * Adding the same EPUB again refreshes it.
 */
export async function keepFileCover(bookId: string, images: Blob[] | undefined): Promise<void> {
  if (!images?.length || (await getCover(bookId))?.own) return;
  const data = await firstThumb(images).catch(() => null);
  if (!data) return;
  await saveCover(bookId, data);
  coverChanged(bookId);
}
