/**
 * Books the reader wants to read but hasn't added yet. One record holds the whole list,
 * stored and synced as a single document (like the shelves).
 */
export interface WantItem {
  id: string;
  title: string;
  author?: string;
  /** Why, or who recommended it. */
  note?: string;
  /** Wanted by this date (YYYY-MM-DD), e.g. a set text for a term. */
  due?: string;
  addedAt: number;
}

export interface WantList {
  updatedAt: number;
  /** In the reader's own order. */
  items: WantItem[];
}

export const NO_WANTS: WantList = { updatedAt: 0, items: [] };

const tidy = (s: string | undefined, max: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * A title reduced to what matters for matching: case, accents, punctuation and a leading
 * "The", "A" or "An" don't count, and nor do a subtitle after a colon or a note in brackets at the end.
 */
export function titleKey(title: string): string {
  // "(Penguin Classics)", "[Annotated]" and the like at the end.
  const bare = title.replace(/(\s*[([][^()[\]]*[)\]])+\s*$/, '');
  return (bare.trim() ? bare : title)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’'‘`]/g, '')
    .replace(/[^\p{L}\p{N}:]+/gu, ' ')
    .trim()
    .replace(/^(the|a|an)\s+/, '')
    .replace(/\s*:.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const surnameKey = (author: string | undefined) => {
  const words = titleKey(author ?? '')
    .split(' ')
    .filter(Boolean);
  return words[words.length - 1] ?? '';
};

/**
 * The entry a book added to the library ticks off, if any. Titles must match (once normalised);
 * when both sides name an author, the surnames must match too, unless one author string contains the other.
 */
export function matchWant(list: WantList, title: string, author?: string): WantItem | undefined {
  const key = titleKey(title);
  if (!key) return undefined;
  // A pasted line split wrongly ("Death" by "Water") still matches the book "Death by Water".
  const whole = list.items.find((w) => w.author && (titleKey(`${w.title} by ${w.author}`) === key || titleKey(`${w.title} ${w.author}`) === key));
  if (whole) return whole;
  const sameTitle = list.items.filter((w) => titleKey(w.title) === key);
  if (!sameTitle.length) return undefined;
  if (!author?.trim()) return sameTitle[0];
  const theirs = titleKey(author);
  return (
    sameTitle.find((w) => {
      if (!w.author?.trim()) return true;
      const mine = titleKey(w.author);
      return mine.includes(theirs) || theirs.includes(mine) || surnameKey(w.author) === surnameKey(author) || theirs.includes(surnameKey(w.author));
    }) ?? undefined
  );
}

// Words that end a title after "by" ("Death by Water", "Stand by Me", "Murder by the Book") rather than start a name.
const NOT_AUTHORS = new Set(
  (
    'the a an me you him her us them it this that these those my your his our their one two night day moonlight candlelight starlight ' +
    'water fire air land sea design chance default nature numbers heart hand accident mistake proxy degrees inches post mail ' +
    'and or but with of in on to for from at'
  ).split(' '),
);
// Lower-case words a name may hold ("Ngũgĩ wa Thiong’o", "Johann Wolfgang von Goethe").
const PARTICLES = new Set('de da di du del della des van von der den ter la le wa bin ibn al el y e of'.split(' '));

/** Whether text after " by " or " - " reads as an author's name: one to five capitalised words or initials, not a common word. */
export function looksLikeAuthor(s: string): boolean {
  const words = s.trim().split(/\s+/);
  if (!words.length || words.length > 5) return false;
  if (NOT_AUTHORS.has(words[0].toLowerCase().replace(/[^\p{L}]/gu, ''))) return false;
  return words.every((w, i) => /^[\p{Lu}]/u.test(w) || (i > 0 && i < words.length - 1 && PARTICLES.has(w.toLowerCase())) || (i > 0 && /^[&,]$/.test(w)));
}

/**
 * One line of a pasted list: "Title by Author" or "Title - Author", split only when the part after
 * looks like a name (so "Stand by Me" stays whole); "Title, Author" is left as a title.
 */
export function parseWantLine(line: string): { title: string; author?: string } | null {
  let s = line
    .replace(/^\s*(?:[-*•·–]|\d+[.)]|\[[ x]?\])\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  // Markdown emphasis around the title.
  s = s.replace(/^[*_]+([^*_]+)[*_]+/, '$1');
  let title = s;
  let author: string | undefined;
  const dash = s.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  // The last " by ", so "Stand by Me by Stephen King" keeps its title whole.
  const by = s.match(/^(.+)\s+by\s+(.+)$/i);
  if (dash && looksLikeAuthor(dash[2])) [title, author] = [dash[1], dash[2]];
  else if (by && looksLikeAuthor(by[2])) [title, author] = [by[1].replace(/,$/, ''), by[2]];
  title = tidy(title.replace(/^["“'‘]+|["”'’]+$/g, ''), 200);
  author = tidy(author, 120) || undefined;
  return title ? { title, ...(author ? { author } : {}) } : null;
}

/** A pasted list, one title per line. Blank lines and repeats are skipped. */
export function parseWantList(text: string): { title: string; author?: string }[] {
  const out: { title: string; author?: string }[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const w = parseWantLine(line);
    if (!w) continue;
    const k = titleKey(w.title);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(w);
  }
  return out;
}

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export type WantInput = { title: string; author?: string; note?: string; due?: string };

function clean(w: WantInput): WantInput {
  return {
    title: tidy(w.title, 200),
    ...(tidy(w.author, 120) ? { author: tidy(w.author, 120) } : {}),
    ...(w.note?.trim() ? { note: w.note.trim().slice(0, 1000) } : {}),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(w.due ?? '') ? { due: w.due } : {}),
  };
}

/** Add entries at the end of the list, skipping titles already on it. Returns the list and how many were added. */
export function addWants(list: WantList, add: WantInput[], now = Date.now()): { list: WantList; added: number } {
  const items = [...list.items];
  let added = 0;
  for (const w of add) {
    const c = clean(w);
    if (!c.title || items.some((x) => titleKey(x.title) === titleKey(c.title) && (!x.author || !c.author || titleKey(x.author) === titleKey(c.author))))
      continue;
    items.push({ id: newId(), ...c, addedAt: now });
    added++;
  }
  return { list: { ...list, items }, added };
}

export function editWant(list: WantList, id: string, w: WantInput): WantList {
  const c = clean(w);
  if (!c.title) return list;
  return { ...list, items: list.items.map((x) => (x.id === id ? { id: x.id, addedAt: x.addedAt, ...c } : x)) };
}

export const removeWant = (list: WantList, id: string): WantList => ({ ...list, items: list.items.filter((x) => x.id !== id) });

/** Put an entry back where it was (undo). */
export function restoreWant(list: WantList, item: WantItem, at: number): WantList {
  if (list.items.some((x) => x.id === item.id)) return list;
  const items = [...list.items];
  items.splice(Math.max(0, Math.min(at, items.length)), 0, item);
  return { ...list, items };
}

/** Move an entry up (-1) or down (+1). */
export function moveWant(list: WantList, id: string, by: number): WantList {
  const i = list.items.findIndex((x) => x.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= list.items.length) return list;
  const items = [...list.items];
  [items[i], items[j]] = [items[j], items[i]];
  return { ...list, items };
}

/** Bring two copies together (restoring a backup): every entry from both, this device's order first. */
export function mergeWants(mine: WantList, theirs: WantList): WantList {
  const ids = new Set(mine.items.map((x) => x.id));
  const keys = new Set(mine.items.map((x) => titleKey(x.title)));
  const extra = (theirs.items ?? []).filter((x) => x && typeof x.title === 'string' && !ids.has(x.id) && !keys.has(titleKey(x.title)));
  return { items: [...mine.items, ...extra], updatedAt: Math.max(mine.updatedAt, theirs.updatedAt ?? 0) };
}
