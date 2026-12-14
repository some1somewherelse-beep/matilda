import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { clear } from 'idb-keyval';
import {
  NO_EXAMS,
  addExam,
  buildTimetable,
  cleanExam,
  countdown,
  examEvents,
  examStatus,
  keepPrivateBooks,
  linkAddedBooks,
  mergeExams,
  planDays,
  putExam,
  removeExam,
  revisionRound,
  sortExams,
  taskDone,
  tickTask,
  weekdayOf,
  withoutBooks,
  type BookWork,
  type Exam,
  type ExamList,
  type Timetable,
} from '../exams';
import { WEEKDAYS } from '../ics';
import { getExams, saveExams, saveBook } from '../storage';
import { syncNow } from '../sync';
import { makeBackup, restoreBackup } from '../export';
import { DEFAULT_SETTINGS } from '../settings';

// Monday 14 December 2026.
const TODAY = '2026-12-14';
const ALL = WEEKDAYS;

const exam = (over: Partial<Exam> = {}): Exam => ({
  id: 'e1',
  name: 'English Literature Paper 1',
  date: '2027-01-15',
  books: [{ bookId: 'emma', title: 'Emma' }],
  days: ALL,
  cap: 60,
  done: [],
  createdAt: 1,
  updatedAt: 1,
  ...over,
});
const work = (bookId: string, minutes: number, from = 0, to = minutes * 300): BookWork => ({ bookId, title: bookId, from, to, minutes });
const minutesOnDay = (t: Timetable, date: string) => t.days.find((d) => d.date === date)?.tasks.reduce((n, x) => n + x.minutes, 0) ?? 0;
const readTasks = (t: Timetable) => t.days.flatMap((d) => d.tasks.filter((x) => x.kind === 'read'));

describe('the days a timetable can use', () => {
  it('runs from today to three days before the exam, leaving two days free', () => {
    const days = planDays({ date: '2026-12-24', days: ALL }, TODAY);
    expect(days[0]).toBe(TODAY);
    expect(days.at(-1)).toBe('2026-12-21');
    expect(days).toHaveLength(8);
  });

  it('skips the weekdays the reader doesn’t read on', () => {
    const days = planDays({ date: '2026-12-24', days: ['MO', 'TU', 'WE', 'TH', 'FR'] }, TODAY);
    expect(days).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21']);
    expect(days.every((d) => !['SA', 'SU'].includes(weekdayOf(d)))).toBe(true);
  });

  it('has none once the exam is two days off or has passed', () => {
    expect(planDays({ date: '2026-12-16', days: ALL }, TODAY)).toEqual([]);
    expect(planDays({ date: '2026-12-01', days: ALL }, TODAY)).toEqual([]);
  });
});

