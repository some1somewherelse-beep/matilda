import type { WeeklyGoal } from '../lib/plan';
import { ReadingDaysReminder } from './CalendarReminder';

const fmt = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${m} min`);
const dayLong = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
};
const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

/** This week against the weekly goal: seven circles that fill on days with enough reading. */
export function GoalWeek({ goal, goalDays }: { goal: WeeklyGoal; goalDays: number }) {
  const { days, met, target, done, weeksInRow, freshStart } = goal;
  const mood = done ? 'Week done. Anything more is a bonus.' : freshStart ? 'New week, fresh start.' : '';
  return (
    <div className={`goal ${done ? 'is-done' : ''}`}>
      <h3 className="goal__head">This week</h3>
      <ol className="goal__week" aria-label={`This week, Monday to Sunday. Days with at least ${goal.minutes} minutes count.`}>
        {days.map((d, i) => {
          const state = d.met ? 'met' : d.minutes > 0 ? 'some' : 'none';
          return (
            <li key={d.date} className={`goal__day goal__day--${state} ${d.today ? 'is-today' : ''} ${d.future ? 'is-future' : ''}`}>
              <span className="goal__dot" aria-hidden="true" />
              <span className="goal__letter" aria-hidden="true">
                {LETTERS[i]}
              </span>
              <span className="sr-only">
                {dayLong(d.date)}
                {d.today ? ' (today)' : ''}:{' '}
                {d.future ? 'still to come' : d.met ? `${fmt(d.minutes)}, counts` : d.minutes ? `${fmt(d.minutes)}, not yet enough` : 'no reading'}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="goal__count">
        <strong>
          {Math.min(met, target)} of {target} {target === 1 ? 'day' : 'days'}
        </strong>
        {met > target && <span>, and {met - target === 1 ? 'one more' : `${met - target} more`}</span>}
        {weeksInRow >= 2 && <span className="goal__run"> · {weeksInRow} weeks in a row</span>}
      </p>
      {mood && <p className="goal__mood">{mood}</p>}
      <ReadingDaysReminder goalDays={goalDays} minutes={goal.minutes} />
    </div>
  );
}
