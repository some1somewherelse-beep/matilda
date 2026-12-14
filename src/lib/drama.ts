import type { Token } from './types';
import type { Tokenized } from './rsvp';

/**
 * Plays: who is speaking. Speaker labels ("HAMLET.", "LADY MACBETH:", "First Witch") are found
 * at the start of a paragraph or verse line, without changing the tokens: each token gets the
 * id of its speaker, and the label's own words are marked so they can pass as a brief beat.
 */

/** One speech: its label starts at `at`, its words run from `start` to `end` (exclusive). */
export interface Speech {
  who: number;
  at: number;
  start: number;
  end: number;
}

export interface Speakers {
  /** Display names, in order of first appearance ("Lady Macbeth"). */
  names: string[];
  /** For each token, the id (index into names) of who is speaking, or -1. */
  who: Int32Array;
  /** For each token: 0 text, 1 first word of a speaker label, 2 a later word of the same label. */
  label: Uint8Array;
  speeches: Speech[];
}

/** How long a speaker label stays: a short fixed beat, whatever the speed. */
export const LABEL_BEAT_MS = 150;

// Words that look like a speaker label but aren't one: headings, stage directions, common words.
const NOT_NAMES = new Set(
  (
    'act scene prologue epilogue induction chapter book part canto volume section stave letter preface introduction contents ' +
    'enter enters exit exits exeunt re-enter reenter manet manent flourish alarum alarums alarm sennet thunder lightning music trumpets ' +
    'hautboys excursions retreat aside within dies dumb-show curtain finis the end note notes footnotes index appendix glossary ' +
    'mr mrs ms dr st sr jr prof rev no nos p pp vol ch fig etc ' +
    'yes no ay aye nay well oh o ah alas ha ho hey why what how who when where indeed enough nothing never peace hail amen anon silence ' +
    'good farewell adieu holla come go now so then here there he she it i we they you me him her us them this that these those ' +
    'and but or if not all none one two three ten sir madam lord lady'
  ).split(' '),
);
// "ALL." and "BOTH." are real speakers, and "LORD" or "LADY" start names ("LADY MACBETH"); only a bare word is refused.
const SPEAKER_WORDS = new Set(['all', 'both', 'chorus']);
const SMALL = new Set(['of', 'the', 'de', 'la', 'le', 'du', 'von', 'van', 'and', 'in']);

