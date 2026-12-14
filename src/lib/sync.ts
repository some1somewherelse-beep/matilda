import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { keys } from 'idb-keyval';
import type { BookMeta, Progress, Quote, Settings, StoredBook } from './types';
import {
  bookOfKey,
  deleteDerived,
  forgetTombstone,
  listBooks,
  listQuotes,
  listStamps,
  listTombstones,
  loadBook,
  rawGet,
  rawSet,
  saveBook,
  saveProgress,
  setStamp,
  allProgress,
  getShelves,
  getWords,
  getExams,
} from './storage';
import { mergeWords, sameWords, shareableWords, type WordList } from './words';
import { mergeTimelines, sameTimeline, type Timeline } from './timeline';
import { mergePeople, samePeople, type People } from './people';
import { NO_SHELVES, setOnShelf, type Shelves } from './shelves';
import { NO_EXAMS, keepPrivateBooks, withoutBooks, type ExamList } from './exams';
import { mergePractice, samePractice, tidyPractice, type Practice } from './practice';
import { del, update } from 'idb-keyval';

/**
 * Sync through a Supabase table `matilda_items (user_id, key, value jsonb, updated_at)`
 * protected by row-level security, so each person only ever sees their own rows.
 * Every item carries a timestamp; whichever side is newer wins. Deletions travel
 * as tombstones ({ deleted: true }).
 */

const TABLE = 'matilda_items';
const BUILT_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const BUILT_KEY = import.meta.env.VITE_SUPABASE_KEY as string | undefined;

let client: SupabaseClient | null = null;
let clientFor = '';

export function syncConfig(s: Pick<Settings, 'syncUrl' | 'syncKey'>) {
  const url = (s.syncUrl || BUILT_URL || '').trim().replace(/\/+$/, '');
  const key = (s.syncKey || BUILT_KEY || '').trim();
  return url && key ? { url, key } : null;
}
export const builtInSync = !!(BUILT_URL && BUILT_KEY);

export function getClient(s: Pick<Settings, 'syncUrl' | 'syncKey'>): SupabaseClient | null {
  const c = syncConfig(s);
  if (!c) return null;
  const id = `${c.url}|${c.key}`;
  if (!client || clientFor !== id) {
    client = createClient(c.url, c.key, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit', storageKey: 'matilda:auth' },
    });
    clientFor = id;
  }
  return client;
}

export async function sendLink(sb: SupabaseClient, email: string) {
  const redirect = location.origin + location.pathname;
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect, shouldCreateUser: true } });
  if (error) throw new Error(friendly(error.message));
}

function friendly(m: string): string {
  if (/rate limit|too many/i.test(m)) return 'Too many sign-in emails in a short time. Wait a minute and try again.';
  if (/invalid.*email/i.test(m)) return 'That email address doesn’t look right.';
  if (/relation .* does not exist|matilda_items/i.test(m)) return 'The sync table is missing. Run the setup SQL in your Supabase project.';
  if (/failed to fetch|network/i.test(m)) return 'Couldn’t reach the sync server. Check your connection.';
  if (/JWT|apikey|api key|invalid.*key/i.test(m)) return 'The sync key was rejected. Check the Supabase URL and publishable key.';
  return m;
}

interface Row {
  key: string;
  updated_at: number;
}
interface Local {
  stamp: number;
  value: () => Promise<unknown>;
}

const DELETED = { deleted: true };

