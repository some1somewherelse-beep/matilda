/**
 * Shelves the reader names themselves ("Victorian novel", "Work"). One record holds every shelf,
 * stored and synced as a single document; a book can sit on several shelves.
 */
export interface Shelves {
  updatedAt: number;
  /** Shelf names in the order they were made. */
  names: string[];
  /** The shelves each book is on, by book id. */
  books: Record<string, string[]>;
}

export const NO_SHELVES: Shelves = { updatedAt: 0, names: [], books: {} };

/** A name as typed, tidied: single spaces, no spaces at the ends, not too long. */
export const tidyName = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 60);

const key = (s: string) => tidyName(s).toLocaleLowerCase();

/** Names that differ only by case (or spacing) are the same shelf. */
export const sameName = (a: string, b: string) => key(a) === key(b);

/** The shelf's name as stored, for a name typed in any case; undefined when there is no such shelf. */
export const findShelf = (s: Shelves, name: string): string | undefined => s.names.find((n) => sameName(n, name));

/** Add a shelf, or find the one already called that. Returns the shelves and the shelf's stored name. */
export function addShelf(s: Shelves, name: string): { shelves: Shelves; name: string } {
  const tidy = tidyName(name);
  const have = findShelf(s, tidy);
  if (have || !tidy) return { shelves: s, name: have ?? '' };
  return { shelves: { ...s, names: [...s.names, tidy] }, name: tidy };
}

/**
 * Rename a shelf. Changing only the case is fine; a name another shelf already has is refused (null),
 * so two shelves never quietly merge.
 */
export function renameShelf(s: Shelves, from: string, to: string): Shelves | null {
  const old = findShelf(s, from);
  const tidy = tidyName(to);
  if (!old || !tidy) return null;
  const clash = findShelf(s, tidy);
  if (clash && clash !== old) return null;
  const swap = (n: string) => (n === old ? tidy : n);
  return { ...s, names: s.names.map(swap), books: mapBooks(s.books, (list) => list.map(swap)) };
}

/** Remove a shelf. Its books stay in the library. */
export function removeShelf(s: Shelves, name: string): Shelves {
  const old = findShelf(s, name);
  if (!old) return s;
  return { ...s, names: s.names.filter((n) => n !== old), books: mapBooks(s.books, (list) => list.filter((n) => n !== old)) };
}

/** Put a book on a shelf (making the shelf if need be) or take it off. */
export function setOnShelf(s: Shelves, bookId: string, name: string, on: boolean): Shelves {
  const made = on ? addShelf(s, name) : { shelves: s, name: findShelf(s, name) ?? '' };
  if (!made.name) return s;
  const now = made.shelves.books[bookId] ?? [];
  const next = on ? (now.includes(made.name) ? now : [...now, made.name]) : now.filter((n) => n !== made.name);
  return { ...made.shelves, books: mapBooks({ ...made.shelves.books, [bookId]: next }, (l) => l) };
}

/** The shelves a book is on, in shelf order. */
export const shelvesOf = (s: Shelves, bookId: string): string[] => s.names.filter((n) => s.books[bookId]?.includes(n));

/** Forget books no longer in the library, and shelf names that no longer exist. */
export function pruneShelves(s: Shelves, bookIds: Set<string>): Shelves {
  const books: Record<string, string[]> = {};
  for (const [id, list] of Object.entries(s.books)) if (bookIds.has(id)) books[id] = list;
  return { ...s, books: mapBooks(books, (list) => list.filter((n) => s.names.includes(n))) };
}

/** How many of these books are on each shelf. */
export function shelfCounts(s: Shelves, books: { id: string }[]): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(s.names.map((n) => [n, 0]));
  for (const b of books) for (const n of shelvesOf(s, b.id)) out[n]++;
  return out;
}

/** Bring two copies together (restoring a backup): every shelf and every placement from both. */
export function mergeShelves(mine: Shelves, theirs: Shelves): Shelves {
  let out: Shelves = { ...mine, books: { ...mine.books } };
  for (const n of theirs.names ?? []) out = addShelf(out, n).shelves;
  for (const [id, list] of Object.entries(theirs.books ?? {})) for (const n of list) if (findShelf(out, n)) out = setOnShelf(out, id, n, true);
  return { ...out, updatedAt: Math.max(mine.updatedAt, theirs.updatedAt ?? 0) };
}

export interface BookFilter<S extends string> {
  /** Text from the find box. */
  find: string;
  /** The Show list: 'all' or one reading state. */
  show: 'all' | S;
  /** The chosen shelf, or '' for all books. */
  shelf: string;
}

/** The books that pass every filter: the chosen shelf, the Show list and the find box together. */
export function filterBooks<B extends { id: string; title: string; author?: string }, S extends string>(
  books: B[],
  f: BookFilter<S>,
  shelves: Shelves,
  stateOf: (b: B) => S,
): B[] {
  const q = f.find.trim().toLowerCase();
  const shelf = f.shelf ? findShelf(shelves, f.shelf) : undefined;
  return books.filter(
    (b) =>
      (!q || `${b.title} ${b.author ?? ''}`.toLowerCase().includes(q)) &&
      (f.show === 'all' || stateOf(b) === f.show) &&
      (!f.shelf || (!!shelf && !!shelves.books[b.id]?.includes(shelf))),
  );
}

/** Whether any filter is on. */
export const filtering = (f: BookFilter<string>) => !!f.find.trim() || f.show !== 'all' || !!f.shelf;

function mapBooks(books: Record<string, string[]>, fn: (list: string[]) => string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [id, list] of Object.entries(books)) {
    const next = fn(list);
    if (next.length) out[id] = next;
  }
  return out;
}

/* The shelf chosen above the shelf, remembered on this device. */
const CHOSEN = 'matilda:shelf-chosen';
export const chosenShelf = (): string => {
  try {
    return localStorage.getItem(CHOSEN) ?? '';
  } catch {
    return '';
  }
};
export const chooseShelf = (name: string) => {
  try {
    if (name) localStorage.setItem(CHOSEN, name);
    else localStorage.removeItem(CHOSEN);
  } catch {
    /* private browsing: not remembered */
  }
};
