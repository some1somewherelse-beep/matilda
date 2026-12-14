import { useEffect, useId, useRef, useState } from 'react';
import { download } from '../lib/export';
import { WEEKDAYS, WEEKDAY_NAMES, icsFileName, planReminderDays, planReminderIcs, weeklyReminderIcs, type Weekday } from '../lib/ics';
import { reminderDaysFor } from '../lib/plan';
import { today } from '../lib/storage';

const TIME_KEY = 'matilda:remind-time';
const DAYS_KEY = 'matilda:remind-days';
/** The goal the saved days were chosen for, so a changed goal suggests its own days again. */
const GOAL_KEY = 'matilda:remind-goal';
const savedDays = (goalDays: number) => reminderDaysFor(goalDays, { days: localStorage.getItem(DAYS_KEY), goal: localStorage.getItem(GOAL_KEY) });
const appUrl = () => new URL(import.meta.env.BASE_URL, location.origin).href;
const savedTime = () => localStorage.getItem(TIME_KEY) || '19:00';
/** Focus moves into the form when it opens, and back to its button when it closes. */
function useDisclosure() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLElement | null>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    (open ? first.current : button.current)?.focus();
  }, [open]);
  const set = (v: boolean) => {
    moved.current = true;
    setOpen(v);
  };
  return { open, setOpen: set, button, first };
}

const saveIcs = (text: string, name: string) => download(new Blob([text], { type: 'text/calendar;charset=utf-8' }), name);

function AndroidNote() {
  return (
    <p className="remind__note muted">
      Open the file to add it to your calendar. On Android, Google Calendar imports it at calendar.google.com › Settings › Import.
    </p>
  );
}

function TimeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="remind__time">
      At
      <input className="field field--inline" type="time" required value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** "Remind me on reading days": a weekly calendar event on the chosen weekdays. */
export function ReadingDaysReminder({ goalDays, minutes }: { goalDays: number; minutes: number }) {
  const { open, setOpen, button, first } = useDisclosure();
  const [time, setTime] = useState(savedTime);
  const [days, setDays] = useState<Weekday[]>(() => savedDays(goalDays));
  const [done, setDone] = useState(false);
  // The goal can change in Settings while this stays on screen: offer the new goal's days.
  const [forGoal, setForGoal] = useState(goalDays);
  if (forGoal !== goalDays) {
    setForGoal(goalDays);
    setDays(savedDays(goalDays));
    setDone(false);
  }
  const id = useId();
  if (!open) {
    return (
      <p className="remind">
        <button ref={button} className="link" onClick={() => setOpen(true)} aria-expanded={false}>
          Remind me on reading days
        </button>
      </p>
    );
  }
  const toggle = (d: Weekday) => {
    setDone(false);
    setDays((was) => (was.includes(d) ? was.filter((x) => x !== d) : WEEKDAYS.filter((x) => x === d || was.includes(x))));
  };
  return (
    <form
      className="remind remind--open"
      aria-labelledby={`${id}-h`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!days.length || !time) return;
        localStorage.setItem(TIME_KEY, time);
        localStorage.setItem(DAYS_KEY, days.join(','));
        localStorage.setItem(GOAL_KEY, String(goalDays));
        saveIcs(weeklyReminderIcs({ days, time, minutes, url: appUrl() }), 'matilda-reading.ics');
        setDone(true);
      }}
    >
      <h3 className="remind__head" id={`${id}-h`} tabIndex={-1} ref={(el) => void (first.current = el)}>
        Remind me on reading days
      </h3>
      <div className="remind__days" role="group" aria-label="Reading days">
        {WEEKDAYS.map((d) => (
          <button key={d} type="button" aria-pressed={days.includes(d)} className={days.includes(d) ? 'is-on' : ''} onClick={() => toggle(d)}>
            <span aria-hidden="true">{WEEKDAY_NAMES[d].slice(0, 3)}</span>
            <span className="sr-only">{WEEKDAY_NAMES[d]}</span>
          </button>
        ))}
      </div>
      <div className="remind__row">
        <TimeField
          value={time}
          onChange={(v) => {
            setDone(false);
            setTime(v);
          }}
        />
        <button className="btn btn--primary" type="submit" disabled={!days.length || !time}>
          Download calendar file
        </button>
        <button className="btn btn--ghost" type="button" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      {!days.length && <p className="remind__note">Choose at least one day.</p>}
      <p role="status" className="remind__done">
        {done ? `Saved matilda-reading.ics: a reminder every ${listDays(days)} at ${time}.` : ''}
      </p>
      <AndroidNote />
    </form>
  );
}

const startDay = (d: string) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
};

const listDays = (days: Weekday[]) => {
  if (days.length === 7) return 'day';
  const names = days.map((d) => WEEKDAY_NAMES[d]);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
};

/** "Add to my calendar" on a book's reading plan: a daily reminder until the finish date. */
export function PlanCalendar({ title, minutes, until }: { title: string; minutes: number; until: string }) {
  const { open, setOpen, button, first } = useDisclosure();
  const [time, setTime] = useState(savedTime);
  const [done, setDone] = useState(false);
  if (!open) {
    return (
      <button ref={button} className="link" onClick={() => setOpen(true)} aria-expanded={false}>
        Add to my calendar
      </button>
    );
  }
  const name = icsFileName(title);
  // Today's reminder is left out once its time has passed; with nothing left before the finish date, there's no file to make.
  const left = time ? planReminderDays(until, time) : null;
  return (
    <form
      className="remind remind--open remind--plan"
      aria-label="Add to my calendar"
      onSubmit={(e) => {
        e.preventDefault();
        if (!time || !planReminderDays(until, time)) return;
        localStorage.setItem(TIME_KEY, time);
        saveIcs(planReminderIcs({ title, minutes, until, time, url: appUrl() }), name);
        setDone(true);
      }}
    >
      <p className="remind__lead" tabIndex={-1} ref={(el) => void (first.current = el)}>
        A reminder each day until the finish date: “Read {title}, about {minutes === 1 ? '1 minute' : `${minutes} minutes`}”.
      </p>
      <div className="remind__row">
        <TimeField
          value={time}
          onChange={(v) => {
            setDone(false);
            setTime(v);
          }}
        />
        <button className="btn btn--primary" type="submit" disabled={!left}>
          Download calendar file
        </button>
        <button className="btn btn--ghost" type="button" onClick={() => setOpen(false)}>
          Close
        </button>
      </div>
      {time && !left && (
        <p className="remind__note">
          {until < today() ? 'Your finish date has passed' : 'Today is your finish date and that time has passed'}, so there’s nothing left to remind you about.
        </p>
      )}
      <p role="status" className="remind__done">
        {done ? `Saved ${name}${left ? `: ${left.count === 1 ? 'one reminder' : `${left.count} reminders`}, starting ${startDay(left.start)}` : ''}.` : ''}
      </p>
      <AndroidNote />
    </form>
  );
}
