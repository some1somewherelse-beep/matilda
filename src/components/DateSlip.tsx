import { useState } from 'react';
import type { Progress } from '../lib/types';
import { hoursMinutes, longDay, readDays, stampDay } from '../lib/plan';
import { today } from '../lib/storage';

const SHOWN = 30;

/** A library book's date slip: an inked stamp for each day the book was read. */
export function DateSlip({ progress }: { progress?: Progress }) {
  const { days, seconds, wpm } = readDays(progress);
  // Open on wide screens; on phones it starts folded to keep the spread short.
  const [open, setOpen] = useState(() => typeof matchMedia === 'undefined' || matchMedia('(min-width: 700px)').matches);
  if (!days.length && !progress?.finishedAt) return null;
  const recent = days.slice(-SHOWN);
  const earlier = days.length - recent.length;
  const finishedDay = progress?.finishedAt ? today(new Date(progress.finishedAt)) : '';
  const summary = [
    days.length
      ? `Read on ${days.length === 1 ? '1 day' : `${days.length} days`}${days.length > 1 ? ` since ${longDay(days[0])}` : `, ${longDay(days[0])}`}`
      : '',
    seconds >= 60 ? hoursMinutes(seconds) : '',
    wpm ? `about ${wpm} words a minute` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <section className="slip" aria-labelledby="slip-head">
      <h3 id="slip-head" className="slip__head">
        <button className="slip__toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          Date read
        </button>
      </h3>
      {open && (
        <div className="slip__card">
          <ol className="slip__stamps" aria-label="Days read">
            {earlier > 0 && <li className="slip__earlier">and {earlier === 1 ? '1 earlier day' : `${earlier} earlier days`}</li>}
            {recent.map((d, i) => (
              <li key={d} className="slip__stamp" style={{ ['--tilt' as string]: `${((i * 37) % 7) - 3}deg` }}>
                <time dateTime={d} aria-label={longDay(d)}>
                  {stampDay(d)}
                </time>
              </li>
            ))}
            {finishedDay && (
              <li className="slip__stamp slip__stamp--done">
                <time dateTime={finishedDay} aria-label={`Finished ${longDay(finishedDay)}`}>
                  FINISHED
                </time>
              </li>
            )}
          </ol>
          {summary && <p className="slip__sum">{summary}</p>}
        </div>
      )}
    </section>
  );
}