describe('making the timetable', () => {
  it('spreads the reading evenly, then puts revision sessions on the last days', () => {
    const t = buildTimetable(exam(), [work('emma', 300)], TODAY);
    const reads = readTasks(t);
    // 30 days available: reading at 20 minutes a day takes 15 of them.
    expect(reads).toHaveLength(15);
    expect(reads.every((x) => x.minutes === 20)).toBe(true);
    expect(reads[0].from).toBe(0);
    expect(reads.at(-1)!.to).toBe(90_000);
    for (let i = 1; i < reads.length; i++) expect(reads[i].from).toBe(reads[i - 1].to);
    // Three rounds of three sessions, two a day, on the last five days before the free days.
    const revision = t.days.flatMap((d) => d.tasks.filter((x) => x.kind !== 'read'));
    expect(revision).toHaveLength(9);
    expect(revision.slice(0, 3).map((x) => x.kind)).toEqual(['journal', 'pack', 'quotes']);
    expect(t.days.at(-1)!.date).toBe('2027-01-12');
    expect(t.days.filter((d) => d.tasks.some((x) => x.kind !== 'read')).map((d) => d.date)).toEqual([
      '2027-01-08',
      '2027-01-09',
      '2027-01-10',
      '2027-01-11',
      '2027-01-12',
    ]);
    expect(t.short).toBe(0);
    expect(t.books).toEqual(['emma']);
    expect(new Set(t.days.flatMap((d) => d.tasks.map((x) => x.id))).size).toBe(24);
  });

  it('never goes over the daily cap, and says how much didn’t fit', () => {
    const e = exam({ date: '2026-12-26', cap: 60 });
    const t = buildTimetable(e, [work('emma', 1000)], TODAY);
    expect(t.days).toHaveLength(10);
    expect(t.days.every((d) => minutesOnDay(t, d.date) <= 60)).toBe(true);
    expect(t.short).toBe(400);
    expect(t.days.flatMap((d) => d.tasks).every((x) => x.kind === 'read')).toBe(true);
  });

  it('reads at the cap when time is tight, leaving the rest for revision', () => {
    const e = exam({ date: '2026-12-27', cap: 30 });
    const t = buildTimetable(e, [work('emma', 200), work('odyssey', 40)], TODAY);
    // 240 minutes at 30 a day: 8 reading days, 3 left for revision.
    expect(readTasks(t).reduce((n, x) => n + x.minutes, 0)).toBeGreaterThanOrEqual(239);
    expect(t.days.every((d) => minutesOnDay(t, d.date) <= 32)).toBe(true);
    // A day can finish one book and start the next.
    expect(t.days.some((d) => new Set(d.tasks.map((x) => x.bookId)).size === 2)).toBe(true);
    expect(t.days.slice(-2).every((d) => d.tasks.every((x) => x.kind !== 'read'))).toBe(true);
  });

  it('only plans reading days on the chosen weekdays', () => {
    const t = buildTimetable(exam({ days: ['SA', 'SU'] }), [work('emma', 300)], TODAY);
    expect(t.days.length).toBeGreaterThan(0);
    expect(t.days.every((d) => ['SA', 'SU'].includes(weekdayOf(d.date)))).toBe(true);
  });

  it('gives a book already read revision sessions only', () => {
    const t = buildTimetable(exam(), [work('emma', 0, 90_000, 90_000)], TODAY);
    expect(readTasks(t)).toHaveLength(0);
    expect(t.days.flatMap((d) => d.tasks)).toHaveLength(9);
  });

  it('mixes the kinds of revision across books, so a short spell still has quotes and a pack for each book (QA7 7)', () => {
    expect(revisionRound(['a']).map((x) => x.kind)).toEqual(['journal', 'pack', 'quotes']);
    const two = revisionRound(['odyssey', 'village']).map((x) => `${x.kind}:${x.w}`);
    expect(two.slice(0, 3)).toEqual(['journal:odyssey', 'pack:village', 'quotes:odyssey']);
    expect(new Set(two).size).toBe(6);
    const three = revisionRound(['a', 'b', 'c']);
    for (const b of ['a', 'b', 'c'])
      expect(
        three
          .filter((x) => x.w === b)
          .map((x) => x.kind)
          .sort(),
      ).toEqual(['journal', 'pack', 'quotes']);
    // 20 days, weekdays, 45 min: 11 reading days and 3 sessions of revision for two books.
    const e = exam({ date: '2027-01-03', days: ['MO', 'TU', 'WE', 'TH', 'FR'], cap: 45 });
    const t = buildTimetable(e, [work('odyssey', 480), work('village', 5)], TODAY);
    const revision = t.days.flatMap((d) => d.tasks.filter((x) => x.kind !== 'read'));
    expect(new Set(revision.map((x) => x.kind))).toEqual(new Set(['journal', 'pack', 'quotes']));
    expect(new Set(revision.map((x) => x.bookId))).toEqual(new Set(['odyssey', 'village']));
    // The card can say what didn't fit.
    expect(t.revisionCut).toBe(6 - revision.length);
    expect(buildTimetable(exam(), [work('emma', 300)], TODAY).revisionCut).toBeUndefined();
  });

  it('makes an empty timetable for an exam that has passed', () => {
    const e = exam({ date: '2026-12-01' });
    const t = buildTimetable(e, [work('emma', 300)], TODAY);
    expect(t.days).toEqual([]);
    const s = examStatus({ ...e, timetable: t }, {}, TODAY);
    expect(s.past).toBe(true);
    expect(s.behind).toBe(false);
    expect(countdown(e.name, s.daysLeft)).toBe('English Literature Paper 1 has passed');
  });
});

