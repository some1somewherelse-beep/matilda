import { useState } from 'react';
import type { WeeklyTrend } from '../lib/plan';
import { SPEED_SINCE, trendCaption } from '../lib/plan';

const fmt = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ''}`.trim() : `${m} min`);
const weekName = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return `Week of ${new Date(y, m - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }).replace('Sept', 'Sep')}`;
};

const COL = 22;
const BW = 16;

/** Minutes read each week as bars, and the average speed each week as its own small line chart. */
export function WeeklyTrendView({ trend }: { trend: WeeklyTrend }) {
  return (
    <>
      <WeekMinutes trend={trend} />
      <WeekSpeed trend={trend} />
    </>
  );
}

function WeekMinutes({ trend }: { trend: WeeklyTrend }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const { weeks } = trend;
  const W = weeks.length * COL;
  const H = 72;
  const max = Math.max(30, trend.best);
  const shown = hover ?? weeks.length - 1;
  return (
    <figure className="log__chart">
      <svg
        viewBox={`0 0 ${W} ${H + 2}`}
        role="img"
        aria-label={`Minutes read each week for the last ${weeks.length} weeks`}
        onMouseLeave={() => setHover(null)}
      >
        <line x1="0" x2={W} y1={H + 1} y2={H + 1} className="log__base" />
        {weeks.map((w, i) => {
          const h = w.minutes ? Math.max(4, (w.minutes / max) * (H - 4)) : 0;
          const x = i * COL + 3;
          return (
            <g
              key={w.start}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover(null)}
              tabIndex={0}
              aria-label={`${weekName(w.start)}: ${fmt(w.minutes)}`}
            >
              <rect x={i * COL} y="0" width={COL} height={H + 2} fill="transparent" />
              {h > 0 && (
                <path
                  className={`log__bar ${i === shown ? 'is-on' : ''}`}
                  d={`M${x},${H} v${-(h - 4)} a4,4 0 0 1 4,-4 h${BW - 8} a4,4 0 0 1 4,4 v${h - 4} z`}
                />
              )}
              {h === 0 && <rect className="log__none" x={x + BW / 2 - 1.5} y={H - 3} width="3" height="3" rx="1.5" />}
            </g>
          );
        })}
      </svg>
      <figcaption>
        <span>
          {weekName(weeks[shown].start)}
          {shown === weeks.length - 1 ? ' (so far)' : ''}: <strong>{fmt(weeks[shown].minutes)}</strong>
        </span>
        <button className="link" onClick={() => setTable((t) => !t)} aria-expanded={table}>
          {table ? 'Hide table' : 'Show as table'}
        </button>
      </figcaption>
      {table && (
        <table className="log__table">
          <caption className="sr-only">Minutes read each week</caption>
          <tbody>
            {[...weeks].reverse().map((w) => (
              <tr key={w.start}>
                <th scope="row">{weekName(w.start)}</th>
                <td>{fmt(w.minutes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </figure>
  );
}

function WeekSpeed({ trend }: { trend: WeeklyTrend }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const { weeks } = trend;
  const sped = weeks.map((w, i) => ({ ...w, i })).filter((w) => w.wpm > 0);
  if (trend.speedWeeks < 2) {
    return (
      <p className="log__note muted">
        Speed is recorded from 14 December.
        {sped.length === 1 && ` So far: ${sped[0].wpm} words a minute in the ${weekName(sped[0].start).toLowerCase()}.`} Read for ten minutes or more in two
        different weeks to see how it changes.
      </p>
    );
  }
  const W = weeks.length * COL;
  const H = 56;
  const top = 12;
  const lo = Math.min(...sped.map((w) => w.wpm));
  const hi = Math.max(...sped.map((w) => w.wpm));
  // Leave room so a small change isn't stretched to fill the chart.
  const span = Math.max(hi - lo, 60);
  const mid = (hi + lo) / 2;
  const y = (v: number) => top + (H - top) * (1 - (v - (mid - span / 2)) / span);
  const cx = (i: number) => i * COL + COL / 2;
  // Join only weeks next to each other: a gap means a week without enough reading.
  const path = sped.map((w, k) => `${k > 0 && sped[k - 1].i === w.i - 1 ? 'L' : 'M'}${cx(w.i)},${y(w.wpm).toFixed(1)}`).join(' ');
  const on = hover ?? sped[sped.length - 1].i;
  const onWeek = weeks[on];
  const first = sped[0];
  const last = sped[sped.length - 1];
  const caption = trendCaption(trend.change);
  return (
    <figure className="log__chart log__speed">
      <h3 className="log__sub">Average speed each week</h3>
      <svg viewBox={`0 0 ${W} ${H + 4}`} role="img" aria-label={`Average speed each week, in words a minute. ${caption}`} onMouseLeave={() => setHover(null)}>
        <path d={path} className="log__line" />
        {sped.map((w) => (
          <g
            key={w.start}
            onMouseEnter={() => setHover(w.i)}
            onFocus={() => setHover(w.i)}
            onBlur={() => setHover(null)}
            tabIndex={0}
            aria-label={`${weekName(w.start)}: ${w.wpm} words a minute`}
          >
            <rect x={w.i * COL} y="0" width={COL} height={H + 4} fill="transparent" />
            <circle cx={cx(w.i)} cy={y(w.wpm)} r={w.i === on ? 5 : 4} className={`log__dot ${w.i === on ? 'is-on' : ''}`} />
          </g>
        ))}
        {[first, last].map((w) => (
          <text
            key={w.start}
            x={cx(w.i)}
            y={y(w.wpm) - 8}
            textAnchor={w === first && w.i === 0 ? 'start' : w === last && w.i === weeks.length - 1 ? 'end' : 'middle'}
            className="log__val"
          >
            {w.wpm}
          </text>
        ))}
      </svg>
      <figcaption>
        <span>
          {weekName(onWeek.start)}: <strong>{onWeek.wpm ? `${onWeek.wpm} wpm` : 'too little reading'}</strong>
        </span>
        <button className="link" onClick={() => setTable((t) => !t)} aria-expanded={table}>
          {table ? 'Hide table' : 'Show as table'}
        </button>
      </figcaption>
      {caption && <p className="log__trend">{caption}</p>}
      {table && (
        <table className="log__table">
          <caption className="sr-only">Average speed each week</caption>
          <tbody>
            {[...weeks].reverse().map((w) => (
              <tr key={w.start}>
                <th scope="row">{weekName(w.start)}</th>
                <td>{w.wpm ? `${w.wpm} words a minute` : <span className="muted">{w.start < SPEED_SINCE ? 'not recorded' : 'under 10 minutes'}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </figure>
  );
}
