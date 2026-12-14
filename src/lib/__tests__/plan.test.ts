import { describe, expect, it } from 'vitest';
import { readingPlan } from '../plan';

describe('reading plan', () => {
  const now = new Date(2026, 11, 10, 9);
  it('spreads what is left over the days to the deadline, today included', () => {
    // 47,200 words at 400 wpm with pauses is about 139 minutes; over 7 days about 20 a day.
    const p = readingPlan({ deadline: '2026-12-16', wordCount: 47_200 }, { index: 0, updatedAt: 0, wordsRead: 0, secondsRead: 0 }, 400, now)!;
    expect(p.daysLeft).toBe(7);
    expect(p.minutesPerDay).toBe(20);
  });
  it('keeps today’s target steady as you read', () => {
    const before = readingPlan({ deadline: '2026-12-16', wordCount: 47_200 }, { index: 0, updatedAt: 0, wordsRead: 0, secondsRead: 0 }, 400, now)!;
    const after = readingPlan(
      { deadline: '2026-12-16', wordCount: 47_200 },
      { index: 4000, updatedAt: 0, wordsRead: 4000, secondsRead: 708, daily: { '2026-12-10': 708 } },
      400,
      now,
    )!;
    expect(after.minutesPerDay).toBe(before.minutesPerDay);
    expect(after.todayMinutes).toBe(11);
  });
  it('treats a past deadline as one day left', () => {
    const p = readingPlan({ deadline: '2026-12-01', wordCount: 4000 }, undefined, 400, now)!;
    expect(p.overdue).toBe(true);
    expect(p.daysLeft).toBe(1);
  });
});

import { readingLog } from '../plan';
describe('reading log', () => {
  const now = new Date(2026, 11, 13, 18);
  const p = (daily: Record<string, number>) => ({ index: 0, updatedAt: 0, wordsRead: 0, secondsRead: 0, daily });
  it('adds up books and counts the streak', () => {
    const log = readingLog({ a: p({ '2026-12-13': 600, '2026-12-12': 120 }), b: p({ '2026-12-12': 120, '2026-12-11': 90, '2026-12-09': 900 }) }, 14, now);
    expect(log.today).toBe(10);
    expect(log.days.at(-2)).toEqual({ date: '2026-12-12', minutes: 4 });
    expect(log.streak).toBe(3);
    expect(log.week).toBe(10 + 4 + 1 + 15);
  });
  it('keeps yesterday’s streak alive before you read today', () => {
    expect(readingLog({ a: p({ '2026-12-12': 120, '2026-12-11': 120 }) }, 14, now).streak).toBe(2);
  });
});

import { lengthLine, readDays, readingState, stampDay, todayPlan, minutes, hoursMinutes } from '../plan';
describe('reading state', () => {
  it('tells unread, reading and finished apart', () => {
    expect(readingState(undefined, 1000)).toBe('unread');
    expect(readingState({ index: 0 }, 1000)).toBe('unread');
    expect(readingState({ index: 400 }, 1000)).toBe('reading');
    expect(readingState({ index: 940, finishedAt: 1 }, 1000)).toBe('finished');
    expect(readingState({ index: 1000 }, 1000)).toBe('finished');
  });
});

describe('date stamps', () => {
  it('lists days with real reading, oldest first, and the average speed', () => {
    const r = readDays({ daily: { '2026-12-03': 600, '2026-12-02': 120, '2026-12-04': 10 }, wordsRead: 3000, secondsRead: 720 });
    expect(r.days).toEqual(['2026-12-02', '2026-12-03']);
    expect(r.wpm).toBe(250);
    expect(stampDay('2026-12-02')).toBe('2 DEC');
  });
  it('writes time and plurals plainly', () => {
    expect(hoursMinutes(4 * 3600 + 12 * 60)).toBe('4 h 12 min');
    expect(hoursMinutes(3600)).toBe('1 h');
    expect(hoursMinutes(20)).toBe('1 min');
    expect(minutes(1)).toBe('1 minute');
    expect(minutes(35)).toBe('35 minutes');
  });
});

describe('length line', () => {
  it('compares with a familiar book', () => {
    expect(lengthLine(121_000)).toBe('About as long as Pride and Prejudice');
    expect(lengthLine(264)).toBe('About as long as the Gettysburg Address');
    expect(lengthLine(1_200_000)).toBe('About twice as long as War and Peace');
    expect(lengthLine(10)).toBe('');
  });
});

describe('today’s plan', () => {
  const now = new Date(2026, 11, 10, 9);
  const prog = (index: number, today = 0) => ({ index, updatedAt: 0, wordsRead: 0, secondsRead: 0, daily: { '2026-12-10': today } });
  const books = [
    { id: 'a', title: 'A', deadline: '2026-12-20', wordCount: 40_000 },
    { id: 'b', title: 'B', deadline: '2026-12-12', wordCount: 20_000 },
    { id: 'c', title: 'C', deadline: '2026-12-01', wordCount: 20_000 },
    { id: 'd', title: 'D', wordCount: 20_000 },
    { id: 'e', title: 'E', deadline: '2026-12-11', wordCount: 20_000 },
  ];
  it('puts the most urgent book first and keeps passed dates apart', () => {
    const t = todayPlan(books, { a: prog(0), b: prog(0), c: prog(100), e: { ...prog(20_000), finishedAt: 1 } }, 400, now)!;
    expect(t.rows.map((r) => r.id)).toEqual(['b', 'a']);
    expect(t.passed.map((r) => r.id)).toEqual(['c']);
    expect(t.minutesLeft).toBe(t.rows[0].minutesPerDay + t.rows[1].minutesPerDay);
    expect(t.done).toBe(false);
  });
  it('is done for today once every target is met', () => {
    const t = todayPlan([books[1]], { b: prog(10_000, 3600) }, 400, now)!;
    expect(t.done).toBe(true);
    expect(t.minutesLeft).toBe(0);
  });
  it('is null with nothing planned', () => {
    expect(todayPlan([books[3]], {}, 400, now)).toBeNull();
  });
});

