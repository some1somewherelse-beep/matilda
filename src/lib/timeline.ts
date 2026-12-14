import type { Chapter } from './types';
import type { Tokenized } from './rsvp';
import { matchQuote } from './locate';
import { firstRealChapter } from './study';

/**
 * A timeline of key events, chapter by chapter, kept per book under `timeline:<bookId>`.
 * Events are the reader's own (added at a place in the reader) or found by AI (each tied to
 * an exact phrase from the chapter, located in the book). Chapter journal entries and
 * bookmarks can be shown alongside as optional layers; they are not stored here.
 */

export interface TimelineEvent {
  id: string;
  /** Token index of the event's place in the book. */
  at: number;
  /** Chapter and printed page, kept so exports need no tokenising. */
  chapter: number;
  page?: string;
  /** One line. */
  text: string;
  source: 'mine' | 'ai';
  /** For AI events: the book's own words the event was found at. */
  quote?: string;
  /** An AI event the reader has edited: kept if that chapter is built again. */
  edited?: boolean;
}

export interface Timeline {
  updatedAt: number;
  events: TimelineEvent[];
  /** Chapters the AI has been through. */
  built: number[];
}

export const NO_TIMELINE: Timeline = { updatedAt: 0, events: [], built: [] };

/** A stored timeline in a safe shape (from storage, sync or a backup). */
export function tidyTimeline(v: unknown): Timeline {
  if (!v || typeof v !== 'object') return { ...NO_TIMELINE };
  const t = v as Partial<Timeline>;
  const events = (Array.isArray(t.events) ? t.events : []).filter(
    (e): e is TimelineEvent => !!e && typeof e.id === 'string' && typeof e.at === 'number' && typeof e.text === 'string' && typeof e.chapter === 'number',
  );
  const built = (Array.isArray(t.built) ? t.built : []).filter((c): c is number => Number.isInteger(c));
  return { updatedAt: typeof t.updatedAt === 'number' ? t.updatedAt : 0, events: sortEvents(events), built: [...new Set(built)].sort((a, b) => a - b) };
}

const RANK: Record<TimelineItem['kind'], number> = { mine: 0, ai: 1, bookmark: 2, journal: 3 };
export const sortEvents = (events: TimelineEvent[]) => [...events].sort((a, b) => a.at - b.at || RANK[a.source] - RANK[b.source]);

/** One line: whitespace collapsed, trimmed, at most `max` characters. */
export function oneLine(s: string, max = 200): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/* ---- Editing ---- */

export function addEvent(tl: Timeline, e: TimelineEvent, now = Date.now()): Timeline {
  return { ...tl, updatedAt: now, events: sortEvents([...tl.events, { ...e, text: oneLine(e.text) }]) };
}

export function editEvent(tl: Timeline, id: string, text: string, now = Date.now()): Timeline {
  const t = oneLine(text);
  if (!t) return removeEvent(tl, id, now);
  return { ...tl, updatedAt: now, events: tl.events.map((e) => (e.id === id ? { ...e, text: t, ...(e.source === 'ai' ? { edited: true } : {}) } : e)) };
}

export function removeEvent(tl: Timeline, id: string, now = Date.now()): Timeline {
  return { ...tl, updatedAt: now, events: tl.events.filter((e) => e.id !== id) };
}

/**
 * Put the AI's events for one chapter in: the AI events already there for that chapter go,
 * except ones the reader edited; the reader's own events are never touched.
 */
export function setChapterEvents(tl: Timeline, chapter: number, events: TimelineEvent[], now = Date.now()): Timeline {
  const kept = tl.events.filter((e) => e.chapter !== chapter || e.source !== 'ai' || e.edited);
  const fresh = events.filter((e) => !kept.some((k) => k.source === 'ai' && k.at === e.at));
  return {
    updatedAt: now,
    events: sortEvents([...kept, ...fresh]),
    built: [...new Set([...tl.built, chapter])].sort((a, b) => a - b),
  };
}

/* ---- Merging the layers ---- */

export interface TimelineItem {
  key: string;
  at: number;
  chapter: number;
  page?: string;
  text: string;
  kind: 'mine' | 'ai' | 'journal' | 'bookmark';
  /** The stored event, for the reader's own and AI events (they can be edited). */
  event?: TimelineEvent;
}

export interface Layers {
  /** Chapter journal entries, by chapter. Shown at the end of their chapter. */
  journal?: Record<number, string>;
  bookmarks?: { index: number; label: string }[];
}

/** The book's places, as much as merging needs: where each chapter starts, and how many words. */
type Places = Pick<Tokenized, 'chapterStart'> & { tokens: { length: number; [i: number]: { page?: string } | undefined } };

