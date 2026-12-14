import { describe, expect, it } from 'vitest';
import { goalWeekdays, reminderDaysFor, weeklyGoal } from '../plan';
import { buildIcs, firstReadingDay, foldLine, icsFileName, icsText, planReminderDays, planReminderIcs, weeklyReminderIcs } from '../ics';
import type { Progress } from '../types';

const p = (daily: Record<string, number>): Progress => ({ index: 0, updatedAt: 0, wordsRead: 0, secondsRead: 0, daily });

describe('weekly goal', () => {
  // Wednesday 16 December 2026.
  const now = new Date(2026, 11, 16, 18);
  const goal = { days: 3, minutes: 10 };
  it('is off at zero days', () => {
    expect(weeklyGoal({}, { days: 0, minutes: 10 }, now)).toBeNull();
  });
  it('lays out Monday to Sunday and counts days that met the minutes, across books', () => {
    const g = weeklyGoal({ a: p({ '2026-12-14': 600, '2026-12-15': 300 }), b: p({ '2026-12-15': 300, '2026-12-16': 120 }) }, goal, now)!;
    expect(g.days.map((d) => d.date)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    expect(g.days.map((d) => d.met)).toEqual([true, true, false, false, false, false, false]);
    expect(g.days[2].today).toBe(true);
    expect(g.days[3].future).toBe(true);
    expect(g.met).toBe(2);
    expect(g.done).toBe(false);
  });
  it('counts weeks in a row that met the goal, and this week once it is met', () => {
    const daily: Record<string, number> = {};
    // Three weeks back fell short; the two weeks before this one met the goal.
    for (const d of ['2026-11-23', '2026-11-30', '2026-12-02', '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-13']) daily[d] = 900;
    let g = weeklyGoal({ a: p(daily) }, goal, now)!;
    expect(g.weeksInRow).toBe(2);
    expect(g.freshStart).toBe(false);
    for (const d of ['2026-12-14', '2026-12-15', '2026-12-16']) daily[d] = 600;
    g = weeklyGoal({ a: p(daily) }, goal, now)!;
    expect(g.done).toBe(true);
    expect(g.weeksInRow).toBe(3);
  });
  it('a missed week makes a fresh start, not a broken record', () => {
    const g = weeklyGoal({ a: p({ '2026-12-01': 900, '2026-12-08': 900 }) }, goal, now)!;
    expect(g.weeksInRow).toBe(0);
    expect(g.freshStart).toBe(true);
    // A brand-new reader has nothing to start afresh from.
    expect(weeklyGoal({ a: p({ '2026-12-15': 60 }) }, goal, now)!.freshStart).toBe(false);
  });
  it('only calls it a fresh start early in the week', () => {
    const rows = { a: p({ '2026-12-01': 900, '2026-12-08': 900, '2026-12-14': 900 }) };
    expect(weeklyGoal(rows, goal, new Date(2026, 11, 14, 9))!.freshStart).toBe(true);
    expect(weeklyGoal(rows, goal, new Date(2026, 11, 16, 23))!.freshStart).toBe(true);
    expect(weeklyGoal(rows, goal, new Date(2026, 11, 17, 9))!.freshStart).toBe(false);
    expect(weeklyGoal(rows, goal, new Date(2026, 11, 19, 18))!.freshStart).toBe(false);
    expect(weeklyGoal(rows, goal, new Date(2026, 11, 20, 23, 30))!.freshStart).toBe(false);
  });
  it('a Sunday belongs to the week that began the Monday before', () => {
    const sunday = new Date(2026, 11, 20, 9);
    expect(weeklyGoal({}, goal, sunday)!.days[0].date).toBe('2026-12-14');
  });
  it('spreads reminder days through the week', () => {
    expect(goalWeekdays(3)).toEqual(['MO', 'WE', 'FR']);
    expect(goalWeekdays(7)).toHaveLength(7);
  });
  it('offers the saved reminder days only for the goal they were chosen for', () => {
    expect(reminderDaysFor(3, { days: 'WE,SU', goal: '3' })).toEqual(['WE', 'SU']);
    expect(reminderDaysFor(5, { days: 'WE,SU', goal: '3' })).toEqual(['MO', 'TU', 'WE', 'TH', 'FR']);
    expect(reminderDaysFor(5, { days: null, goal: null })).toEqual(['MO', 'TU', 'WE', 'TH', 'FR']);
    // Saved before the goal was kept with them: kept when the count still fits the goal.
    expect(reminderDaysFor(2, { days: 'WE,SU' })).toEqual(['WE', 'SU']);
    expect(reminderDaysFor(5, { days: 'WE,SU' })).toEqual(['MO', 'TU', 'WE', 'TH', 'FR']);
    expect(reminderDaysFor(3, { days: 'XX', goal: '3' })).toEqual(['MO', 'WE', 'FR']);
  });
});

describe('iCalendar', () => {
  const now = new Date(Date.UTC(2026, 11, 16, 9, 5, 7));
  it('escapes text values', () => {
    expect(icsText('Read; then, rest\\\nagain')).toBe('Read\\; then\\, rest\\\\\\nagain');
  });
  it('folds long lines at 75 octets without splitting characters', () => {
    const line = 'SUMMARY:' + 'Read “Middlemarch” — '.repeat(12);
    const folded = foldLine(line);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    for (const part of parts.slice(1)) expect(part.startsWith(' ')).toBe(true);
    expect(parts.map((x, i) => (i ? x.slice(1) : x)).join('')).toBe(line);
    expect(foldLine('SHORT:line')).toBe('SHORT:line');
  });
  it('builds a calendar with CRLF line ends, a UID, a UTC stamp and a floating start', () => {
    const ics = buildIcs([{ uid: 'x@matilda', date: '2026-12-16', time: '20:30', minutes: 20, summary: 'Read, please', alarm: 0 }], now);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    const lines = ics.split('\r\n');
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('VERSION:2.0');
    expect(lines).toContain('UID:x@matilda');
    expect(lines).toContain('DTSTAMP:20261216T090507Z');
    expect(lines).toContain('DTSTART:20261216T203000');
    expect(lines).toContain('DURATION:PT20M');
    expect(lines).toContain('SUMMARY:Read\\, please');
    expect(lines).toContain('TRIGGER:PT0M');
    expect(lines.filter((l) => l.startsWith('BEGIN:')).length).toBe(lines.filter((l) => l.startsWith('END:')).length);
  });
  it('makes a weekly reminder on the chosen days, starting on the first of them', () => {
    // 16 December 2026 is a Wednesday, so a Monday and Friday reminder starts on Friday.
    expect(firstReadingDay(['MO', 'FR'], new Date(2026, 11, 16))).toBe('2026-12-18');
    expect(firstReadingDay(['WE'], new Date(2026, 11, 16))).toBe('2026-12-16');
    const ics = weeklyReminderIcs({
      days: ['FR', 'MO'],
      time: '07:15',
      minutes: 10,
      url: 'https://example.org/matilda/',
      now: new Date(2026, 11, 16),
      uid: 'u@m',
    });
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO,FR\r\n');
    expect(ics).toContain('DTSTART:20261218T071500\r\n');
    expect(ics).toContain('URL:https://example.org/matilda/\r\n');
    expect(ics).toContain('BEGIN:VALARM');
    expect(() => weeklyReminderIcs({ days: [], time: '07:15', minutes: 10, url: '' })).toThrow();
  });
  it('makes daily reminders for a book until its finish date', () => {
    const ics = planReminderIcs({
      title: 'Emma',
      minutes: 25,
      until: '2026-12-20',
      time: '19:00',
      url: 'https://example.org/',
      now: new Date(2026, 11, 16, 8),
    });
    expect(ics).toContain('SUMMARY:Read Emma\\, about 25 minutes\r\n');
    expect(ics).toContain('RRULE:FREQ=DAILY;COUNT=5\r\n');
    expect(ics).toContain('DTSTART:20261216T190000\r\n');
  });
  it('never starts in the past', () => {
    // 22:30 on the finish date, with a 21:15 reminder: nothing left.
    const late = new Date(2026, 11, 14, 22, 30);
    expect(planReminderDays('2026-12-14', '21:15', late)).toBeNull();
    expect(() => planReminderIcs({ title: 'Emma', minutes: 5, until: '2026-12-14', time: '21:15', url: '', now: late })).toThrow();
    expect(planReminderDays('2026-12-14', '23:00', late)).toEqual({ start: '2026-12-14', count: 1 });
    expect(planReminderDays('2026-12-13', '23:00', late)).toBeNull();
    // Today's time has passed: start tomorrow, one fewer reminder.
    expect(planReminderDays('2026-12-20', '21:15', late)).toEqual({ start: '2026-12-15', count: 6 });
    const ics = planReminderIcs({ title: 'Emma', minutes: 5, until: '2026-12-20', time: '21:15', url: '', now: late });
    expect(ics).toContain('DTSTART:20261215T211500\r\n');
    expect(ics).toContain('RRULE:FREQ=DAILY;COUNT=6\r\n');
    // The weekly reminder skips today once its time has passed (Monday 14 December, Mondays and Thursdays).
    expect(firstReadingDay(['MO', 'TH'], late, '21:15')).toBe('2026-12-17');
    expect(firstReadingDay(['MO', 'TH'], late, '23:15')).toBe('2026-12-14');
    expect(firstReadingDay(['MO'], late, '21:15')).toBe('2026-12-21');
    expect(weeklyReminderIcs({ days: ['MO'], time: '21:15', minutes: 10, url: '', now: late })).toContain('DTSTART:20261221T211500\r\n');
  });
  it('keeps accented letters in the file name as plain ones', () => {
    expect(icsFileName('Sense, Sensibility; and Other Stories — édition établie, présentée et annotée par Zoë Ægisdóttir')).toBe(
      'matilda-sense-sensibility-and-other-stories.ics',
    );
    expect(icsFileName('Zoë Ægisdóttir')).toBe('matilda-zoe-aegisdottir.ics');
    expect(icsFileName('Œuvres complètes')).toBe('matilda-oeuvres-completes.ics');
    expect(icsFileName('Emma')).toBe('matilda-emma.ics');
    expect(icsFileName('Война и мир')).toBe('matilda-plan.ics');
    expect(icsFileName('A'.repeat(60))).toBe(`matilda-${'a'.repeat(40)}.ics`);
  });
});
