import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { keys } from 'idb-keyval';
import type { BookMeta, Progress, Quote, Settings, StoredBook } from './types';
import { forgetTombstone, listBooks, listQuotes, listTombstones, loadBook, rawGet, rawSet, saveBook, saveProgress, allProgress } from './storage';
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

/** Everything on this device that should sync, with its last-changed time. */
async function localItems(): Promise<Map<string, Local>> {
  const out = new Map<string, Local>();
  const metas = await listBooks();
  for (const m of metas) {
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
  const prog = await allProgress(metas.map((m) => m.id));
  for (const [id, p] of Object.entries(prog)) out.set(`progress:${id}`, { stamp: p.updatedAt, value: async () => p });
  for (const q of await listQuotes()) out.set(`quote:${q.id}`, { stamp: q.updatedAt ?? q.createdAt, value: async () => q });
  // Paid-for AI results never change once made, so stamp them 1: copy if missing.
  for (const k of await keys()) {
    const key = String(k);
    if (key.startsWith('summary:') || key.startsWith('ai:')) out.set(key, { stamp: 1, value: () => rawGet(key) });
    if (key.startsWith('bookmarks:') || key.startsWith('journal:')) {
      const v = await rawGet<{ updatedAt: number }>(key);
      if (v) out.set(key, { stamp: v.updatedAt, value: async () => v });
    }
  }
  for (const [key, t] of Object.entries(await listTombstones())) {
    const cur = out.get(key);
    if (!cur || cur.stamp <= t) out.set(key, { stamp: t, value: async () => DELETED });
  }
  return out;
}

async function applyRemote(key: string, value: unknown, stamp: number): Promise<void> {
  const gone = !!(value && typeof value === 'object' && (value as { deleted?: boolean }).deleted);
  const [kind, ...rest] = key.split(':');
  const id = rest.join(':');
  if (kind === 'book') {
    if (gone) {
      await update<BookMeta[]>('library', (l = []) => l.filter((b) => b.id !== id));
      await Promise.all([del(`book:${id}`), del(`progress:${id}`)]);
      await rawSet('tombstones', { ...(await listTombstones()), [key]: stamp });
      return;
    }
    const prev = (await listBooks()).find((b) => b.id === id);
    await saveBook({ ...(value as StoredBook), lastOpened: prev?.lastOpened, updatedAt: stamp });
    await forgetTombstone(key);
  } else if (kind === 'progress') {
    if (!gone) await saveProgress(id, value as Progress);
  } else if (kind === 'quote') {
    if (gone) {
      await update<Quote[]>('quotes', (l = []) => l.filter((q) => q.id !== id));
      await rawSet('tombstones', { ...(await listTombstones()), [key]: stamp });
    } else {
      const q = value as Quote;
      await update<Quote[]>('quotes', (l = []) => [...l.filter((x) => x.id !== id), q].sort((a, b) => b.createdAt - a.createdAt));
    }
  } else if (kind === 'summary' || kind === 'ai' || kind === 'bookmarks' || kind === 'journal') {
    if (!gone) await rawSet(key, value);
  }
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
    const { data, error } = await sb.from(TABLE).select('key, updated_at').range(from, from + 999);
    if (error) throw new Error(friendly(error.message));
    for (const r of data as Row[]) remote.set(r.key, Number(r.updated_at));
    if (data.length < 1000) break;
  }
  const local = await localItems();

  const pull = [...remote].filter(([k, t]) => !local.has(k) || local.get(k)!.stamp < t).map(([k]) => k);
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
