import { describe, expect, it } from 'vitest';
import { buildPlan, extraNew, recordNext, DEFAULT_SETTINGS, maxNewPerDay } from '../../src/domain/plan';
import { entry, review } from './helpers';

const keys = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const recorded = (ids: string[]) => ids.map((k) => entry({ id: `id-${k}`, prompt_id: k }));
const EVERY_DAY = { study_days: [0, 1, 2, 3, 4, 5, 6], daily_minutes: 20 };

describe('study plan', () => {
  it('spreads the goal evenly over the days left, leaving time to learn the last words', () => {
    const items = keys(40);
    // 2026-03-01 → target 2026-03-25: new words may start until 03-21 (21 study days)
    const plan = buildPlan({ goal: { items, target_date: '2026-03-25' }, entries: recorded(items), reviews: [], settings: EVERY_DAY, today: '2026-03-01' });
    expect(plan.introduceBy).toBe('2026-03-21');
    expect(plan.studyDaysLeft).toBe(21);
    expect(plan.newPerDay).toBe(2); // ceil(40/21)
    expect(plan.newToday.map((e) => e.prompt_id)).toEqual(['p1', 'p2']);
    expect(plan.status).toBe('on-track');
    expect(plan.projectedFinish! <= '2026-03-25').toBe(true);
    expect(plan.percent).toBe(0);
  });

  it('counts words already started today against today’s quota', () => {
    const items = keys(10);
    const entries = recorded(items);
    const reviews = [review('id-p1', { first_seen: '2026-03-01', due_on: '2026-03-02' })];
    const plan = buildPlan({ goal: { items, target_date: '2026-03-10' }, entries, reviews, settings: EVERY_DAY, today: '2026-03-01' });
    // 10 words over 6 study days (03-01..03-06) → 2 a day; 1 already started today
    expect(plan.newPerDay).toBe(2);
    expect(plan.introducedToday).toBe(1);
    expect(plan.newToday.map((e) => e.prompt_id)).toEqual(['p2']);
  });

  it('only gives new words on study days, and paces using those days', () => {
    const items = keys(12);
    const weekends = { study_days: [0, 6], daily_minutes: 30 };
    // 2026-03-02 is a Monday
    const plan = buildPlan({ goal: { items, target_date: '2026-03-20' }, entries: recorded(items), reviews: [], settings: weekends, today: '2026-03-02' });
    expect(plan.isStudyDay).toBe(false);
    expect(plan.newToday).toEqual([]);
    // study days until 03-16: Sat 7, Sun 8, Sat 14, Sun 15 → 3 a day
    expect(plan.studyDaysLeft).toBe(4);
    expect(plan.newPerDay).toBe(3);
    expect(plan.items.find((i) => i.key === 'p1')!.plannedOn).toBe('2026-03-07');
  });

  it('is behind when the goal no longer fits, and suggests a later date', () => {
    const items = keys(100);
    const plan = buildPlan({ goal: { items, target_date: '2026-03-10' }, entries: recorded(items), reviews: [], settings: { study_days: DEFAULT_SETTINGS.study_days, daily_minutes: 10 }, today: '2026-03-01' });
    expect(plan.maxNewPerDay).toBe(5);
    expect(plan.newPerDay).toBe(5);
    expect(plan.status).toBe('behind');
    // 100 words at 5 a day = 20 days (03-01..03-20), +4 to learn the last ones
    expect(plan.suggestion).toEqual({ laterDate: '2026-03-24', fitsByTarget: 30 });
  });

  it('missed days are absorbed: the pace goes up as the date gets closer', () => {
    const items = keys(20);
    const early = buildPlan({ goal: { items, target_date: '2026-03-25' }, entries: recorded(items), reviews: [], settings: EVERY_DAY, today: '2026-03-01' });
    const late = buildPlan({ goal: { items, target_date: '2026-03-25' }, entries: recorded(items), reviews: [], settings: EVERY_DAY, today: '2026-03-17' });
    expect(early.newPerDay).toBe(2);
    expect(late.newPerDay).toBe(4); // 20 words over 5 days
    expect(late.status).toBe('on-track');
  });

  it('skips words the teacher hasn’t recorded yet, and reports the wait', () => {
    const items = keys(6);
    const entries = recorded(['p3', 'p4', 'p5', 'p6']);
    const plan = buildPlan({ goal: { items, target_date: '2026-03-08' }, entries, reviews: [], settings: EVERY_DAY, today: '2026-03-01' });
    // 6 words over 4 days → 2 a day; p1 and p2 planned today but not recorded
    expect(plan.notRecorded).toBe(2);
    expect(plan.waitingForTeacher).toBe(2);
    expect(plan.newToday.map((e) => e.prompt_id)).toEqual(['p3', 'p4']);
  });

  it('tracks learned / learning and due reviews', () => {
    const items = keys(4);
    const entries = recorded(items);
    const reviews = [
      review('id-p1', { box: 3, due_on: '2026-03-20' }),
      review('id-p2', { box: 1, due_on: '2026-03-05' }),
      review('id-p3', { box: 2, due_on: '2026-03-04' }),
    ];
    const plan = buildPlan({ goal: { items, target_date: '2026-04-30' }, entries, reviews, settings: EVERY_DAY, today: '2026-03-05' });
    expect(plan.learned).toBe(1);
    expect(plan.learning).toBe(2);
    expect(plan.notStarted).toBe(1);
    expect(plan.percent).toBe(25);
    expect(plan.dueToday.map((e) => e.prompt_id)).toEqual(['p3', 'p2']); // most overdue first
    expect(plan.status).toBe('ahead');
  });

  it('reaches "achieved" when everything is learned', () => {
    const items = keys(2);
    const entries = recorded(items);
    const reviews = items.map((k) => review(`id-${k}`, { box: 4, due_on: '2026-04-01' }));
    const plan = buildPlan({ goal: { items, target_date: '2026-03-10' }, entries, reviews, settings: EVERY_DAY, today: '2026-03-05' });
    expect(plan.status).toBe('achieved');
    expect(plan.percent).toBe(100);
  });

  it('finds teacher-made entries by "entry:<id>" and ignores unpublished ones', () => {
    const own = entry({ id: 'x1' });
    const draft = entry({ id: 'x2', status: 'draft' });
    const plan = buildPlan({ goal: { items: ['entry:x1', 'entry:x2'], target_date: '2026-03-20' }, entries: [own, draft], reviews: [], settings: EVERY_DAY, today: '2026-03-01' });
    expect(plan.items.map((i) => i.state)).toEqual(['new', 'not-recorded']);
  });

  it('prefers the recorded version when several entries answer the same prompt', () => {
    const a = entry({ id: 'a', prompt_id: 'p1' });
    const b = entry({ id: 'b', prompt_id: 'p1', audio_path: 'L/b/1.webm' });
    const plan = buildPlan({ goal: { items: ['p1'], target_date: '2026-03-20' }, entries: [a, b], reviews: [], settings: EVERY_DAY, today: '2026-03-01' });
    expect(plan.newToday[0]!.id).toBe('b');
  });

  it('extraNew offers the next recorded words after today’s', () => {
    const items = keys(10);
    const plan = buildPlan({ goal: { items, target_date: '2026-03-30' }, entries: recorded(items), reviews: [], settings: EVERY_DAY, today: '2026-03-01' });
    expect(extraNew(plan, 3).map((e) => e.prompt_id)).toEqual(['p3', 'p4', 'p5']);
  });

  it('maxNewPerDay scales with study time', () => {
    expect(maxNewPerDay(5)).toBe(3);
    expect(maxNewPerDay(20)).toBe(10);
    expect(maxNewPerDay(120)).toBe(20);
  });
});

describe('record next (teacher)', () => {
  it('lists unrecorded goal words by the earliest day any student needs them', () => {
    const items = keys(8);
    const entries = recorded(['p1', 'p2']);
    const goal = { items, target_date: '2026-03-12' };
    const fast = buildPlan({ goal, entries, reviews: [], settings: { study_days: [0, 1, 2, 3, 4, 5, 6], daily_minutes: 30 }, today: '2026-03-01' });
    const slow = buildPlan({ goal, entries, reviews: [], settings: { study_days: [0, 6], daily_minutes: 30 }, today: '2026-03-01' });
    const list = recordNext(goal, [fast, slow]);
    expect(list.map((i) => i.key)).toEqual(['p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
    // 2026-03-01 is a Sunday: the weekend-only student needs 3 words a day (Sun 1, Sat 7, Sun 8), so p3 is needed today
    expect(list[0]!.neededBy).toBe('2026-03-01');
    expect(list.find((i) => i.key === 'p5')!.neededBy).toBe('2026-03-03');
  });
});
