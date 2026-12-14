import type { Tokenized } from './rsvp';
import { searchPattern } from './concord';

export interface NoteHit {
  chapter: number;
  /** Token index of the word that carries the note. */
  index: number;
  label: string;
  before: string;
  hit: string;
  after: string;
}

/** The edition's notes whose text matches a search, in book order. */
export function searchNotes(tk: Tokenized, query: string, limit = 200): NoteHit[] {
  const re = searchPattern(query);
  const out: NoteHit[] = [];
  if (!re || query.trim().length < 3) return out;
  const flat = (s: string) => s.replace(/\s+/g, ' ');
  tk.paras.forEach((para, p) => {
    for (const n of para.notes ?? []) {
      if (out.length >= limit) return;
      re.lastIndex = 0;
      const m = re.exec(n.text);
      if (!m) continue;
      const a = m.index;
      const b = a + m[0].length;
      out.push({
        chapter: para.chapter,
        index: tk.paraStart[p] + n.at,
        label: n.label,
        before: a > 50 ? '…' + flat(n.text.slice(a - 50, a)).replace(/^\S*\s/, '') : flat(n.text.slice(0, a)),
        hit: flat(m[0]),
        after: b + 70 < n.text.length ? flat(n.text.slice(b, b + 70)).replace(/\s\S*$/, '') + '…' : flat(n.text.slice(b)),
      });
    }
  });
  return out;
}

/** A paragraph's notes keyed by the word (offset in the paragraph) that carries them. */
export function notesByWord(notes: { at: number }[] | undefined): Map<number, number[]> {
  const out = new Map<number, number[]>();
  notes?.forEach((n, k) => out.set(n.at, [...(out.get(n.at) ?? []), k]));
  return out;
}
