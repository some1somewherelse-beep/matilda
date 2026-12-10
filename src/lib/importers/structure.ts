import type { Chapter, Para } from '../types';

const HEADING_WORDS =
  /^(chapter|book|part|canto|act|scene|section|prologue|epilogue|introduction|preface|foreword|afterword|letter|volume|stave|appendix|interlude|conclusion)\b[\s\dIVXLCivxlc.:—–-]*/i;
const ROMAN = /^(?=[IVXLC])M*(C[MD]|D?C{0,3})(X[CL]|L?X{0,3})(I[XV]|V?I{0,3})\.?$/;
const WORD_NUMBER = /^(chapter\s+)?(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(\b.*)?$/i;

/** Is this short line a chapter heading in plain or PDF text? */
export function looksLikeHeading(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 70) return false;
  if (/[.,;]$/.test(t) && !ROMAN.test(t)) return false;
  if (HEADING_WORDS.test(t) && t.split(/\s+/).length <= 10) return true;
  if (ROMAN.test(t)) return true;
  if (WORD_NUMBER.test(t) && t.split(/\s+/).length <= 6 && /^chapter/i.test(t)) return true;
  return false;
}

export function wordCount(paras: Para[]): number {
  let n = 0;
  for (const p of paras) n += p.text.split(/\s+/).filter(Boolean).length;
  return n;
}

/** Split a flat list of paragraphs into chapters at paragraphs marked heading. */
export function chaptersFromHeadings(paras: Para[], fallbackTitle: string): Chapter[] {
  const chapters: Chapter[] = [];
  let cur: Chapter | null = null;
  for (const p of paras) {
    if (p.heading) {
      // Consecutive headings ("BOOK ONE" / "The Wrath of Achilles") merge.
      if (cur && cur.paras.length > 0 && cur.paras.every((x) => x.heading)) {
        cur.title += ': ' + p.text;
        cur.paras.push(p);
        continue;
      }
      cur = { title: p.text.replace(/\n/g, ' '), paras: [p] };
      chapters.push(cur);
    } else {
      if (!cur) {
        cur = { title: fallbackTitle, paras: [] };
        chapters.push(cur);
      }
      cur.paras.push(p);
    }
  }
  // Drop empty chapters, fold tiny leading sections into the next one.
  return chapters.filter((c) => c.paras.length > 0);
}

/** Plain text (or PDF lines with no outline): detect headings, else split evenly. */
export function autoChapters(paras: Para[], title: string): Chapter[] {
  const marked = paras.map((p) => ({ ...p, heading: p.heading || (!p.text.includes('\n') && looksLikeHeading(p.text)) }));
  const headingCount = marked.filter((p) => p.heading).length;
  const total = wordCount(paras);
  if (headingCount >= 2 && headingCount <= Math.max(400, total / 200)) {
    return chaptersFromHeadings(marked, 'Opening');
  }
  return evenSections(paras, title);
}

/** No structure found: make navigable sections of roughly 2,500 words. */
export function evenSections(paras: Para[], title: string): Chapter[] {
  const total = wordCount(paras);
  if (total <= 3500) return [{ title, paras }];
  const out: Chapter[] = [];
  let cur: Para[] = [];
  let n = 0;
  for (const p of paras) {
    cur.push(p);
    n += p.text.split(/\s+/).length;
    if (n >= 2500) {
      out.push({ title: `Section ${out.length + 1}`, paras: cur });
      cur = [];
      n = 0;
    }
  }
  if (cur.length) out.push({ title: `Section ${out.length + 1}`, paras: cur });
  return out;
}

/**
 * Plain text → paragraphs. Blank lines separate paragraphs. A block whose
 * lines are mostly short is treated as verse and keeps its line breaks.
 */
export function parasFromText(text: string): Para[] {
  const blocks = text.split(/\n\s*\n/);
  const out: Para[] = [];
  for (const b of blocks) {
    const lines = b.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    out.push(...parasFromLines(lines));
  }
  return out;
}

/** Lines of one block: decide prose vs verse, then join. */
export function parasFromLines(lines: string[]): Para[] {
  if (lines.length === 1) return [{ text: lines[0] }];
  const maxLen = Math.max(...lines.map((l) => l.length));
  const shortLines = lines.filter((l) => l.length < maxLen * 0.75).length;
  const endsOpen = lines.filter((l) => !/[.!?:;"”’]$/.test(l)).length;
  const verse = lines.length >= 3 && shortLines / lines.length > 0.5 && maxLen < 80 && endsOpen / lines.length > 0.3;
  if (verse) return [{ text: lines.join('\n'), verse: true }];
  // Prose with hard wraps: join with spaces, rejoin broken hyphenation.
  const joined = lines.join('\n').replace(/(\p{Ll})[-‐]\n(\p{Ll})/gu, '$1$2').replace(/\n/g, ' ');
  return [{ text: joined }];
}
