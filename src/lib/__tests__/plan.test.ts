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
    const after = readingPlan({ deadline: '2026-12-16', wordCount: 47_200 }, { index: 4000, updatedAt: 0, wordsRead: 4000, secondsRead: 708, daily: { '2026-12-10': 708 } }, 400, now)!;
    expect(after.minutesPerDay).toBe(before.minutesPerDay);
    expect(after.todayMinutes).toBe(11);
  });
  it('treats a past deadline as one day left', () => {
    const p = readingPlan({ deadline: '2026-12-01', wordCount: 4000 }, undefined, 400, now)!;
    expect(p.overdue).toBe(true);
    expect(p.daysLeft).toBe(1);
  });
});
