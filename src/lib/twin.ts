import type { Chapter } from './types';

const wordsOf = (chapters: Chapter[]) =>
  chapters.flatMap((c) =>
    c.paras.flatMap((p) =>
      p.text
        .toLowerCase()
        .replace(/[‘’`]/g, "'")
        .replace(/[^\p{L}\p{N}'\s]+/gu, ' ')
        .split(/\s+/)
        .filter(Boolean),
    ),
  );

const N = 5;

const grams = (w: string[]) => {
  const out = new Set<string>();
  for (let i = 0; i + N <= w.length; i++) out.add(w.slice(i, i + N).join(' '));
  return out;
};

/** Share of one set's members that are in the other. */
const containment = (a: Set<string>, b: Set<string>) => {
  let hit = 0;
  for (const g of a) if (b.has(g)) hit++;
  return a.size ? hit / a.size : 1;
};

/**
 * Whether two imports hold the same text: the same book added again (perhaps renamed, or read by a
 * newer version of the importer), not a different book or translation that happens to share a title
 * or a template. Nearly every run of five words in each must appear in the other.
 */
export function sameText(a: Chapter[], b: Chapter[]): boolean {
  const wa = wordsOf(a);
  const wb = wordsOf(b);
  if (!wa.length || !wb.length) return false;
  if (Math.min(wa.length, wb.length) / Math.max(wa.length, wb.length) < 0.8) return false;
  if (wa.length < N || wb.length < N) return wa.join(' ') === wb.join(' ');
  if (wa.length === wb.length && wa.every((w, i) => w === wb[i])) return true;
  const ga = grams(wa);
  const gb = grams(wb);
  return containment(ga, gb) >= 0.85 && containment(gb, ga) >= 0.85;
}
