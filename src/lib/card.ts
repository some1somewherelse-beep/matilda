/** Quote cards: a saved quote drawn as a 1080 × 1350 picture to share, in the reader's theme and font. */

import type { Quote } from './types';

export const CARD_W = 1080;
export const CARD_H = 1350;

export interface CardColours {
  paper: string;
  ink: string;
  soft: string;
  rule: string;
  accent: string;
}

/** Width of `text` set at `size` pixels. */
export type Measure = (text: string, size: number) => number;

/** The quote without quotation marks wrapped round the whole of it (the card draws its own). */
export function cardText(text: string): string {
  const t = text.trim();
  const m = t.match(/^[“"‘'](.*)[”"’']$/s);
  return (m && !/[“”"]/.test(m[1]) ? m[1] : t).trim();
}

/** Break text into lines no wider than `width`, keeping its own line breaks (verse); a word too long for a line is split. */
export function wrap(text: string, width: number, size: number, measure: Measure): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (measure(next, size) <= width) {
        line = next;
        continue;
      }
      if (line) out.push(line);
      line = word;
      // A word wider than the line goes over several.
      while (measure(line, size) > width && line.length > 1) {
        let n = line.length - 1;
        while (n > 1 && measure(line.slice(0, n), size) > width) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    out.push(line);
  }
  // Blank lines at either end (a quote that started or ended with a line break) take no room.
  while (out.length > 1 && !out[0]) out.shift();
  while (out.length > 1 && !out[out.length - 1]) out.pop();
  return out;
}

export interface Fit {
  size: number;
  lines: string[];
  /** The quote was too long even at the smallest size, so it ends with "…". */
  cut: boolean;
}

/** The largest size at which the quote fits the box; past the smallest size, as many lines as fit, ending "…". */
export function fitQuote(text: string, measure: Measure, box: { width: number; height: number }, sizes: number[], lineHeight = 1.4): Fit {
  for (const size of sizes) {
    const lines = wrap(text, box.width, size, measure);
    if (lines.length * size * lineHeight <= box.height) return { size, lines, cut: false };
  }
  const size = sizes[sizes.length - 1];
  const all = wrap(text, box.width, size, measure);
  const room = Math.max(1, Math.floor(box.height / (size * lineHeight)));
  const lines = all.slice(0, room);
  let last = lines[room - 1].replace(/[\s,;:.–—-]+$/, '');
  while (last && measure(`${last}…`, size) > box.width) last = last.replace(/\s*\S+$/, '');
  lines[room - 1] = `${last || lines[room - 1]}…`;
  return { size, lines, cut: true };
}

/** The lines under the quote: who wrote it, and where it comes from. */
export function cardSource(q: Pick<Quote, 'author' | 'bookTitle' | 'chapterTitle' | 'page' | 'lines'>): { by?: string; from: string } {
  const where = [
    q.bookTitle,
    q.chapterTitle && q.chapterTitle !== q.bookTitle ? q.chapterTitle : '',
    q.page ? `p. ${q.page}` : '',
    q.lines ? `ll. ${q.lines}` : '',
  ]
    .filter(Boolean)
    .join(', ');
  return { by: q.author?.trim() || undefined, from: where };
}

/** Words for people who can't see the picture. */
export function cardAlt(q: Pick<Quote, 'text' | 'author' | 'bookTitle' | 'chapterTitle' | 'page' | 'lines'>): string {
  const s = cardSource(q);
  return `Quote card: “${cardText(q.text)}” ${s.by ? `${s.by}, ` : ''}${s.from}.`;
}

const SIZES = [72, 66, 60, 54, 48, 44, 40, 36, 32];

/** Wait for the reading font to arrive, but not for long: a card in a fallback font beats no card. */
export async function fontReady(stack: string): Promise<void> {
  const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts?.load) return;
  const all = Promise.all([fonts.load(`400 64px ${stack}`, 'Aa“'), fonts.load(`italic 400 32px ${stack}`, 'Aa')]).catch(() => undefined);
  await Promise.race([all, new Promise((r) => window.setTimeout(r, 1500))]);
}

/** Draw the card onto a canvas (sized to 1080 × 1350 here). */
export function drawCard(canvas: HTMLCanvasElement, q: Quote, c: CardColours, stack: string): void {
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const g = canvas.getContext('2d');
  if (!g) return;
  const font = (size: number, style = '') => `${style} 400 ${size}px ${stack}`.trim();
  const measure: Measure = (t, size) => {
    g.font = font(size);
    return g.measureText(t).width;
  };
  const X = 128;
  const W = CARD_W - X * 2;

  g.fillStyle = c.paper;
  g.fillRect(0, 0, CARD_W, CARD_H);
  // A hairline frame, like a page's margin.
  g.strokeStyle = c.rule;
  g.lineWidth = 2;
  g.strokeRect(48, 48, CARD_W - 96, CARD_H - 96);

  // Source, measured first so the quote knows how much room it has.
  const src = cardSource(q);
  const fromLines = wrap(src.from, W, 34, (t, s) => {
    g.font = font(s, 'italic');
    return g.measureText(t).width;
  });
  const fromShown = fromLines.length > 2 ? [fromLines[0], `${fromLines[1].replace(/[\s,]+$/, '')}…`] : fromLines;
  const srcH = (src.by ? 56 : 0) + fromShown.length * 46;
  const GAP = 80;

  // The quote and its source sit together, in the middle of the page below the quotation mark.
  const TOP = 330;
  const BOTTOM = 1160;
  const fit = fitQuote(cardText(q.text), measure, { width: W, height: BOTTOM - TOP - GAP - srcH }, SIZES);
  const lh = fit.size * 1.4;
  const blockH = fit.lines.length * lh + GAP + srcH;
  const qTop = TOP + Math.max(0, (BOTTOM - TOP - blockH) / 2);

  // The large opening quotation mark.
  g.fillStyle = c.accent;
  g.font = font(300);
  g.textBaseline = 'alphabetic';
  g.fillText('“', X - 14, qTop + 30);

  g.fillStyle = c.ink;
  g.font = font(fit.size);
  g.textBaseline = 'top';
  fit.lines.forEach((line, i) => g.fillText(line, X, qTop + i * lh + (lh - fit.size) / 2));

  // A short rule, then who and where.
  let y = qTop + fit.lines.length * lh + GAP;
  g.fillStyle = c.accent;
  g.fillRect(X, y - 40, 72, 4);
  if (src.by) {
    g.fillStyle = c.ink;
    g.font = font(40);
    g.fillText(src.by, X, y);
    y += 56;
  }
  g.fillStyle = c.soft;
  g.font = font(34, 'italic');
  fromShown.forEach((line, i) => g.fillText(line, X, y + i * 46));

  // The Matilda wordmark, pivot letter marked as the reader marks it.
  const parts: [string, string][] = [
    ['Ma', c.soft],
    ['t', c.accent],
    ['ilda', c.soft],
  ];
  g.font = font(36);
  g.textBaseline = 'alphabetic';
  const total = parts.reduce((n, [t]) => n + g.measureText(t).width, 0);
  let x = CARD_W - X - total;
  for (const [t, colour] of parts) {
    g.fillStyle = colour;
    g.fillText(t, x, CARD_H - 112);
    x += g.measureText(t).width;
  }
}
