import { Suspense, lazy, useEffect, useState } from 'react';
import type { BookMeta, Quote, Settings } from '../lib/types';

const EssayPlanner = lazy(() => import('./EssayPlanner').then((m) => ({ default: m.EssayPlanner })));
const ComparePassages = lazy(() => import('./ComparePassages').then((m) => ({ default: m.ComparePassages })));

type Open = { kind: 'plan'; bookId?: string } | { kind: 'compare'; quoteId?: string } | null;
const EVENT = 'matilda:essay-tools';

/** Open the essay planner, on the latest plan for a book when one is given. */
export const openEssayPlanner = (bookId?: string) => window.dispatchEvent(new CustomEvent<Open>(EVENT, { detail: { kind: 'plan', bookId } }));
/** Open "Compare two passages", with a saved quote already on the left when one is given. */
export const openCompare = (quoteId?: string) => window.dispatchEvent(new CustomEvent<Open>(EVENT, { detail: { kind: 'compare', quoteId } }));

/** Where the essay planner and passage comparison open from anywhere in the library. Loads them only when asked. */
export function EssayTools({ books, quotes, settings }: { books: BookMeta[]; quotes: Quote[]; settings: Settings }) {
  const [open, setOpen] = useState<Open>(null);
  useEffect(() => {
    const on = (e: Event) => setOpen((e as CustomEvent<Open>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  if (!open) return null;
  const close = () => setOpen(null);
  return (
    <Suspense fallback={null}>
      {open.kind === 'plan' ? (
        <EssayPlanner books={books} quotes={quotes} settings={settings} bookId={open.bookId} onClose={close} />
      ) : (
        <ComparePassages books={books} quotes={quotes} settings={settings} quoteId={open.quoteId} onClose={close} />
      )}
    </Suspense>
  );
}
