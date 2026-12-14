import { AiError, timelineEvents, type Keys } from './ai';
import { cloudRefusal } from './onDevice';
import type { Tokenized } from './rsvp';
import type { Chapter } from './types';
import { chapterParts, eventsWanted, parseTimelineReply, partWords, placeEvents, type TimelineEvent } from './timeline';

export interface BuildStep {
  chapter: number;
  /** Which chapter of how many in this run, and which part of the chapter. */
  n: number;
  of: number;
  part: number;
  parts: number;
}

/**
 * Build the timeline chapter by chapter with the reader's AI. Each chapter goes in parts small
 * enough for the AI's memory; every event must carry a phrase that is found word for word in
 * that chapter, and the ones that aren't are dropped and counted. `onChapter` is called after
 * each chapter so a stopped run keeps what it found.
 */
export async function buildTimeline(o: {
  keys: Keys;
  book: { title: string; author?: string; chapters: Chapter[]; confidential?: boolean };
  tk: Tokenized;
  chapters: number[];
  signal?: AbortSignal;
  onStep?: (s: BuildStep) => void;
  onChapter: (chapter: number, events: TimelineEvent[], dropped: number) => void | Promise<void>;
  ask?: typeof timelineEvents;
}): Promise<{ chapters: number; found: number; dropped: number }> {
  // A book kept on this device only never goes to a cloud AI, wherever this is started from.
  const refused = cloudRefusal(o.keys.provider, !!o.book.confidential || undefined);
  if (refused) throw new AiError(refused);
  const ask = o.ask ?? timelineEvents;
  const max = partWords(o.keys.provider);
  let found = 0;
  let dropped = 0;
  let done = 0;
  for (let n = 0; n < o.chapters.length; n++) {
    const c = o.chapters[n];
    const ch = o.book.chapters[c];
    if (!ch) continue;
    const parts = chapterParts(ch, max);
    const words = parts.reduce((s, p) => s + p.split(/\s+/).filter(Boolean).length, 0);
    const events: TimelineEvent[] = [];
    let lost = 0;
    for (let i = 0; i < parts.length; i++) {
      if (o.signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      o.onStep?.({ chapter: c, n: n + 1, of: o.chapters.length, part: i + 1, parts: parts.length });
      const pw = parts[i].split(/\s+/).filter(Boolean).length;
      const title = parts.length > 1 ? `${ch.title} (part ${i + 1} of ${parts.length})` : ch.title;
      const raw = await ask(o.keys, o.book, title, parts[i], eventsWanted(words, pw), o.signal);
      const placed = placeEvents(o.tk, c, parseTimelineReply(raw));
      lost += placed.dropped;
      for (const e of placed.events) if (!events.some((x) => x.at === e.at)) events.push(e);
    }
    events.sort((a, b) => a.at - b.at);
    await o.onChapter(c, events, lost);
    found += events.length;
    dropped += lost;
    done++;
  }
  return { chapters: done, found, dropped };
}
