import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BookMeta, Progress, Quote } from '../lib/types';
import { reviewYear, yearInReading } from '../lib/year';
import { useDialog } from '../hooks/useDialog';
import { useBackLayer } from '../hooks/useBackLayer';
import { Icon } from './Icon';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`);
const dayMonth = (d: string | number) => {
  const date = typeof d === 'number' ? new Date(d) : new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
};

interface Props {
  books: BookMeta[];
  progress: Record<string, Progress | undefined>;
  quotes: Quote[];
  /** The theme's spine colours. */
  spines: string[];
  onClose: () => void;
}

/** "Your 2026 in reading": a full-screen look back at the reader's own year. */
export function YearInReading({ books, progress, quotes, spines, onClose }: Props) {
  const { year, title } = reviewYear();
  const y = useMemo(() => yearInReading(books, progress, quotes, year), [books, progress, quotes, year]);
  const page = useRef<HTMLDivElement>(null);
  useDialog(page, true, '.year__close');
  useBackLayer('year', onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const hours = y.seconds / 3600;
  const minutes = Math.round(y.seconds / 60);
  // On the body, so it sits above everything and nothing in the library styles it.
  return createPortal(
    <div className="year" ref={page} role="dialog" aria-modal="true" aria-labelledby="year-title">
      <div className="year__bar">
        <button className="btn btn--ghost year__close" onClick={onClose}>
          <Icon name="back" /> Back to your library
        </button>
      </div>
      <article className="year__page">
        <header className="year__head">
          <p className="year__kicker">Matilda</p>
          <h1 id="year-title">{title}</h1>
          {y.thin && <p className="year__thin">{y.thin}</p>}
        </header>

        <div className="year__grid">
          {y.finished.length > 0 ? (
            <section className="year__stat year__stat--books">
              <p className="year__num">{y.finished.length}</p>
              <h2>{y.finished.length === 1 ? 'book finished' : 'books finished'}</h2>
              <ul className="year__spines" aria-label="Books finished">
                {y.finished.map((b) => (
                  <li key={b.id} style={{ background: spines[b.hue % spines.length] }} title={`${b.title}, finished ${dayMonth(b.finishedAt)}`}>
                    <span className="sr-only">
                      {b.title}
                      {b.author ? `, ${b.author}` : ''}, finished {dayMonth(b.finishedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            y.booksRead > 0 && (
              <section className="year__stat">
                <p className="year__num">{y.booksRead}</p>
                <h2>{y.booksRead === 1 ? 'book on the go' : 'books on the go'}</h2>
              </section>
            )
          )}
          {y.words > 0 && (
            <section className="year__stat">
              <p className={`year__num ${y.words >= 100_000 ? 'year__num--long' : ''}`}>{y.words.toLocaleString('en-GB')}</p>
              <h2>words read</h2>
              {y.length && <p className="year__aside">{y.length}</p>}
            </section>
          )}
          {y.seconds >= 60 && (
            <section className="year__stat">
              <p className="year__num">
                {hours >= 1 ? (hours < 10 ? hours.toFixed(1).replace(/\.0$/, '') : Math.round(hours).toLocaleString('en-GB')) : minutes}
              </p>
              <h2>{hours >= 1 ? (hours.toFixed(1) === '1.0' ? 'hour' : 'hours') : minutes === 1 ? 'minute' : 'minutes'} of reading</h2>
              <p className="year__aside">
                Across {y.readingDays} {y.readingDays === 1 ? 'day' : 'days'}.
              </p>
            </section>
          )}
          {y.wpm > 0 && (
            <section className="year__stat">
              <p className="year__num">{y.wpm}</p>
              <h2>words a minute, on average</h2>
            </section>
          )}
          {y.longestRun && y.longestRun.days >= 2 && (
            <section className="year__stat">
              <p className="year__num">{y.longestRun.days}</p>
              <h2>days in a row, your longest run</h2>
              <p className="year__aside">
                {y.longestRun.from.slice(0, 7) === y.longestRun.to.slice(0, 7)
                  ? `${Number(y.longestRun.from.slice(8))} to ${dayMonth(y.longestRun.to)}`
                  : `${dayMonth(y.longestRun.from)} to ${dayMonth(y.longestRun.to)}`}
                .
              </p>
            </section>
          )}
          {y.mostQuoted && (
            <section className="year__stat">
              <p className="year__num year__num--title">{y.mostQuoted.title}</p>
              <h2>your most quoted book</h2>
              <p className="year__aside">{y.mostQuoted.count} quotes saved.</p>
            </section>
          )}
        </div>

        {y.seconds >= 60 && <MonthStrip months={y.months} year={year} />}
        {y.lines.length > 0 && <LineYouKept lines={y.lines} />}

        {y.milestones.length > 0 && (
          <section className="year__milestones">
            <h2>Milestones</h2>
            <ul>
              {y.milestones.map((m) => (
                <li key={m.what}>
                  <span>{m.what}</span> <span className="muted">{dayMonth(m.date)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="year__end">
          <button className="btn" onClick={onClose}>
            Back to your library
          </button>
        </p>
      </article>
    </div>,
    document.body,
  );
}

/** Minutes read each month: a simple bar chart, with a table for anyone who'd rather read the numbers. */
function MonthStrip({ months, year }: { months: number[]; year: number }) {
  const [table, setTable] = useState(false);
  const max = Math.max(30, ...months);
  const COL = 24;
  const H = 80;
  const best = months.indexOf(Math.max(...months));
  return (
    <figure className="year__months log__chart">
      <h2>Each month</h2>
      <svg
        viewBox={`0 0 ${COL * 12} ${H + 18}`}
        role="img"
        aria-label={`Minutes read each month of ${year}. Most in ${MONTHS[best]}: ${fmtMin(months[best])}.`}
      >
        <line x1="0" x2={COL * 12} y1={H + 1} y2={H + 1} className="log__base" />
        {months.map((m, i) => {
          const h = m ? Math.max(3, (m / max) * (H - 4)) : 0;
          return (
            <g key={i}>
              {h > 0 && <rect className={`log__bar ${i === best ? 'is-on' : ''}`} x={i * COL + 4} y={H - h} width={COL - 8} height={h} rx="3" />}
              <text x={i * COL + COL / 2} y={H + 14} textAnchor="middle" className="year__mlabel">
                {MONTHS[i][0]}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption>
        <span>
          Most in {MONTHS[best]}: <strong>{fmtMin(months[best])}</strong>
        </span>
        <button className="link" onClick={() => setTable((t) => !t)} aria-expanded={table}>
          {table ? 'Hide table' : 'Show as table'}
        </button>
      </figcaption>
      {table && (
        <table className="log__table">
          <caption className="sr-only">Minutes read each month of {year}</caption>
          <tbody>
            {months.map((m, i) => (
              <tr key={i}>
                <th scope="row">{MONTHS[i]}</th>
                <td>{m ? fmtMin(m) : <span className="muted">none</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </figure>
  );
}

/** "A line you kept": one of the year's saved quotes, and another on request. */
function LineYouKept({ lines }: { lines: Quote[] }) {
  const [i, setI] = useState(() => Math.floor(Math.random() * lines.length));
  const q = lines[i % lines.length];
  return (
    <section className="year__line" aria-labelledby="year-line">
      <h2 id="year-line">A line you kept</h2>
      <blockquote aria-live="polite">
        <p>{q.text.length > 420 ? `${q.text.slice(0, 400).replace(/\s+\S*$/, '')} …` : q.text}</p>
        <footer>
          <cite>{q.bookTitle}</cite>
          {q.author ? `, ${q.author}` : ''} · saved {dayMonth(q.createdAt)}
        </footer>
      </blockquote>
      {lines.length > 1 && (
        <button className="btn" onClick={() => setI((n) => (n + 1) % lines.length)}>
          Another
        </button>
      )}
    </section>
  );
}
