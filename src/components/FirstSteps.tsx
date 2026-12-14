import { useState } from 'react';
import type { BookMeta, Progress, Settings } from '../lib/types';
import { hasAi } from '../lib/settings';
import { readingState } from '../lib/plan';
import { openAiSettings } from '../lib/openAi';
import { FIRST_STEPS_HIDDEN_KEY, SPEED_FOUND_KEY, firstSteps, flag, latestBook, type StepId } from '../lib/firstSteps';

/** Open Settings at the speed section with the "Find my speed" test running. */
export function openSpeedTest() {
  window.dispatchEvent(new CustomEvent('matilda:open-settings', { detail: 'settings-speed' }));
}

const Tick = () => (
  <svg className="steps__tick" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
    <circle cx="10" cy="10" r="9" />
    <path d="M6 10.5l2.6 2.6L14 7.6" />
  </svg>
);

/**
 * A quiet "First steps" card for newcomers: five things that tick themselves off from real data.
 * Each unticked step is a button that starts it.
 */
export function FirstSteps({
  books,
  progress,
  quotes,
  settings,
  onOpen,
  onPlan,
}: {
  books: BookMeta[];
  progress: Record<string, Progress>;
  quotes: number;
  settings: Settings;
  onOpen: (id: string) => void;
  /** Show a book's finish-date form. */
  onPlan: (id: string) => void;
}) {
  const [hidden, setHidden] = useState(() => flag(FIRST_STEPS_HIDDEN_KEY));
  const { steps, show } = firstSteps({ books, progress, quotes, speedFound: flag(SPEED_FOUND_KEY), hasAi: hasAi(settings) });
  if (hidden || !show) return null;
  const latest = latestBook(books, (b) => readingState(progress[b.id], b.wordCount) === 'finished');
  const start: Record<StepId, () => void> = {
    read: () => latest && onOpen(latest.id),
    quote: () => latest && onOpen(latest.id),
    plan: () => latest && onPlan(latest.id),
    speed: openSpeedTest,
    ai: openAiSettings,
  };
  const left = steps.filter((s) => !s.done).length;
  return (
    <section className="steps" aria-labelledby="steps-head">
      <div className="steps__top">
        <h2 id="steps-head" className="steps__head">
          First steps
        </h2>
        <span className="steps__count muted small">{left === 1 ? '1 to go' : `${left} to go`}</span>
        <button
          className="link steps__hide"
          aria-label="Hide first steps"
          onClick={() => {
            try {
              localStorage.setItem(FIRST_STEPS_HIDDEN_KEY, '1');
            } catch {
              // Hidden for now, if not for next time.
            }
            setHidden(true);
          }}
        >
          Hide
        </button>
      </div>
      <ol className="steps__list">
        {steps.map((s) => (
          <li key={s.id} className={`steps__item ${s.done ? 'is-done' : ''}`}>
            {s.done ? (
              <span className="steps__done">
                <Tick />
                <span>{s.label}</span>
                <span className="sr-only">, done</span>
              </span>
            ) : (
              <button className="steps__go" onClick={start[s.id]}>
                <span className="steps__ring" aria-hidden="true" />
                <span>{s.label}</span>
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The notebook before the first quote: what it's for and how to fill it. */
export function NotebookEmpty() {
  return (
    <section className="notebook notebook--empty" aria-labelledby="notebook-empty-h">
      <h2 id="notebook-empty-h">Notebook</h2>
      <p className="empty-hint">While reading, press Q or tap Save quote to keep a sentence here with its chapter and page, ready to cite.</p>
    </section>
  );
}

/** The reading log before any reading: what will appear here. */
export function ReadingLogEmpty() {
  return (
    <section className="log log--empty" aria-labelledby="log-empty-h">
      <h2 id="log-empty-h">Your reading</h2>
      <p className="empty-hint">
        Once you’ve read for a minute or two, this shows how long you read each day, your words read, your average speed and your streak.
      </p>
    </section>
  );
}
