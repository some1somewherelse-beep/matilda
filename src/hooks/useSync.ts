import { useCallback, useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Settings } from '../lib/types';
import { onLocalChange } from '../lib/storage';

export interface SyncState {
  available: boolean;
  builtIn: boolean;
  email: string | null;
  busy: boolean;
  lastSynced: number | null;
  error: string;
  linkSentTo: string;
  online: boolean;
  sendLink: (email: string) => Promise<void>;
  syncNow: () => Promise<void>;
  signOut: () => Promise<void>;
}

const BUILT = !!(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_KEY);

/** Signs in to Supabase and keeps the library in step across devices. */
export function useSync(settings: Settings, afterPull: () => void): SyncState {
  const available = BUILT || !!(settings.syncUrl && settings.syncKey);
  const [sb, setSb] = useState<SupabaseClient | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastSynced, setLastSynced] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [linkSentTo, setLinkSentTo] = useState('');
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
    };
  }, []);
  const afterPullRef = useRef(afterPull);
  afterPullRef.current = afterPull;

  useEffect(() => {
    if (!available) {
      setSb(null);
      setEmail(null);
      return;
    }
    let cancelled = false;
    let unsub = () => {};
    void import('../lib/sync').then(({ getClient }) => {
      if (cancelled) return;
      const c = getClient(settings);
      setSb(c);
      if (!c) return;
      const { data } = c.auth.onAuthStateChange((_e, session) => {
        setEmail(session?.user?.email ?? null);
        if (session) setLinkSentTo('');
      });
      unsub = () => data.subscription.unsubscribe();
      void c.auth.getSession().then(({ data }) => setEmail(data.session?.user?.email ?? null));
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [available, settings.syncUrl, settings.syncKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const syncNow = useCallback(async () => {
    if (!sb || !email) return;
    // Offline is normal for an app that reads offline: wait for the connection.
    if (!navigator.onLine) return setError('');
    setBusy(true);
    try {
      const { syncNow } = await import('../lib/sync');
      const r = await syncNow(sb);
      setError('');
      setLastSynced(Date.now());
      if (r.pulled) afterPullRef.current();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [sb, email]);

  // Sync on sign-in, when the tab comes back, every minute while open, and shortly after local edits.
  useEffect(() => {
    if (!sb || !email) return;
    void syncNow();
    let t: number | undefined;
    const soon = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => void syncNow(), 1500);
    };
    const off = onLocalChange(soon);
    const onVis = () => void syncNow();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', onVis);
    const every = window.setInterval(() => document.visibilityState === 'visible' && void syncNow(), 60_000);
    return () => {
      off();
      window.clearTimeout(t);
      window.clearInterval(every);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onVis);
    };
  }, [sb, email, syncNow]);

  return {
    available,
    builtIn: BUILT,
    email,
    busy,
    lastSynced,
    error,
    linkSentTo,
    online,
    sendLink: async (to: string) => {
      if (!sb) return;
      setError('');
      try {
        const { sendLink } = await import('../lib/sync');
        await sendLink(sb, to);
        setLinkSentTo(to);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    syncNow,
    signOut: async () => {
      await sb?.auth.signOut();
      setEmail(null);
      setLastSynced(null);
    },
  };
}
