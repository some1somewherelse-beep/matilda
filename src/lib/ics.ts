/* iCalendar (RFC 5545) files for reading reminders: one file the reader opens in their calendar app. */

export type Weekday = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';
/** Monday first, the UK way. */
export const WEEKDAYS: Weekday[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
export const WEEKDAY_NAMES: Record<Weekday, string> = {
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
};

export interface IcsEvent {
  uid: string;
  /** Start as floating local time (the same clock time wherever the reader is): YYYY-MM-DD and HH:MM. */
  date: string;
  time: string;
  minutes: number;
  summary: string;
  description?: string;
  url?: string;
  /** A recurrence rule without the "RRULE:" prefix, e.g. FREQ=WEEKLY;BYDAY=MO,WE. */
  rrule?: string;
  /** Remind this many minutes before the start; leave out for no reminder. */
  alarm?: number;
}

/** Escape a TEXT value: backslash, semicolon, comma and line breaks. */
export function icsText(s: string): string {
  return s
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** Fold a content line so no line is longer than 75 octets; continuation lines start with a space. Never splits a character. */
export function foldLine(line: string): string {
  if (bytes(line) <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let size = 0;
  let limit = 75;
  for (const ch of line) {
    const n = bytes(ch);
    if (size + n > limit) {
      out.push(cur);
      cur = '';
      size = 0;
      // The leading space of a continuation line counts towards its 75.
      limit = 74;
    }
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const pad = (n: number) => String(n).padStart(2, '0');
/** 20261214T093000Z */
export const utcStamp = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
/** 20261214T200000, with no time zone: floating local time. */
const localStamp = (date: string, time: string) => `${date.replace(/-/g, '')}T${time.replace(':', '').padEnd(4, '0').slice(0, 4)}00`;

/** A whole calendar file, CRLF line ends, ready to save as .ics. */
export function buildIcs(events: IcsEvent[], now = new Date()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Matilda//Reading reminders//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${utcStamp(now)}`,
      `DTSTART:${localStamp(e.date, e.time)}`,
      `DURATION:PT${Math.max(1, Math.round(e.minutes))}M`,
      `SUMMARY:${icsText(e.summary)}`,
    );
    if (e.description) lines.push(`DESCRIPTION:${icsText(e.description)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    if (e.rrule) lines.push(`RRULE:${e.rrule}`);
    lines.push('TRANSP:OPAQUE');
    if (e.alarm !== undefined) {
      const m = Math.max(0, Math.round(e.alarm));
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(e.summary)}`, `TRIGGER:${m ? `-PT${m}M` : 'PT0M'}`, 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const newUid = (what: string, now: Date) => `${what}-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}@matilda`;

/** The first of the chosen weekdays on or after `now`'s day. */
export function firstReadingDay(days: Weekday[], now = new Date()): string {
  for (let i = 0; i < 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    if (days.includes(WEEKDAYS[(d.getDay() + 6) % 7])) return ymd(d);
  }
  return ymd(now);
}

/** A weekly reading reminder on the chosen weekdays at `time` (HH:MM). */
export function weeklyReminderIcs(o: { days: Weekday[]; time: string; minutes: number; url: string; now?: Date; uid?: string }): string {
  const now = o.now ?? new Date();
  const days = WEEKDAYS.filter((d) => o.days.includes(d));
  if (!days.length) throw new Error('Choose at least one day.');
  return buildIcs(
    [
      {
        uid: o.uid ?? newUid('reading-days', now),
        date: firstReadingDay(days, now),
        time: o.time,
        minutes: o.minutes,
        summary: `Read for ${o.minutes} minutes`,
        description: `Time to read in Matilda.\n${o.url}`,
        url: o.url,
        rrule: `FREQ=WEEKLY;BYDAY=${days.join(',')}`,
        alarm: 0,
      },
    ],
    now,
  );
}

/** Daily reminders to read a book from today until its finish date (YYYY-MM-DD), both days included. */
export function planReminderIcs(o: { title: string; minutes: number; until: string; time: string; url: string; now?: Date; uid?: string }): string {
  const now = o.now ?? new Date();
  const start = ymd(now);
  const [y, m, d] = o.until.split('-').map(Number);
  const count = Math.max(
    1,
    Math.round((new Date(y, m - 1, d).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000) + 1,
  );
  const summary = `Read ${o.title}, about ${o.minutes === 1 ? '1 minute' : `${o.minutes} minutes`}`;
  return buildIcs(
    [
      {
        uid: o.uid ?? newUid('plan', now),
        date: start,
        time: o.time,
        minutes: o.minutes,
        summary,
        description: `Finish by ${new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}.\n${o.url}`,
        url: o.url,
        rrule: `FREQ=DAILY;COUNT=${count}`,
        alarm: 0,
      },
    ],
    now,
  );
}