const chapterOf = (starts: number[], at: number) => {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

/** Events, journal entries and bookmarks merged into one list in book order. */
export function mergeTimeline(tl: Timeline, places: Places, layers: Layers = {}): TimelineItem[] {
  const n = places.tokens.length;
  const out: TimelineItem[] = tl.events
    .filter((e) => e.at >= 0 && e.at < Math.max(1, n))
    .map((e) => ({ key: e.id, at: e.at, chapter: e.chapter, page: e.page, text: e.text, kind: e.source, event: e }));
  for (const [c, text] of Object.entries(layers.journal ?? {})) {
    const ch = Number(c);
    const t = text?.trim();
    if (!t || !Number.isInteger(ch) || ch < 0 || ch >= places.chapterStart.length) continue;
    const end = Math.max(places.chapterStart[ch], (places.chapterStart[ch + 1] ?? n) - 1);
    out.push({ key: `journal:${ch}`, at: end, chapter: ch, text: t, kind: 'journal' });
  }
  for (const b of layers.bookmarks ?? []) {
    if (b.index < 0 || b.index >= n) continue;
    out.push({
      key: `bookmark:${b.index}`,
      at: b.index,
      chapter: chapterOf(places.chapterStart, b.index),
      page: places.tokens[b.index]?.page,
      text: oneLine(b.label),
      kind: 'bookmark',
    });
  }
  return out.sort((a, b) => a.at - b.at || RANK[a.kind] - RANK[b.kind]);
}

/**
 * Spoiler safety: AI events after the reader's place are hidden unless they ask for the whole book.
 * The reader's own events, journal entries and bookmarks are always shown.
 */
export function visibleItems(items: TimelineItem[], place: number, whole: boolean): { shown: TimelineItem[]; hidden: number } {
  if (whole) return { shown: items, hidden: 0 };
  const shown = items.filter((i) => i.kind !== 'ai' || i.at <= place);
  return { shown, hidden: items.length - shown.length };
}

/** Items grouped by chapter, in order, for showing and exporting. */
export function byChapter(items: TimelineItem[]): { chapter: number; items: TimelineItem[] }[] {
  const out: { chapter: number; items: TimelineItem[] }[] = [];
  for (const i of items) {
    const last = out[out.length - 1];
    if (last && last.chapter === i.chapter) last.items.push(i);
    else out.push({ chapter: i.chapter, items: [i] });
  }
  return out;
}

/* ---- AI ---- */

export interface AiEvent {
  event: string;
  phrase: string;
}

/** The AI's reply in whatever shape it came: `{ events: [...] }` or a bare list, with blanks dropped. */
export function parseTimelineReply(raw: unknown): AiEvent[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { events?: unknown }).events)
      ? (raw as { events: unknown[] }).events
      : [];
  const out: AiEvent[] = [];
  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    const r = x as Record<string, unknown>;
    const event = typeof r.event === 'string' ? r.event : typeof r.text === 'string' ? r.text : '';
    const phrase = typeof r.phrase === 'string' ? r.phrase : typeof r.quote === 'string' ? r.quote : '';
    const e = oneLine(event, 160);
    const p = phrase
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["“‘']+|["”’']+$/g, '');
    if (e && p) out.push({ event: e, phrase: p });
  }
  return out;
}

/**
 * Find each AI event's phrase in the chapter (word for word, from `from` to `to`). Events whose
 * phrase isn't there are dropped and counted; two events at the same place keep the first.
 */
export function placeEvents(
  tk: Tokenized,
  chapter: number,
  items: AiEvent[],
  from = tk.chapterStart[chapter] ?? 0,
  to = tk.chapterStart[chapter + 1] ?? tk.tokens.length,
  id: () => string = () => Math.random().toString(36).slice(2, 10),
): { events: TimelineEvent[]; dropped: number } {
  const events: TimelineEvent[] = [];
  let dropped = 0;
  for (const it of items) {
    const m = matchQuote(tk, it.phrase, from, to);
    if (!m) {
      dropped++;
      continue;
    }
    if (events.some((e) => e.at === m.start)) continue;
    events.push({ id: id(), at: m.start, chapter, page: tk.tokens[m.start]?.page, text: it.event, source: 'ai', quote: m.text });
  }
  return { events: sortEvents(events), dropped };
}

/**
 * Chapters for the AI to go through: from the first real chapter (not the contents or title page)
 * up to `upTo`, skipping near-empty ones and any already built.
 */
export function chaptersToBuild(
  chapters: Chapter[],
  tk: Pick<Tokenized, 'chapterStart'> & { tokens: { length: number } },
  upTo: number,
  built: number[],
): number[] {
  const out: number[] = [];
  const done = new Set(built);
  for (let c = firstRealChapter(chapters); c <= Math.min(upTo, chapters.length - 1); c++) {
    const words = (tk.chapterStart[c + 1] ?? tk.tokens.length) - tk.chapterStart[c];
    if (words >= 150 && !done.has(c)) out.push(c);
  }
  return out;
}

