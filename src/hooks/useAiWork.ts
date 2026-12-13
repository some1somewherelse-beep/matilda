import { useEffect, useState } from 'react';
import type { Settings } from '../lib/types';

/** For open-source models: what the model is doing now (downloading, reading part 2 of 5…), or null. */
export function useAiWork(provider: Settings['aiProvider']): string | null {
  const [work, setWork] = useState<string | null>(null);
  useEffect(() => {
    if (provider !== 'local' && provider !== 'ollama') return setWork(null);
    let off = () => {};
    let live = true;
    void import('../lib/local').then((m) => {
      if (live) off = m.onWork(setWork);
    });
    return () => {
      live = false;
      off();
    };
  }, [provider]);
  return work;
}
