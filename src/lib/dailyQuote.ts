import type { Quote } from './types';

/** What the "From your notebook" card remembers between visits. */
export interface DailyState {
  /** The day this state is for (YYYY-MM-DD). */
  date: string;
  id: string;
  /** The day the card was hidden, if it was. */
  hidden?: string;
  /** Quotes shown lately, newest last. */
  shown: { id: string; date: string }[];
}

const KEY = 'matilda:daily-quote';
const DAY = 86_400_000;
const parse = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).getTime();
};

/** A small stable hash, so the same day always picks the same quote. */
function seed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * The quote for a day: seeded by the date, preferring quotes with a note or tags,
 * and avoiding any shown in the week before (unless there's nothing else).
 */
export function pickQuote(
  quotes: Pick<Quote, 'id' | 'note' | 'tags'>[],
  date: string,
  shown: DailyState['shown'] = [],
  skip: string[] = [],
): string | undefined {
  if (!quotes.length) return undefined;
  const weekAgo = parse(date) - 7 * DAY;
  const recent = new Set(shown.filter((s) => parse(s.date) > weekAgo && s.date !== date).map((s) => s.id));
  const pool = quotes.filter((q) => !skip.includes(q.id));
  const fresh = pool.filter((q) => !recent.has(q.id));
  const rich = fresh.filter((q) => q.note || q.tags?.length);
  const from = rich.length ? rich : fresh.length ? fresh : pool.length ? pool : quotes;
  // Sort by id first so the pick doesn't depend on the order quotes are stored in.
  const sorted = [...from].sort((a, b) => a.id.localeCompare(b.id));
  return sorted[seed(date + skip.join(',')) % sorted.length].id;
}

export function loadDaily(): DailyState | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as DailyState | null;
  } catch {
    return null;
  }
}
export const saveDaily = (s: DailyState) => localStorage.setItem(KEY, JSON.stringify({ ...s, shown: s.shown.slice(-40) }));

/** Today's state: keeps today's pick if it still exists, otherwise picks afresh. */
export function dailyFor(quotes: Pick<Quote, 'id' | 'note' | 'tags'>[], date: string, saved: DailyState | null): DailyState | null {
  const shown = saved?.shown ?? [];
  if (saved?.date === date && quotes.some((q) => q.id === saved.id)) return saved;
  const id = pickQuote(quotes, date, shown);
  if (!id) return null;
  return { date, id, hidden: saved?.date === date ? saved.hidden : undefined, shown: [...shown, { id, date }] };
}

/** Another quote for today, different from the one showing. */
export function another(quotes: Pick<Quote, 'id' | 'note' | 'tags'>[], state: DailyState): DailyState {
  const today = state.shown.filter((s) => s.date === state.date).map((s) => s.id);
  // Once every quote has had a turn today, start again but never repeat the current one.
  const skip = today.length >= quotes.length ? [state.id] : today;
  const id = pickQuote(quotes, state.date, state.shown, skip) ?? state.id;
  return { ...state, id, shown: [...state.shown, { id, date: state.date }] };
}
