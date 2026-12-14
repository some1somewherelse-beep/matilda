import type { Chapter, Para } from '../types';
import { hyphenWords, joinBroken, type HyphenWords } from '../clean';

const NUM_WORD =
  '(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ]?(?:one|two|three|four|five|six|seven|eight|nine|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth))?|' +
  'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|' +
  'first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|' +
  'twentieth|thirtieth|fortieth|fiftieth|last|final)';
/** A division word followed by a real number: "Chapter 12", "BOOK IV", "Part One", "Book the First", "BOOK 1The Boy". */
const NUMBERED_HEAD = new RegExp(
  `^(?:chapter|book|part|canto|act|scene|section|stave|volume|letter|appendix)\\s+(?:\\d{1,4}(?!\\d)|(?:[IVXLC]+|${NUM_WORD}|the\\s+${NUM_WORD})(?![\\p{L}'’]))`,
  'iu',
);
/** Headings that stand on their own: "Prologue", "Introduction". */
const LONE_HEAD =
  /^(prologue|epilogue|introduction|preface|foreword|afterword|interlude|conclusion|appendix|contents|epigraph|dedication|acknowledg(e)?ments|postscript|coda)\b/i;
const ROMAN = /^(?=[IVXLC])M*(C[MD]|D?C{0,3})(X[CL]|L?X{0,3})(I[XV]|V?I{0,3})\.?$/;