/** How many words of a chapter go to the AI at once: small enough for the on-device model's memory. */
export const partWords = (provider?: string) => (provider === 'local' ? 1800 : provider === 'ollama' ? 12000 : 40000);

/**
 * A chapter's text in parts of at most `max` words, split between paragraphs where possible
 * (a very long paragraph is split between sentences). The text is the book's own, so phrases
 * the AI copies from a part can be found in the book.
 */
export function chapterParts(ch: Chapter, max: number): string[] {
  const count = (s: string) => s.split(/\s+/).filter(Boolean).length;
  const pieces: string[] = [];
  for (const p of ch.paras) {
    if (count(p.text) <= max) {
      pieces.push(p.text);
      continue;
    }
    // Split a long paragraph between sentences, or between words if a sentence is too long.
    const sentences = p.text.match(/[^.!?…]+[.!?…]+["'’”)\]]*\s*|[^.!?…]+$/g) ?? [p.text];
    let cur: string[] = [];
    let n = 0;
    for (const s of sentences) {
      const w = s.split(/\s+/).filter(Boolean);
      if (w.length > max) {
        if (cur.length) pieces.push(cur.join(' '));
        cur = [];
        n = 0;
        for (let i = 0; i < w.length; i += max) pieces.push(w.slice(i, i + max).join(' '));
        continue;
      }
      if (n + w.length > max && cur.length) {
        pieces.push(cur.join(' '));
        cur = [];
        n = 0;
      }
      cur.push(s.trim());
      n += w.length;
    }
    if (cur.length) pieces.push(cur.join(' '));
  }
  const parts: string[] = [];
  let cur: string[] = [];
  let n = 0;
  for (const piece of pieces) {
    const w = count(piece);
    if (n + w > max && cur.length) {
      parts.push(cur.join('\n\n'));
      cur = [];
      n = 0;
    }
    cur.push(piece);
    n += w;
  }
  if (cur.length) parts.push(cur.join('\n\n'));
  return parts.filter((p) => p.trim());
}

/** How many events to ask for: about one per 500 words, two to eight a chapter, shared between its parts. */
export function eventsWanted(chapterWords: number, partWords = chapterWords): number {
  const total = Math.min(8, Math.max(2, Math.round(chapterWords / 500)));
  return Math.max(1, Math.round((total * partWords) / Math.max(1, chapterWords)));
}

/* ---- Export ---- */

const KIND_NOTE: Record<TimelineItem['kind'], string> = { mine: '', ai: '', journal: ' (your journal)', bookmark: ' (bookmark)' };

function lines(items: TimelineItem[], titles: string[], bullet: string, heading: (t: string) => string): string[] {
  const out: string[] = [];
  for (const g of byChapter(items)) {
    out.push(heading(titles[g.chapter] ?? `Chapter ${g.chapter + 1}`), '');
    for (const i of g.items) out.push(`${bullet}${i.page ? `p. ${i.page}: ` : ''}${oneLine(i.text, 400)}${KIND_NOTE[i.kind]}`);
    out.push('');
  }
  return out;
}

/** The timeline as Markdown, chapter by chapter. AI events are labelled as such. */
export function timelineMarkdown(book: { title: string; author?: string; chapters: { title: string }[] }, items: TimelineItem[]): string {
  const ai = items.some((i) => i.kind === 'ai');
  return [
    `# ${book.title}${book.author ? `, ${book.author}` : ''}: timeline of events`,
    '',
    ...(ai ? ['_Events not marked as yours were found by AI from the text. Check anything you rely on._', ''] : []),
    ...lines(
      items.map((i) => (i.kind === 'mine' && ai ? { ...i, text: `${i.text} (yours)` } : i)),
      book.chapters.map((c) => c.title),
      '- ',
      (t) => `## ${t}`,
    ),
  ].join('\n');
}

/** The timeline as plain text, for pasting anywhere. */
export function timelineText(book: { title: string; author?: string; chapters: { title: string }[] }, items: TimelineItem[]): string {
  const ai = items.some((i) => i.kind === 'ai');
  const title = `${book.title}${book.author ? `, ${book.author}` : ''}: timeline of events`;
  return [
    title,
    '',
    ...(ai ? ['Events not marked as yours were found by AI from the text. Check anything you rely on.', ''] : []),
    ...lines(
      items.map((i) => (i.kind === 'mine' && ai ? { ...i, text: `${i.text} (yours)` } : i)),
      book.chapters.map((c) => c.title),
      '• ',
      (t) => t,
    ),
  ].join('\n');
}
