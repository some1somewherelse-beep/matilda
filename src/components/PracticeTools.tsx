import { Suspense, lazy, useEffect, useState } from 'react';
import type { BookMeta, Quote, Settings } from '../lib/types';

const Practice = lazy(() => import('./Practice').then((m) => ({ default: m.Practice })));

type Open = { bookId: string; planId?: string } | null;
const EVENT = 'matilda:practice';

/** Open timed essay practice for a book, starting from an essay plan when one is given. */
export const openPractice = (bookId: string, planId?: string) => window.dispatchEvent(new CustomEvent<Open>(EVENT, { detail: { bookId, planId } }));

/** Where essay practice opens from anywhere in the library. Loads it only when asked. */
export function PracticeTools({ books, quotes, settings }: { books: BookMeta[]; quotes: Quote[]; settings: Settings }) {
  const [open, setOpen] = useState<Open>(null);
  useEffect(() => {
    const on = (e: Event) => setOpen((e as CustomEvent<Open>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  const meta = open && books.find((b) => b.id === open.bookId);
  if (!open || !meta) return null;
  return (
    <Suspense fallback={null}>
      <Practice
        key={`${open.bookId}:${open.planId ?? ''}`}
        meta={meta}
        planId={open.planId}
        books={books}
        quotes={quotes}
        settings={settings}
        onClose={() => setOpen(null)}
      />
    </Suspense>
  );
}