import { another, dailyFor, pickQuote } from '../dailyQuote';
describe('one line a day', () => {
  const qs = [{ id: 'q1' }, { id: 'q2', note: 'why' }, { id: 'q3', tags: ['Risk'] }, { id: 'q4' }];
  it('picks the same quote all day, preferring ones with notes or tags', () => {
    const a = pickQuote(qs, '2026-12-10');
    expect(a).toBe(pickQuote([...qs].reverse(), '2026-12-10'));
    expect(['q2', 'q3']).toContain(a);
  });
  it('avoids quotes shown in the last week', () => {
    const shown = [
      { id: 'q2', date: '2026-12-08' },
      { id: 'q3', date: '2026-12-09' },
    ];
    expect(['q1', 'q4']).toContain(pickQuote(qs, '2026-12-10', shown));
    expect(['q2', 'q3']).toContain(pickQuote(qs, '2026-12-20', shown));
  });
  it('keeps today’s pick and moves on with Another', () => {
    const s = dailyFor(qs, '2026-12-10', null)!;
    expect(dailyFor(qs, '2026-12-10', s)).toBe(s);
    const n = another(qs, s);
    expect(n.id).not.toBe(s.id);
    let x = n;
    for (let i = 0; i < 6; i++) {
      const y = another(qs, x);
      expect(y.id).not.toBe(x.id);
      x = y;
    }
  });
});

import { trendCaption, weeklyTrend } from '../plan';
describe('weekly trend', () => {
  // Monday 14 December 2026, evening.
  const now = new Date(2026, 11, 14, 20);
  const row = (daily: Record<string, number>, dailyWords?: Record<string, number>) => ({
    index: 0,
    updatedAt: 0,
    wordsRead: 0,
    secondsRead: 0,
    daily,
    dailyWords,
  });
  it('adds up minutes in Monday-to-Sunday weeks across books', () => {
    const t = weeklyTrend({ a: row({ '2026-12-14': 600, '2026-12-13': 1200, '2026-12-07': 300 }), b: row({ '2026-12-07': 300, '2026-09-21': 900 }) }, 12, now);
    expect(t.weeks).toHaveLength(12);
    expect(t.weeks.at(-1)).toEqual({ start: '2026-12-14', minutes: 10, wpm: 0 });
    expect(t.weeks.at(-2)).toEqual({ start: '2026-12-07', minutes: 30, wpm: 0 });
    expect(t.weeks[0]).toEqual({ start: '2026-09-28', minutes: 0, wpm: 0 });
    expect(t.best).toBe(30);
    expect(t.change).toBeNull();
  });
  it('takes an array of rows too, and ignores reading after this week', () => {
    const t = weeklyTrend([row({ '2026-12-20': 600, '2026-12-21': 600 }), undefined], 12, now);
    expect(t.weeks.at(-1)!.minutes).toBe(10);
  });
  it('gives a speed only for weeks with ten minutes of counted words', () => {
    const later = new Date(2027, 0, 20);
    const t = weeklyTrend(
      [
        row(
          { '2026-12-15': 1200, '2026-12-22': 300, '2027-01-05': 600, '2027-01-12': 1800, '2027-01-19': 900 },
          { '2026-12-15': 7600, '2026-12-22': 2000, '2027-01-05': 4000, '2027-01-12': 13650 },
        ),
      ],
      12,
      later,
    );
    const speeds = t.weeks.filter((w) => w.wpm).map((w) => [w.start, w.wpm]);
    expect(speeds).toEqual([
      ['2026-12-14', 380],
      ['2027-01-04', 400],
      ['2027-01-11', 455],
    ]);
    // A week without word counts still shows its time.
    expect(t.weeks.at(-1)).toEqual({ start: '2027-01-18', minutes: 15, wpm: 0 });
    expect(t.speedWeeks).toBe(3);
    expect(t.change).toEqual({ from: 380, to: 455, direction: 'rose' });
    expect(trendCaption(t.change)).toBe('Your average speed rose from 380 to 455 words a minute.');
  });
  it('calls a small difference steady', () => {
    const t = weeklyTrend([row({ '2026-12-15': 600, '2026-12-22': 600 }, { '2026-12-15': 4000, '2026-12-22': 4100 })], 12, new Date(2026, 11, 23));
    expect(t.change?.direction).toBe('steady');
    expect(trendCaption(t.change)).toBe('Your average speed has held steady at about 410 words a minute.');
    expect(trendCaption(weeklyTrend([row({ '2026-12-15': 600 }, { '2026-12-15': 3000 })], 12, new Date(2026, 11, 23)).change)).toBe('');
  });
});
