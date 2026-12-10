import { useCallback, useEffect, useRef, useState } from 'react';
import { getAi, saveAi } from '../lib/storage';

/**
 * Run an AI tool once and remember its answer on this device, keyed by the
 * tool, the book and what it was about (a chapter or passage).
 */
export function useAi<T>(kind: string, bookId: string, scope: string | number, run: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const abort = useRef<AbortController | null>(null);
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    let live = true;
    setData(undefined);
    setError('');
    setBusy(false);
    abort.current?.abort();
    getAi<T>(kind, bookId, scope).then((v) => live && v !== undefined && setData(v));
    return () => {
      live = false;
      abort.current?.abort();
    };
  }, [kind, bookId, scope]);

  const start = useCallback(async () => {
    abort.current?.abort();
    const ctl = new AbortController();
    abort.current = ctl;
    setBusy(true);
    setError('');
    try {
      const v = await runRef.current(ctl.signal);
      if (ctl.signal.aborted) return;
      await saveAi(kind, bookId, scope, v);
      setData(v);
    } catch (e) {
      if (ctl.signal.aborted || (e as Error).name === 'AbortError') return;
      setError((e as Error).name === 'AiError' ? (e as Error).message : `Something went wrong: ${(e as Error).message}`);
    } finally {
      if (!ctl.signal.aborted) setBusy(false);
    }
  }, [kind, bookId, scope]);

  return { data, busy, error, start, clear: () => setData(undefined) };
}