/* Books are large, so they travel gzipped (about a quarter of the size). */
async function pack(v: unknown): Promise<unknown> {
  if (typeof CompressionStream === 'undefined') return v;
  const gz = await new Response(new Blob([JSON.stringify(v)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  let bin = '';
  const bytes = new Uint8Array(gz);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { gz: btoa(bin) };
}
export async function unpack(v: unknown): Promise<unknown> {
  const gz = (v as { gz?: string } | null)?.gz;
  if (typeof gz !== 'string') return v;
  const bytes = Uint8Array.from(atob(gz), (c) => c.charCodeAt(0));
  return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}

/** Whose a key is: a book kept on this device only, a deleted book, or neither. */
type Owner = (key: string) => 'private' | 'gone' | undefined;

/** Everything on this device that should sync, with its last-changed time. */
async function localItems(): Promise<{ items: Map<string, Local>; owner: Owner }> {
  const out = new Map<string, Local>();
  const metas = await listBooks();
  const tombs = await listTombstones();
  const priv = new Set(metas.filter((m) => m.confidential).map((m) => m.id));
  const shelf = new Set(metas.map((m) => m.id));
  const quotes = await listQuotes();
  const quoteBook = new Map(quotes.map((q) => [`quote:${q.id}`, q.bookId]));
  const owner: Owner = (key) => {
    const id = key.startsWith('quote:') ? quoteBook.get(key) : key.startsWith('book:') ? key.slice(5) : bookOfKey(key);
    if (!id) return undefined;
    if (priv.has(id)) return 'private';
    // A deleted book's own record syncs as usual; what was made from it never comes back. Quotes outlive their book.
    if (!shelf.has(id) && tombs[`book:${id}`] && !key.startsWith('book:') && !key.startsWith('quote:')) return 'gone';
    return undefined;
  };
  for (const m of metas) {
    if (priv.has(m.id)) continue;
    out.set(`book:${m.id}`, {
      stamp: m.updatedAt ?? m.addedAt,
      value: async () => {
        const b = await loadBook(m.id);
        if (!b) return DELETED;
        const { lastOpened: _l, ...rest } = b;
        void _l;
        return rest;
      },
    });
  }
  const prog = await allProgress(metas.filter((m) => !priv.has(m.id)).map((m) => m.id));
  for (const [id, p] of Object.entries(prog)) out.set(`progress:${id}`, { stamp: p.updatedAt, value: async () => p });
  for (const q of quotes) if (!priv.has(q.bookId)) out.set(`quote:${q.id}`, { stamp: q.updatedAt ?? q.createdAt, value: async () => q });
  // Summaries and AI results carry the time they were written; ones saved before that existed count as 1.
  const stamps = await listStamps();
  for (const k of await keys()) {
    const key = String(k);
    if (owner(key)) continue;
    if (key.startsWith('summary:') || key.startsWith('ai:')) out.set(key, { stamp: stamps[key] ?? 1, value: () => rawGet(key) });
    if (
      key.startsWith('bookmarks:') ||
      key.startsWith('journal:') ||
      key.startsWith('timeline:') ||
      key.startsWith('people:') ||
      key.startsWith('practice:') ||
      key.startsWith('cover:') ||
      key.startsWith('essay:')
    ) {
      const v = await rawGet<{ updatedAt: number }>(key);
      if (v) out.set(key, { stamp: v.updatedAt, value: async () => v });
    }
    if (key === 'shelves') {
      // Books kept on this device only stay off the shared copy.
      const v = await rawGet<Shelves>(key);
      if (v)
        out.set(key, { stamp: v.updatedAt, value: async () => ({ ...v, books: Object.fromEntries(Object.entries(v.books).filter(([id]) => !priv.has(id))) }) });
    }
    if (key === 'wantToRead') {
      const v = await rawGet<{ updatedAt: number }>(key);
      if (v) out.set(key, { stamp: v.updatedAt, value: async () => v });
    }
    if (key === 'words') {
      // Words looked up in books kept on this device only travel without their sentences.
      const v = await rawGet<WordList>(key);
      if (v) out.set(key, { stamp: v.updatedAt, value: async () => shareableWords(v, priv) });
    }
    if (key === 'exams') {
      // Books kept on this device only, and their tasks, stay off the shared copy.
      const v = await rawGet<ExamList>(key);
      if (v) out.set(key, { stamp: v.updatedAt, value: async () => withoutBooks(v, priv) });
    }
  }
  for (const [key, t] of Object.entries(tombs)) {
    const cur = out.get(key);
    if (!cur || cur.stamp <= t) out.set(key, { stamp: t, value: async () => DELETED });
  }
  return { items: out, owner };
}

const remember = async (key: string, stamp: number) => rawSet('tombstones', { ...(await listTombstones()), [key]: stamp });

async function applyRemote(key: string, value: unknown, stamp: number): Promise<void> {
  const gone = !!(value && typeof value === 'object' && (value as { deleted?: boolean }).deleted);
  const [kind, ...rest] = key.split(':');
  const id = rest.join(':');
  if (kind === 'book') {
    if (gone) {
      await update<BookMeta[]>('library', (l = []) => l.filter((b) => b.id !== id));
      await del(`book:${id}`);
      await deleteDerived(id);
      await remember(key, stamp);
      return;
    }
    const prev = (await listBooks()).find((b) => b.id === id);
    await saveBook({ ...(value as StoredBook), lastOpened: prev?.lastOpened, updatedAt: stamp });
    await forgetTombstone(key);
  } else if (kind === 'quote') {
    if (gone) {
      await update<Quote[]>('quotes', (l = []) => l.filter((q) => q.id !== id));
      await remember(key, stamp);
    } else {
      const q = value as Quote;
      await update<Quote[]>('quotes', (l = []) => [...l.filter((x) => x.id !== id), q].sort((a, b) => b.createdAt - a.createdAt));
    }
  } else if (
    [
      'progress',
      'summary',
      'ai',
      'bookmarks',
      'journal',
      'timeline',
      'people',
      'practice',
      'cover',
      'shelves',
      'essay',
      'wantToRead',
      'words',
      'exams',
    ].includes(kind)
  ) {
    if (gone) {
      await del(key);
      await remember(key, stamp);
      return;
    }
    if (kind === 'progress') await saveProgress(id, value as Progress);
    else if (kind === 'shelves') await rawSet(key, await keepPrivateShelves(value as Shelves));
    else if (kind === 'words') await rawSet(key, await mergeRemoteWords(value as WordList, stamp));
    else if (kind === 'exams') await rawSet(key, await keepPrivateExams(value as ExamList));
    else if (kind === 'timeline' || kind === 'people') await rawSet(key, await mergeRemoteEntries(key, kind, value, stamp));
    else if (kind === 'practice') await rawSet(key, await mergeRemotePractice(key, value, stamp));
    else await rawSet(key, value);
    if (kind === 'wantToRead' && typeof window !== 'undefined') window.dispatchEvent(new Event('matilda:want'));
    if (kind === 'words' && typeof window !== 'undefined') window.dispatchEvent(new Event('matilda:words'));
    if (kind === 'exams' && typeof window !== 'undefined') window.dispatchEvent(new Event('matilda:exams'));
    if (kind === 'summary' || kind === 'ai') await setStamp(key, stamp);
    await forgetTombstone(key);
  }
}

/** Exams from another device, with this device's own books (kept here only) and their tasks left in. */
async function keepPrivateExams(theirs: ExamList): Promise<ExamList> {
  const priv = new Set((await listBooks()).filter((m) => m.confidential).map((m) => m.id));
  return keepPrivateBooks({ ...NO_EXAMS, ...theirs }, await getExams(), priv);
}

/** Shelves from another device, with this device's own books (kept here only) left where they were. */
async function keepPrivateShelves(theirs: Shelves): Promise<Shelves> {
  const mine = await getShelves();
  let out: Shelves = { ...NO_SHELVES, ...theirs };
  for (const m of await listBooks()) if (m.confidential) for (const n of mine.books[m.id] ?? []) out = setOnShelf(out, m.id, n, true);
  return out;
}

/**
 * Words from another device merged with this one's, so look-ups made on both are kept. If this device adds anything
 * the other copy lacks, the result is stamped later so it goes back up on the next sync.
 */
async function mergeRemoteWords(theirs: WordList, stamp: number): Promise<WordList> {
  const out = mergeWords(await getWords(), theirs);
  const priv = new Set((await listBooks()).filter((m) => m.confidential).map((m) => m.id));
  const differs = !sameWords(shareableWords(out, priv), mergeWords({ updatedAt: 0, items: [] }, theirs));
  return { ...out, updatedAt: differs ? Math.max(Date.now(), stamp + 1) : stamp };
}

/**
 * A book's timeline or character notes from another device, merged with this one's entry by entry, so events and
 * notes added on both are kept. If this device adds anything, the result is stamped later so it goes back up.
 */
async function mergeRemoteEntries(key: string, kind: 'timeline' | 'people', theirs: unknown, stamp: number): Promise<Timeline | People> {
  const mine = await rawGet<Timeline & People>(key);
  if (!mine) return theirs as Timeline | People;
  const out = kind === 'timeline' ? mergeTimelines(mine, theirs as Timeline) : mergePeople(mine, theirs as People);
  const differs = kind === 'timeline' ? !sameTimeline(out as Timeline, theirs as Timeline) : !samePeople(out as People, theirs as People);
  return { ...out, updatedAt: differs ? Math.max(Date.now(), stamp + 1) : stamp };
}

/**
 * Practice attempts from another device merged attempt by attempt with this one's. If this device has anything
 * the other copy lacks, the result is stamped later so it goes back up on the next sync.
 */
async function mergeRemotePractice(key: string, theirs: unknown, stamp: number): Promise<Practice> {
  const out = mergePractice(await rawGet(key), theirs);
  const differs = !samePractice(out, tidyPractice(theirs));
  return { ...out, updatedAt: differs ? Math.max(Date.now(), stamp + 1) : stamp };
}

export interface SyncResult {
  pulled: number;
  pushed: number;
}

let running: Promise<SyncResult> | null = null;

/** Two-way sync. Safe to call often: it only moves what changed. */
export function syncNow(sb: SupabaseClient): Promise<SyncResult> {
  if (!running) running = doSync(sb).finally(() => (running = null));
  return running;
}

async function doSync(sb: SupabaseClient): Promise<SyncResult> {
  const { data: session } = await sb.auth.getSession();
  if (!session.session) throw new Error('Sign in to sync.');
  const remote = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb
      .from(TABLE)
      .select('key, updated_at')
      .range(from, from + 999);
    if (error) throw new Error(friendly(error.message));
    for (const r of data as Row[]) remote.set(r.key, Number(r.updated_at));
    if (data.length < 1000) break;
  }
  const { items: local, owner } = await localItems();

  const pull: string[] = [];
  for (const [k, t] of remote) {
    const mine = local.get(k);
    if (mine && mine.stamp >= t) continue;
    if (owner(k)) {
      // Kept on this device only, or made from a deleted book: never fetch it, and clear the server's copy.
      local.set(k, { stamp: t + 1, value: async () => DELETED });
      await remember(k, t + 1);
    } else pull.push(k);
  }
  const push = [...local].filter(([k, l]) => !remote.has(k) || remote.get(k)! < l.stamp);

  for (let i = 0; i < pull.length; i += 20) {
    const batch = pull.slice(i, i + 20);
    const { data, error } = await sb.from(TABLE).select('key, value, updated_at').in('key', batch);
    if (error) throw new Error(friendly(error.message));
    for (const r of data as (Row & { value: unknown })[]) await applyRemote(r.key, await unpack(r.value), Number(r.updated_at));
  }

  // Books can be large, so send them one at a time; small items in batches.
  const small: { key: string; value: unknown; updated_at: number }[] = [];
  for (const [key, l] of push) {
    const row = { key, value: await l.value(), updated_at: l.stamp };
    if (key.startsWith('book:')) {
      if (!(row.value as { deleted?: boolean }).deleted) row.value = await pack(row.value);
      const { error } = await sb.from(TABLE).upsert(row);
      if (error) throw new Error(friendly(error.message));
    } else small.push(row);
  }
  for (let i = 0; i < small.length; i += 100) {
    const { error } = await sb.from(TABLE).upsert(small.slice(i, i + 100));
    if (error) throw new Error(friendly(error.message));
  }
  return { pulled: pull.length, pushed: push.length };
}
