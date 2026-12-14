import type { BookMeta, Progress } from '../lib/types';
import { formatDeadline, minutes, todayPlan } from '../lib/plan';

/** "Today: 35 minutes to stay on track", with a row for each book that has a finish date. */
export function TodayCard({
  books,
  progress,
  wpm,
  onRead,
  onNewDate,
}: {
  books: BookMeta[];
  progress: Record<string, Progress>;
  wpm: number;
  onRead: (id: string) => void;
  onNewDate: (id: string) => void;
}) {
  const plan = todayPlan(books, progress, wpm);
  if (!plan) return null;
  return (
    <section className="today" aria-labelledby="today-head">
      <h2 id="today-head" className="today__head">
        {plan.rows.length === 0 ? 'Today' : plan.done ? 'Done for today' : `Today: ${minutes(plan.minutesLeft)} to stay on track`}
      </h2>
      {plan.done && !plan.passed.length && <p className="today__sub muted">Every book is on track. Anything more is a head start on tomorrow.</p>}
      <ul className="today__rows">
        {plan.rows.map((r) => {
          const pct = r.minutesPerDay ? Math.min(100, (r.todayMinutes / r.minutesPerDay) * 100) : 100;
          return (
            <li key={r.id} className={`today__row ${r.done ? 'is-done' : ''}`}>
              <div className="today__book">
                <span className="today__title">{r.title}</span>
                <span className="today__when muted">{r.daysLeft === 1 ? 'Finish today' : `Finish by ${formatDeadline(r.deadline)}`}</span>
              </div>
              <div className="today__progress">
                <div className="progressbar progressbar--thin" aria-hidden="true">
                  <span style={{ width: `${pct}%` }} />
                </div>
                <span className="small">{r.done ? `Done for today: ${r.todayMinutes} min read` : `${r.todayMinutes} of ${r.minutesPerDay} min today`}</span>
              </div>
              <button className={`btn btn--sm ${r.done ? 'btn--ghost' : ''}`} onClick={() => onRead(r.id)} aria-label={`Read ${r.title}`}>
                Read
              </button>
            </li>
          );
        })}
        {plan.passed.map((r) => (
          <li key={r.id} className="today__row today__row--passed">
            <p>
              The finish date for <em>{r.title}</em>, {formatDeadline(r.deadline)}, has passed. That happens; pick a date that suits you now.
            </p>
            <button className="btn btn--sm btn--ghost" onClick={() => onNewDate(r.id)} aria-label={`Choose a new date for ${r.title}`}>
              Choose a new date
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
