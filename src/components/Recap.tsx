import { openAiSettings } from '../lib/openAi';
import { useAiWork } from '../hooks/useAiWork';
import type { Settings, StoredBook } from '../lib/types';
import { aiKeys, hasAi } from '../lib/settings';
import type { Tokenized } from '../lib/rsvp';
import { useAi } from '../hooks/useAi';

/** "Previously…": the story so far, for picking a book back up. */
export function Recap({
  book,
  tk,
  index,
  settings,
  summaryFor,
  onClose,
}: {
  book: StoredBook;
  tk: Tokenized;
  index: number;
  settings: Settings;
  summaryFor: (c: number) => string | undefined;
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  const work = useAiWork(settings.aiProvider);
  // Recaps are kept per stretch of about 500 words, so reopening at the same place reuses one.
  const at = Math.floor(index / 500) * 500;
  const chapter = tk.tokens[index]?.chapter ?? 0;
  const ai = useAi<string>('recap', book.id, at, async (signal) => {
    const earlier = book.chapters.slice(0, chapter).map((c, i) => ({ title: c.title, summary: summaryFor(i) }));
    const from = Math.max(tk.chapterStart[Math.max(0, chapter - 1)], index - 4000);
    const before = tk.tokens
      .slice(from, index + 1)
      .map((t) => t.text + (t.stop >= 3 ? '\n\n' : t.lineEnd ? '\n' : ' '))
      .join('');
    const { recap } = await import('../lib/ai');
    return recap(aiKeys(settings), book, earlier, book.chapters[chapter].title, before, signal);
  });

  return (
    <aside className="recap" aria-label="The story so far">
      <div className="recap__head">
        <p className="pause-card__kicker">Previously</p>
        <button className="btn btn--ghost btn--sm" onClick={onClose} aria-label="Close the recap">
          ×
        </button>
      </div>
      {ai.data ? (
        <p className="recap__text">{ai.data}</p>
      ) : !hasAi(settings) ? (
        <p>
          <button className="link" onClick={openAiSettings}>
            Add a free AI key in Settings
          </button>{' '}
          to get a reminder of the story so far.
        </p>
      ) : (
        <p>
          <button className="btn" disabled={ai.busy} onClick={() => void ai.start()}>
            {ai.busy ? (work ?? 'Remembering…') : 'Remind me what’s happened'}
          </button>
        </p>
      )}
      {ai.error && <p className="error">{ai.error}</p>}
    </aside>
  );
}