/** Is this short line a chapter heading in plain or PDF text? */
export function looksLikeHeading(line: string): boolean {
  const t = line.trim();
  if (!t || t.length > 70) return false;
  const words = t.split(/\s+/).length;
  const head = t.match(NUMBERED_HEAD);
  if (head) {
    const rest = t.slice(head[0].length);
    // A scene in a play names its place, often in two short sentences: "SCENE V. Inverness. A Room in Macbeth’s Castle."
    const stage = /^(?:act|scene)\b/i.test(t);
    if (words > (stage ? 13 : 10)) return false;
    // "Part I wanted to stay": the pronoun, not a numeral.
    if (/\sI$/.test(head[0]) && /^\s+\p{Ll}/u.test(rest)) return false;
    // "CHAPTER I." and "CHAPTER 1. The Beginning." end in a full stop but are still headings;
    // "Chapter 1. It was long. Then more." is text.
    if (/[.,;]$/.test(t)) {
      if (/^(\.|[.:]\s+[^.]{1,60}\.)$/.test(rest)) return true;
      return stage && /^[.:](?:\s+[\p{Lu}\d][^.]{0,59}\.){2,3}$/u.test(rest);
    }
    return true;
  }
  // "Part of me wanted to stay!", "Letter? What letter?": sentences, not headings.
  if (/[!?]["'’”»)]*$/.test(t)) return false;
  if (LONE_HEAD.test(t)) return words <= 8 && (!/[.,;:]$/.test(t) || words === 1);
  if (ROMAN.test(t)) return true;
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
        cur.title = cur.title.replace(/\s*[.:]+$/, '') + ': ' + p.text.replace(/\n/g, ' ');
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
  const found = chaptersFromText(paras);
  if (found.length >= 2) return found;
  // Fall back to marked headings (from HTML or font size in a PDF).
  if (paras.filter((p) => p.heading).length >= 2) {
    const byHeading = chaptersFromHeadings(paras, 'Opening pages');
    if (byHeading.length >= 2) return byHeading;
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
export function parasFromText(text: string, hw?: HyphenWords): Para[] {
  const words = hw ?? hyphenWords(text);
  const blocks = text.split(/\n\s*\n/);
  const out: Para[] = [];
  for (const b of blocks) {
    const lines = b
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!lines.length) continue;
    out.push(...parasFromLines(lines, words));
  }
  return out;
}

/** Lines of one block: decide prose vs verse, then join. */
export function parasFromLines(lines: string[], hw?: HyphenWords): Para[] {
  if (lines.length === 1) return [{ text: lines[0] }];
  const maxLen = Math.max(...lines.map((l) => l.length));
  const shortLines = lines.filter((l) => l.length < maxLen * 0.75).length;
  const endsOpen = lines.filter((l) => !/[.!?:;"”’]$/.test(l)).length;
  const verse = lines.length >= 3 && shortLines / lines.length > 0.5 && maxLen < 80 && endsOpen / lines.length > 0.3;
  if (verse) return [{ text: lines.join('\n'), verse: true }];
  // Prose with hard wraps: join with spaces, rejoin words broken at a line end (only there).
  let joined = lines[0];
  for (const l of lines.slice(1)) joined = /\p{Ll}[-‐]$/u.test(joined) && /^\p{Ll}/u.test(l) ? joinBroken(joined, l, hw) : joined + ' ' + l;
  return [{ text: joined }];
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with', 'from']);

/** Tidy a chapter title: "BOOK 1The Boy" → "Book 1: The Boy", "INTRODUCTION" → "Introduction". */
export function prettyTitle(raw: string): string {
  // "CHAPTER I." → "CHAPTER I"
  let t = raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s*[.:]\s*:\s+/g, ': ')
    .replace(/^([IVXLC]+)\.$/, '$1')
    .replace(/^((?:book|chapter|part|canto|act|volume|section|stave|letter)\s+(?:\d+|[IVXLC]+|[a-z]+))\.$/i, '$1');
  t = t.replace(/^((?:book|chapter|part|canto|act|volume|section)\s+(?:\d+|[IVXLC]+\b))\s*[:.—–-]?\s*(?=\S)/i, '$1: ');
  // "Chapter 1: The Beginning." loses the closing full stop.
  t = t.replace(/^((?:book|chapter|part|canto|act|volume|section|stave|letter) [^:]+: .+[^.])\.$/i, '$1');
  const letters = t.replace(/[^\p{L}]/gu, '');
  // Mostly capitals: set in title case, but keep roman numerals.
  const titlePart = t.includes(': ') ? t.split(': ') : [t];
  const fix = (part: string) => {
    const l = part.replace(/[^\p{L}]/gu, '');
    if (l.length < 3 || l.replace(/[^\p{Lu}]/gu, '').length / l.length < 0.8) return part;
    return part
      .toLowerCase()
      .split(' ')
      .map((w, i, arr) => {
        if (/^[ivxlc]+[.:]?$/.test(w) && w.length <= 6 && (i > 0 || arr.length === 1)) return w.toUpperCase();
        if (i > 0 && SMALL_WORDS.has(w)) return w;
        return (w.charAt(0).toUpperCase() + w.slice(1)).replace(/([—–-])(\p{Ll})/gu, (_, d: string, c: string) => d + c.toUpperCase());
      })
      .join(' ');
  };
  if (letters.length) t = titlePart.map(fix).join(': ');
  return t;
}

/**
 * Find chapter headings in running text ("BOOK 1", "Chapter Twelve", "IV"),
 * attach a following subtitle line, and ignore dense lists of headings
 * (a printed contents page).
 */
export function chaptersFromText(paras: Para[]): Chapter[] {
  const isCand = paras.map((p) => !p.text.includes('\n') && looksLikeHeading(p.text));
  // Chapters headed only "1", "2", "3": a lone number counting up from 1, after a finished sentence.
  let want = 1;
  paras.forEach((p, i) => {
    const m = p.text.trim().match(/^(\d{1,3})\.?$/);
    if (!m || Number(m[1]) !== want) return;
    const before = paras[i - 1]?.text.trim();
    if (before && !/[.!?:;]["'’”»)\]]*$/.test(before) && !paras[i - 1].heading) return;
    isCand[i] = true;
    want++;
  });
  const words = paras.map((p) => p.text.split(/\s+/).filter(Boolean).length);
  const out: Chapter[] = [];
  let cur: Chapter = { title: 'Opening pages', paras: [] };
  for (let i = 0; i < paras.length; i++) {
    if (isCand[i]) {
      // Words until the next heading: a contents list has almost none.
      let gap = 0;
      for (let j = i + 1; j < paras.length && !isCand[j] && gap < 8; j++) gap += words[j];
      if (gap >= 8) {
        if (cur.paras.length) out.push(cur);
        let title = paras[i].text;
        const heads: Para[] = [{ ...paras[i], heading: true }];
        const next = paras[i + 1];
        // A subtitle line: short, not a sentence (look through closing quotes), not dialogue.
        if (
          title.split(/\s+/).length <= 3 &&
          next &&
          !next.text.includes('\n') &&
          next.text.length < 70 &&
          !/[.,;:!?…]["'’”»)\]]*$/.test(next.text.trim()) &&
          !/^["'‘“«(\[—–-]/.test(next.text.trim()) &&
          !isCand[i + 1]
        ) {
          title = title.trim().replace(/\s*[.:]+$/, '') + ': ' + next.text;
          heads.push({ ...next, heading: true });
          i++;
        }
        cur = { title: prettyTitle(title), paras: heads };
        continue;
      }
    }
    cur.paras.push(paras[i]);
  }
  if (cur.paras.length) out.push(cur);
  return out;
}

/**
 * Choose between candidate chapter structures (EPUB contents, printed
 * contents page, headings in the text). The best one splits the book most
 * evenly; earlier candidates win near-ties.
 */
export function pickStructure(options: Chapter[][]): Chapter[] {
  const scored = options
    .map((chs) => chs.filter((c) => c.paras.length > 0))
    .filter((chs) => chs.length >= 2)
    .map((chs) => {
      const w = chs.map((c) => wordCount(c.paras));
      const total = w.reduce((a, b) => a + b, 0) || 1;
      return { chs, share: Math.max(...w) / total };
    });
  if (!scored.length) {
    const all = options.flat().flatMap((c) => c.paras);
    return options[0]?.length ? options[0] : [{ title: 'Text', paras: all }];
  }
  const best = Math.min(...scored.map((s) => s.share));
  return scored.find((s) => s.share <= best + 0.05)!.chs.map((c) => ({ ...c, title: prettyTitle(c.title) }));
}

/**
 * Some books (EPUBs converted from PDF, many web pages) put each line of a
 * poem in its own paragraph. Join runs of short, unpunctuated lines into
 * verse paragraphs so they read as lines, not as separate paragraphs.
 */
export function mergeVerseLines(paras: Para[]): Para[] {
  const out: Para[] = [];
  const isLine = (p: Para) => !p.heading && !p.text.includes('\n') && p.text.trim().length > 0 && p.text.trim().length <= 80;
  let i = 0;
  while (i < paras.length) {
    if (!isLine(paras[i])) {
      out.push(paras[i]);
      i++;
      continue;
    }
    let j = i;
    while (j < paras.length && isLine(paras[j])) j++;
    const run = paras.slice(i, j);
    const open = run.filter((p) => !/[.!?"”’)]\s*\d*$/.test(p.text.trim())).length;
    if (run.length >= 4 && open / run.length >= 0.35) {
      out.push({
        text: run.map((p) => p.text.trim()).join('\n'),
        verse: true,
        page: run[0].page,
        linePages: run.some((p) => p.page !== run[0].page) ? run.map((p) => p.page) : undefined,
        ...(run.some((p) => p.notes) ? { notes: run.flatMap((p) => p.notes ?? []) } : {}),
      });
    } else out.push(...run);
    i = j;
  }
  return out;
}
