import type { BookMeta, Progress } from './types';

export type StepId = 'read' | 'quote' | 'plan' | 'speed' | 'ai';

export interface FirstStep {
  id: StepId;
  label: string;
  done: boolean;
}

/** Set where a speed-test result is applied, so "Find your speed" ticks itself off. */
export const SPEED_FOUND_KEY = 'matilda:speed-found';
/** Set by Hide on the First steps card. */
export const FIRST_STEPS_HIDDEN_KEY = 'matilda:first-steps-hidden';

/** Open Settings at the speed section with the "Find my speed" test running. */
export function openSpeedTest() {
  window.dispatchEvent(new CustomEvent('matilda:open-settings', { detail: 'settings-speed' }));
}

/** Record that the reader used a speed-test result. */
export function markSpeedFound() {
  try {
    localStorage.setItem(SPEED_FOUND_KEY, '1');
  } catch {
    // Private mode or full storage: the step just stays unticked.
  }
}

export const flag = (key: string): boolean => {
  try {
    return !!localStorage.getItem(key);
  } catch {
    return false;
  }
};

/** Five minutes of reading in all, across every book. */
export const READ_STEP_SECONDS = 5 * 60;

/**
 * The First steps card: five things that tick themselves off from real data.
 * `show` is false on the empty welcome page, once every step is done, and for established
 * readers (more than three books or an hour of reading), who don't need it.
 */
export function firstSteps(input: {
  books: Pick<BookMeta, 'deadline'>[];
  progress: Record<string, Pick<Progress, 'secondsRead'> | undefined>;
  quotes: number;
  speedFound: boolean;
  hasAi: boolean;
}): { steps: FirstStep[]; show: boolean } {
  const seconds = Object.values(input.progress).reduce((n, p) => n + (p?.secondsRead ?? 0), 0);
  const steps: FirstStep[] = [
    { id: 'read', label: 'Read for five minutes', done: seconds >= READ_STEP_SECONDS },
    { id: 'quote', label: 'Save a quote (press Q while reading)', done: input.quotes > 0 },
    { id: 'plan', label: 'Set a finish date for a book', done: input.books.some((b) => !!b.deadline) },
    { id: 'speed', label: 'Find your speed', done: input.speedFound },
    { id: 'ai', label: 'Add a free AI key for summaries', done: input.hasAi },
  ];
  const established = input.books.length > 3 || seconds >= 3600;
  return { steps, show: input.books.length > 0 && !established && steps.some((s) => !s.done) };
}

/** The book a step should open: the one read most recently that isn't finished, else the newest. */
export function latestBook<T extends Pick<BookMeta, 'id' | 'addedAt' | 'lastOpened'>>(books: T[], finished: (b: T) => boolean): T | undefined {
  const recent = [...books].sort((a, b) => (b.lastOpened ?? b.addedAt) - (a.lastOpened ?? a.addedAt));
  return recent.find((b) => !finished(b)) ?? recent[0];
}
