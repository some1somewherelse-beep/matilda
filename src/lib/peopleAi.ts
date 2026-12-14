import { AiError, personProfile, type Keys } from './ai';
import { cloudRefusal } from './onDevice';
import type { Tokenized } from './rsvp';
import { parseProfileReply, passagesFor, placePoints, profileWords, type PersonAi } from './people';

/**
 * Write a character profile with the reader's AI, from the passages that mention them up to `limit`
 * (the reader's place, or the end of the book). Every claim must carry a phrase found word for word
 * in that text; the ones that aren't are dropped and counted.
 */
export async function writeProfile(o: {
  keys: Keys;
  book: { title: string; author?: string; chapters: { title: string }[]; confidential?: boolean };
  tk: Tokenized;
  name: string;
  /** Where they appear: mentions, and in plays the start of each of their speeches. */
  at: number[];
  limit: number;
  whole: boolean;
  signal?: AbortSignal;
  ask?: typeof personProfile;
  now?: number;
}): Promise<PersonAi> {
  // A book kept on this device only never goes to a cloud AI, wherever this is started from.
  const refused = cloudRefusal(o.keys.provider, !!o.book.confidential || undefined);
  if (refused) throw new AiError(refused);
  const { text, passages } = passagesFor(
    o.tk,
    o.book.chapters.map((c) => c.title),
    o.at,
    o.limit,
    profileWords(o.keys.provider),
  );
  if (!passages)
    throw new AiError(`${o.name} isn’t mentioned ${o.whole ? 'in the book' : 'before your place'} yet, so there’s nothing to write a profile from.`);
  const raw = await (o.ask ?? personProfile)(o.keys, o.book, o.name, text, !o.whole, o.signal);
  const items = parseProfileReply(raw);
  if (!items.length) throw new AiError('The answer came back in an unexpected shape. Try again.');
  const { points, dropped } = placePoints(o.tk, items, o.limit);
  return { writtenAt: o.now ?? Date.now(), whole: o.whole, upTo: o.limit, points, dropped };
}