const CAPS = /^[\p{Lu}][\p{Lu}\p{M}’'\-&]*$/u;
const TITLE = /^\p{Lu}[\p{Ll}\p{M}’'\-]+$/u;
const ROMAN = /^[IVXLCDM]+$/;

interface Candidate {
  /** Name as a key: capitals, single spaces. */
  key: string;
  /** Words in the label. */
  len: number;
  /** All capitals ("HAMLET."), rather than a name in ordinary type ("First Witch"). */
  caps: boolean;
}

/** A speaker label at the start of `words` (up to three words from the start of a line), or null. */
export function labelAt(words: string[]): Candidate | null {
  const parts: string[] = [];
  let caps = true;
  for (let k = 0; k < Math.min(3, words.length); k++) {
    const w = words[k];
    const end = /[.:]$/.test(w);
    const core = w.replace(/[.:]$/, '');
    const isCaps = CAPS.test(core) && /\p{Lu}/u.test(core);
    const isTitle = TITLE.test(core) || (k > 0 && SMALL.has(core));
    if (!isCaps && !isTitle) return null;
    if (!isCaps) caps = false;
    parts.push(core);
    const last = k === words.length - 1;
    // The label ends with a full stop or colon, or with the words given (the caller checks that is the whole line).
    if (end || last) {
      if (SMALL.has(core.toLowerCase()) && !isCaps) return null;
      const key = parts.join(' ').toUpperCase().replace(/'/g, '’');
      const letters = key.replace(/[^\p{L}]/gu, '');
      if (letters.length < 2) return null;
      if (parts.length === 1 && ROMAN.test(key)) return null;
      const first = parts[0].toLowerCase().replace(/'/g, '’');
      if (NOT_NAMES.has(first) && !(parts.length > 1 && (first === 'lord' || first === 'lady' || first === 'sir')) && !SPEAKER_WORDS.has(first)) return null;
      return { key, len: k + 1, caps };
    }
  }
  return null;
}

/** "LADY MACBETH" → "Lady Macbeth"; a name already in ordinary type is kept. */
export function displayName(key: string, seen?: string): string {
  if (seen && seen !== seen.toUpperCase()) return seen;
  return key
    .toLowerCase()
    .split(' ')
    .map((w, i) => (i > 0 && SMALL.has(w) ? w : w.replace(/(^|[-’'])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())))
    .join(' ');
}

/** A whole paragraph of stage direction: "[Exit.]", "(Aside)", "Enter Macbeth and Banquo." */
function isDirection(first: string): boolean {
  return /^[[(]/.test(first) || /^(enter|enters|exit|exits|exeunt|re-?enter|manet|manent|flourish|alarums?|sennet|thunder)\b/i.test(first.replace(/^_/, ''));
}

/** A paragraph that opens with "ACT II" or "SCENE V." (a heading the importer missed). */
function isSceneHead(tokens: Token[], from: number, to: number): boolean {
  if (to - from < 2 || !/^(act|scene)$/i.test(tokens[from].text.replace(/^_/, ''))) return false;
  return /^(?:[IVXLC]+|\d{1,3})[.:]?$/i.test(tokens[from + 1].text);
}

/** Where each line of every paragraph starts, as token indices (one entry per line). */
function lineStarts(tokens: Token[], from: number, to: number): number[] {
  const out = [from];
  for (let i = from; i < to - 1; i++) if (tokens[i].lineEnd) out.push(i + 1);
  return out;
}

export interface DetectOptions {
  /** The reader switched play mode on: accept fewer labels (a play with a long introduction). */
  force?: boolean;
}

/**
 * Find the speakers in a play. Returns null for books that aren't plays: at least two names must
 * each label three or more speeches, and labels must start a clear share of the paragraphs (a
 * quarter in capitals, half in ordinary type; far less with `force`, when the reader asked).
 */
export function detectSpeakers(tk: Pick<Tokenized, 'tokens' | 'paraStart' | 'paras'>, o: DetectOptions = {}): Speakers | null {
  const { tokens, paraStart, paras } = tk;
  const n = tokens.length;
  // First pass: every candidate label at a line start.
  const found: { at: number; c: Candidate; style: 'caps' | 'line' | 'inline'; text: string }[] = [];
  let textParas = 0;
  for (let p = 0; p < paras.length; p++) {
    const from = paraStart[p];
    const to = paraStart[p + 1] ?? n;
    if (paras[p].heading || to <= from) continue;
    textParas++;
    for (const s of lineStarts(tokens, from, to)) {
      // Up to three words, never past the end of the line.
      let e = s;
      while (e < to && e - s < 3) {
        e++;
        if (tokens[e - 1].lineEnd) break;
      }
      const c = labelAt(tokens.slice(s, e).map((t) => t.text));
      if (!c) continue;
      // A label of words without a full stop or colon must be the whole line ("HAMLET", "First Witch").
      const ended = /[.:]$/.test(tokens[s + c.len - 1].text);
      const wholeLine = s + c.len === to || tokens[s + c.len - 1].lineEnd;
      if (!ended && !wholeLine) continue;
      found.push({
        at: s,
        c,
        // How the play sets its labels: in capitals, a name on its own line, or a name and a full stop before the speech.
        style: c.caps ? 'caps' : wholeLine ? 'line' : 'inline',
        text: tokens
          .slice(s, s + c.len)
          .map((t) => t.text.replace(/[.:]$/, ''))
          .join(' '),
      });
    }
  }
  type Style = (typeof found)[number]['style'];
  const count = new Map<string, { n: Record<Style, number>; first: string }>();
  for (const f of found) {
    const m = count.get(f.c.key) ?? { n: { caps: 0, line: 0, inline: 0 }, first: f.text };
    m.n[f.style]++;
    count.set(f.c.key, m);
  }
  const total = (k: string) => {
    const n = count.get(k)?.n;
    return n ? n.caps + n.line + n.inline : 0;
  };
  const isRecurring = new Set([...count.keys()].filter((k) => total(k) >= 3));
  // A play sets its labels one way: the way most recurring labels are set.
  const occ: Record<Style, number> = { caps: 0, line: 0, inline: 0 };
  for (const k of isRecurring) for (const st of ['caps', 'line', 'inline'] as const) occ[st] += count.get(k)!.n[st];
  const style: Style = occ.caps >= occ.line && occ.caps >= occ.inline ? 'caps' : occ.line >= occ.inline ? 'line' : 'inline';
  const accept = (f: (typeof found)[number]) =>
    f.style === style
      ? // In capitals, even a name that speaks once ("ALL.") is a label; in ordinary type a name must recur.
        style === 'caps' || isRecurring.has(f.c.key)
      : // Set another way, only a name already known as a speaker.
        isRecurring.has(f.c.key) && count.get(f.c.key)!.n[style] > 0;
  const labels = found.filter(accept);
  // Is it a play? Recurring names must start a clear share of the paragraphs.
  const labelParas = new Set(labels.filter((f) => isRecurring.has(f.c.key)).map((f) => tokens[f.at].para)).size;
  const names = new Set(labels.filter((f) => isRecurring.has(f.c.key)).map((f) => f.c.key)).size;
  if (!labels.length) return null;
  // Labels in capitals are clear: a quarter of the paragraphs will do. Names in ordinary type could be ordinary
  // words ("Certainly."), so they must start half. Asked for, a play with a long introduction still counts.
  const plain = style !== 'caps';
  const [minParas, minShare] = o.force ? [4, plain ? 0.1 : 0.05] : [6, plain ? 0.5 : 0.25];
  if (names < 2 || labelParas < minParas || labelParas / Math.max(1, textParas) < minShare) return null;

  // Second pass: give each token its speaker.
  const ids = new Map<string, number>();
  const list: string[] = [];
  const who = new Int32Array(n).fill(-1);
  const label = new Uint8Array(n);
  const speeches: Speech[] = [];
  const byAt = new Map(labels.map((f) => [f.at, f]));
  let current = -1;
  let speech: Speech | null = null;
  const close = (at: number) => {
    if (speech) {
      speech.end = at;
      if (speech.end > speech.start) speeches.push(speech);
    }
    speech = null;
  };
  for (let p = 0; p < paras.length; p++) {
    const from = paraStart[p];
    const to = paraStart[p + 1] ?? n;
    if (to <= from) continue;
    if (p > 0 && paras[p].chapter !== paras[p - 1].chapter) {
      close(from);
      current = -1;
    }
    if (paras[p].heading) {
      // A heading (a new act or scene) ends the speech.
      close(from);
      current = -1;
      continue;
    }
    if (!byAt.has(from) && isSceneHead(tokens, from, to)) {
      // "SCENE V. Inverness…" not marked as a heading still ends the speech.
      close(from);
      current = -1;
      continue;
    }
    if (!byAt.has(from) && isDirection(tokens[from].text)) {
      // Stage directions belong to no one, and end the speech before them.
      close(from);
      continue;
    }
    for (let i = from; i < to; i++) {
      const f = byAt.get(i);
      if (f) {
        close(i);
        let id = ids.get(f.c.key);
        if (id === undefined) {
          id = list.length;
          ids.set(f.c.key, id);
          list.push(displayName(f.c.key, count.get(f.c.key)?.first));
        }
        current = id;
        for (let k = 0; k < f.c.len; k++) {
          label[i + k] = k === 0 ? 1 : 2;
          who[i + k] = id;
        }
        speech = { who: id, at: i, start: i + f.c.len, end: i + f.c.len };
        i += f.c.len - 1;
        continue;
      }
      who[i] = current;
    }
  }
  close(n);
  return { names: list, who, label, speeches };
}

/** After a label that starts at `i`, the index of the first word after it. */
export function labelEnd(label: Uint8Array, i: number): number {
  let e = i + 1;
  while (e < label.length && label[e] === 2) e++;
  return e;
}

export interface Cast {
  id: number;
  name: string;
  speeches: number;
  words: number;
}

/** Who speaks, and how much: most words first. */
export function castList(s: Speakers): Cast[] {
  const out: Cast[] = s.names.map((name, id) => ({ id, name, speeches: 0, words: 0 }));
  for (const sp of s.speeches) {
    out[sp.who].speeches++;
    out[sp.who].words += sp.end - sp.start;
  }
  return out.filter((c) => c.speeches > 0).sort((a, b) => b.words - a.words || a.id - b.id);
}

/** The opening words of a speech, for a list. */
export function openingWords(tokens: Token[], sp: Speech, max = 8): string {
  const words = tokens.slice(sp.start, Math.min(sp.end, sp.start + max)).map((t) => t.text);
  const text = words.join(' ').replace(/[,;:—–-]+$/, '');
  return sp.end - sp.start > max ? `${text}…` : text;
}