describe('following the timetable', () => {
  const t = buildTimetable(exam(), [work('emma', 300)], TODAY);
  const e = exam({ timetable: t });

  it('counts down and shows today’s task', () => {
    const s = examStatus(e, {}, TODAY);
    expect(countdown(e.name, s.daysLeft)).toBe('32 days to English Literature Paper 1');
    expect(countdown(e.name, 1)).toBe('English Literature Paper 1 is tomorrow');
    expect(countdown(e.name, 0)).toBe('English Literature Paper 1 is today');
    expect(s.next?.date).toBe(TODAY);
    expect(s.behind).toBe(false);
    expect(s.unplanned).toEqual([]);
  });

  it('ticks reading off from where the reader is, and revision sessions by hand', () => {
    const first = t.days[0].tasks[0];
    expect(taskDone(first, e, { emma: { index: first.to! - 2 } })).toBe(true);
    expect(taskDone(first, e, { emma: { index: first.from! } })).toBe(false);
    const rev = t.days.at(-1)!.tasks[0];
    expect(taskDone(rev, e, {})).toBe(false);
    const ticked = tickTask(e, rev.id, true);
    expect(taskDone(rev, ticked, {})).toBe(true);
    expect(taskDone(rev, tickTask(ticked, rev.id, false), {})).toBe(false);
  });

  it('says when the reader is behind, and a replan from today fits the rest in', () => {
    // Three days on, and nothing read.
    const later = '2026-12-17';
    const s = examStatus(e, { emma: { index: 0 } }, later);
    expect(s.behind).toBe(true);
    expect(s.behindMinutes).toBe(60);
    expect(s.next?.date).toBe(later);
    // On track after reading the first three days' share.
    expect(examStatus(e, { emma: { index: t.days[2].tasks[0].to! } }, later).behind).toBe(false);
    // A finished book is never behind.
    expect(examStatus(e, { emma: { index: 10, finishedAt: 5 } }, later).behindMinutes).toBe(0);

    const again = buildTimetable(e, [work('emma', 300)], later);
    expect(again.days[0].date).toBe(later);
    expect(readTasks(again).reduce((n, x) => n + x.minutes, 0)).toBe(300);
    expect(again.short).toBe(0);
  });

  it('counts revision sessions missed on earlier days', () => {
    const s = examStatus(e, { emma: { index: 90_000 } }, '2027-01-10');
    expect(s.missed).toBe(4);
    expect(s.behind).toBe(true);
    const caughtUp = t.days.filter((d) => d.date < '2027-01-10').flatMap((d) => d.tasks.filter((x) => x.kind !== 'read'));
    const ticked = caughtUp.reduce((x, task) => tickTask(x, task.id, true), e);
    expect(examStatus(ticked, { emma: { index: 90_000 } }, '2027-01-10').behind).toBe(false);
  });

  it('notices books added to the exam since, or not in the library yet', () => {
    const more = exam({ timetable: t, books: [...e.books, { bookId: 'odyssey', title: 'The Odyssey' }, { wantId: 'w1', title: 'Beloved' }] });
    expect(examStatus(more, {}, TODAY).unplanned).toEqual(['The Odyssey', 'Beloved']);
  });

  it('links a book from the want-to-read list once it is added', () => {
    const e2 = exam({ books: [{ wantId: 'w1', title: 'The Odyssey', author: 'Homer' }] });
    const linked = linkAddedBooks(e2, [{ id: 'b9', title: 'Odyssey' }]);
    expect(linked.books).toEqual([{ bookId: 'b9', title: 'Odyssey', author: 'Homer' }]);
    expect(linkAddedBooks(e2, [{ id: 'b9', title: 'Emma' }])).toBe(e2);
  });

  it('starts the calendar tomorrow once today’s time has passed (QA7 6)', () => {
    const t = buildTimetable(exam({ date: '2026-12-24' }), [work('emma', 60)], TODAY);
    const ex = exam({ date: '2026-12-24', timetable: t });
    expect(t.days[0].date).toBe(TODAY);
    const evening = new Date(2026, 11, 14, 21, 27);
    expect(examEvents(ex, '07:30', 'u', TODAY, evening)[0].date).toBe('2026-12-15');
    expect(examEvents(ex, '22:00', 'u', TODAY, evening)[0].date).toBe(TODAY);
    expect(examEvents(ex, '07:30', 'u', TODAY)[0].date).toBe(TODAY);
  });

  it('makes a calendar event for each day still to come', () => {
    const ev = examEvents(e, '18:00', 'https://example.org/', '2027-01-11');
    expect(ev.map((x) => x.date)).toEqual(['2027-01-11', '2027-01-12']);
    expect(ev[0].summary).toBe('English Literature Paper 1: 60 min of revision');
    expect(ev[0].description).toContain('Chapter journal: emma, 30 min');
  });
});

