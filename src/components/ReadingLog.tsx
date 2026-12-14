import { Suspense, lazy, useState } from 'react';
import type { BookMeta, Progress, Quote, Settings } from '../lib/types';
import { readingLog, weeklyGoal, weeklyTrend } from '../lib/plan';
import { WeeklyTrendView } from './WeeklyTrend';
import { GoalWeek } from './GoalWeek';
import { reviewYear } from '../lib/year';
import { themeById } from '../lib/themes';

const YearInReading = lazy(() => import('./YearInReading').then((m) => ({ default: m.YearInReading })));

const fmt = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${m} min`);
const dayName = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
};

/** Minutes read per day over the last two weeks, with today, this week and the streak. */
export function ReadingLog({
  progress,
  settings,
  books,
  quotes,
  empty,
}: {
  progress: Record<string, Progress | undefined>;
  /** For the weekly goal and the colours of the year's books. */
  settings?: Pick<Settings, 'goalDays' | 'goalMinutes' | 'theme'>;
  books?: BookMeta[];
  quotes?: Quote[];
  /** Shown instead of nothing before any reading. */
  empty?: React.ReactNode;
}) {
  const log = readingLog(progress);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const [view, setView] = useState<'days' | 'weeks'>('days');
  const [yearOpen, setYearOpen] = useState(false);
  const trend = weeklyTrend(progress);
  const goal = settings ? weeklyGoal(progress, { days: settings.goalDays, minutes: settings.goalMinutes }) : null;
  const review = reviewYear();
  const readThisYear = Object.values(progress).some((p) => Object.keys(p?.daily ?? {}).some((d) => d.startsWith(`${review.year}-`)));
  if (!log.days.some((d) => d.minutes > 0) && !trend.weeks.some((w) => w.minutes > 0) && !goal && !readThisYear) return empty || null;

  const W = 14 * 22;
  const H = 72;
  const max = Math.max(10, log.best);
  const bw = 16;
  const shown = hover ?? log.days.length - 1;

  return (
    <section className="log" aria-label="Your reading">
      <h2>Your reading</h2>
      {goal && settings && <GoalWeek goal={goal} goalDays={settings.goalDays} />}
      <dl className="facts">
        <div>
          <dt>Today</dt>
          <dd>{fmt(log.today)}</dd>
        </div>
        <div>
          <dt>Last 7 days</dt>
          <dd>{fmt(log.week)}</dd>
        </div>
        {!goal && (
          <div>
            <dt>Streak</dt>
            <dd>{log.streak === 1 ? '1 day' : `${log.streak} days`}</dd>
          </div>
        )}
        {log.words > 0 && (
          <div>
            <dt>Words read</dt>
            <dd>{log.words.toLocaleString()}</dd>
          </div>
        )}
        {log.avgWpm > 0 && (
          <div>
            <dt>Average speed</dt>
            <dd>{log.avgWpm} wpm</dd>
          </div>
        )}
      </dl>
      <div className="seg log__span" role="group" aria-label="Show">
        <button type="button" className={view === 'days' ? 'is-on' : ''} aria-pressed={view === 'days'} onClick={() => setView('days')}>
          Last 14 days
        </button>
        <button type="button" className={view === 'weeks' ? 'is-on' : ''} aria-pressed={view === 'weeks'} onClick={() => setView('weeks')}>
          Last 12 weeks
        </button>
      </div>
      {view === 'weeks' && <WeeklyTrendView trend={trend} />}
      {view === 'days' && (
        <figure className="log__chart">
          <svg viewBox={`0 0 ${W} ${H + 2}`} role="img" aria-label="Minutes read each day for the last 14 days" onMouseLeave={() => setHover(null)}>
            <line x1="0" x2={W} y1={H + 1} y2={H + 1} className="log__base" />
            {log.days.map((d, i) => {
              const h = d.minutes ? Math.max(4, (d.minutes / max) * (H - 4)) : 0;
              const x = i * 22 + 3;
              return (
                <g
                  key={d.date}
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  tabIndex={0}
                  aria-label={`${dayName(d.date)}: ${fmt(d.minutes)}`}
                >
                  <rect x={i * 22} y="0" width="22" height={H + 2} fill="transparent" />
                  {h > 0 && (
                    <path
                      className={`log__bar ${i === shown ? 'is-on' : ''}`}
                      d={`M${x},${H} v${-(h - 4)} a4,4 0 0 1 4,-4 h${bw - 8} a4,4 0 0 1 4,4 v${h - 4} z`}
                    />
                  )}
                  {h === 0 && <rect className="log__none" x={x + bw / 2 - 1.5} y={H - 3} width="3" height="3" rx="1.5" />}
                </g>
              );
            })}
          </svg>
          <figcaption>
            <span>
              {dayName(log.days[shown].date)}: <strong>{fmt(log.days[shown].minutes)}</strong>
            </span>
            <button className="link" onClick={() => setTable((t) => !t)} aria-expanded={table}>
              {table ? 'Hide table' : 'Show as table'}
            </button>
          </figcaption>
          {table && (
            <table className="log__table">
              <tbody>
                {[...log.days].reverse().map((d) => (
                  <tr key={d.date}>
                    <th scope="row">{dayName(d.date)}</th>
                    <td>{fmt(d.minutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </figure>
      )}
      {books && readThisYear && (
        <p className="log__year">
          <button className="btn" onClick={() => setYearOpen(true)}>
            {review.title}
          </button>
        </p>
      )}
      {yearOpen && books && (
        <Suspense fallback={null}>
          <YearInReading
            books={books}
            progress={progress}
            quotes={quotes ?? []}
            spines={themeById(settings?.theme ?? '').spines}
            onClose={() => setYearOpen(false)}
          />
        </Suspense>
      )}
    </section>
  );
}