describe('editing the list of exams', () => {
  it('tidies, adds, sorts, updates and removes', () => {
    const c = cleanExam({
      name: '  English   Lit ',
      date: '2027-01-15',
      books: [{ bookId: 'a', title: 'Emma' }, { bookId: 'a', title: 'Emma' }, { wantId: 'w', title: 'Beloved' }, { title: ' ' }],
      days: ['SU', 'MO'],
      cap: 9999,
    });
    expect(c).toEqual({
      name: 'English Lit',
      date: '2027-01-15',
      books: [
        { bookId: 'a', title: 'Emma' },
        { wantId: 'w', title: 'Beloved' },
      ],
      days: ['MO', 'SU'],
      cap: 600,
    });
    let { list, exam: a } = addExam(NO_EXAMS, c, 5);
    const b = addExam(list, { ...c, name: 'History', date: '2026-12-20' }, 6);
    list = b.list;
    const old = addExam(list, { ...c, name: 'Mock', date: '2026-11-01' }, 7);
    list = old.list;
    expect(sortExams(list.exams, TODAY).map((x) => x.name)).toEqual(['History', 'English Lit', 'Mock']);
    list = putExam(list, { ...a, name: 'Paper 1' }, 8);
    expect(list.exams.find((x) => x.id === a.id)).toMatchObject({ name: 'Paper 1', updatedAt: 8 });
    expect(removeExam(list, a.id).exams).toHaveLength(2);
  });

  it('merges two copies, keeping the newer of each exam', () => {
    const mine: ExamList = { updatedAt: 1, exams: [exam({ id: 'a', name: 'Old', updatedAt: 1 }), exam({ id: 'b', updatedAt: 9 })] };
    const theirs: ExamList = {
      updatedAt: 5,
      exams: [exam({ id: 'a', name: 'New', updatedAt: 3 }), exam({ id: 'b', name: 'Stale', updatedAt: 2 }), exam({ id: 'c' })],
    };
    const m = mergeExams(mine, theirs);
    expect(m.exams.map((x) => [x.id, x.name])).toEqual([
      ['a', 'New'],
      ['b', 'English Literature Paper 1'],
      ['c', 'English Literature Paper 1'],
    ]);
    expect(m.updatedAt).toBe(5);
  });

  it('keeps books kept on this device only off the shared copy, and puts them back', () => {
    const tt = buildTimetable(exam(), [work('emma', 100), work('secret', 100)], TODAY);
    const mine: ExamList = {
      updatedAt: 1,
      exams: [
        exam({
          books: [
            { bookId: 'emma', title: 'Emma' },
            { bookId: 'secret', title: 'Memo' },
          ],
          timetable: tt,
        }),
      ],
    };
    const priv = new Set(['secret']);
    const shared = withoutBooks(mine, priv);
    expect(JSON.stringify(shared)).not.toContain('secret');
    expect(JSON.stringify(shared)).not.toContain('Memo');
    const back = keepPrivateBooks(shared, mine, priv);
    expect(back.exams[0].books.map((b) => b.bookId)).toEqual(['emma', 'secret']);
    const count = (l: ExamList) => l.exams[0].timetable!.days.flatMap((d) => d.tasks).length;
    expect(count(back)).toBe(count(mine));
  });
});

/* ---- Storage, sync and backup ---- */

(globalThis as { window?: unknown }).window ??= { dispatchEvent: () => true };
(globalThis as { Event?: unknown }).Event ??= class {};

function fakeSupabase() {
  const rows = new Map<string, { key: string; value: unknown; updated_at: number }>();
  const sb = {
    auth: { getSession: async () => ({ data: { session: { user: { email: 'a@b.c' } } } }) },
    from: () => ({
      select: (cols: string) => ({
        range: async (a: number, b: number) => ({
          data: [...rows.values()].slice(a, b + 1).map((r) => (cols.includes('value') ? r : { key: r.key, updated_at: r.updated_at })),
          error: null,
        }),
        in: async (_c: string, keys: string[]) => ({ data: keys.map((k) => rows.get(k)).filter(Boolean), error: null }),
      }),
      upsert: async (r: unknown) => {
        for (const row of Array.isArray(r) ? r : [r]) rows.set(row.key, JSON.parse(JSON.stringify(row)));
        return { error: null };
      },
    }),
  };
  return { sb: sb as never, rows };
}

const names = async () => (await getExams()).exams.map((x) => x.name);

describe('exams are kept, synced and backed up', () => {
  it('syncs the exams to another device, leaving books kept on this device out', async () => {
    await clear();
    const { sb, rows } = fakeSupabase();
    await saveBook({ id: 'secret', title: 'Memo', format: 'txt', addedAt: 1, wordCount: 1, chapterCount: 1, hue: 0, confidential: true, chapters: [] });
    await saveExams({
      updatedAt: 0,
      exams: [
        exam({
          books: [
            { bookId: 'emma', title: 'Emma' },
            { bookId: 'secret', title: 'Memo' },
          ],
        }),
      ],
    });
    await syncNow(sb);
    const shared = rows.get('exams')!.value as ExamList;
    expect(shared.exams[0].books.map((b) => b.title)).toEqual(['Emma']);

    await clear(); // another device
    await syncNow(sb);
    expect(await names()).toEqual(['English Literature Paper 1']);

    const later = Date.now() + 10_000;
    rows.set('exams', { key: 'exams', value: { updatedAt: later, exams: [exam({ name: 'History' })] }, updated_at: later });
    await syncNow(sb);
    expect(await names()).toEqual(['History']);
  });

  it('carries the exams in a backup and merges them on restore', async () => {
    await clear();
    await saveExams({ updatedAt: 0, exams: [exam({ id: 'a', name: 'Paper 1' })] });
    const file = new File([await makeBackup(DEFAULT_SETTINGS)], 'backup.json');
    await clear();
    await saveExams({ updatedAt: 0, exams: [exam({ id: 'b', name: 'Paper 2' })] });
    await restoreBackup(file);
    expect(await names()).toEqual(['Paper 2', 'Paper 1']);
  });
});
