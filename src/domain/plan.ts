/**
 * The study-plan engine: given a shared goal (what to know, by when), what the teacher has recorded so
 * far and how the student has been doing, work out today's session, whether they're on track, and
 * what the teacher should record next. It is pure and recomputed every day, so missed days and extra
 * practice simply flow into the next plan.
 */
import type { Entry, Goal, Review, StudySettings } from '../api/types';
import { addDays, daysBetween, weekday } from './dates';
import { INTERVALS, LEARNED_BOX, LEARN_LEAD_DAYS, isDue, isLearned } from './srs';

export type ItemState = 'learned' | 'learning' | 'new' | 'not-recorded';
export type PlanStatus = 'achieved' | 'on-track' | 'ahead' | 'behind' | 'overdue' | 'empty';

export interface PlanItem {
  key: string;
  entry: Entry | null;
  review?: Review;
  state: ItemState;
  /** For items not started yet: the day the plan will introduce it. */
  plannedOn?: string;
}

export interface Plan {
  items: PlanItem[];
  total: number;
  learned: number;
  learning: number;
  notStarted: number;
  notRecorded: number;
  /** 0–100 */
  percent: number;
  isStudyDay: boolean;
  newPerDay: number;
  maxNewPerDay: number;
  introducedToday: number;
  /** New goal words to learn today. */
  newToday: Entry[];
  /** Words due for review today (any word this learner has started in the space). */
  dueToday: Entry[];
  /** Last day new words can start and still be learned by the target date. */
  introduceBy: string;
  studyDaysLeft: number;
  projectedFinish: string | null;
  status: PlanStatus;
  /** Words the plan wanted to give today (or earlier) that haven't been recorded yet. */
  waitingForTeacher: number;
  /** When behind: a target date that would work at the maximum pace, or how many words fit in time. */
  suggestion: { laterDate: string; fitsByTarget: number } | null;
}

export interface PlanInput {
  goal: Pick<Goal, 'items' | 'target_date'>;
  /** Entries this learner can see (published ones). */
  entries: Entry[];
  /** This learner's reviews in the space. */
  reviews: Review[];
  settings: Pick<StudySettings, 'study_days' | 'daily_minutes'>;
  today: string;
}

export const MIN_NEW_PER_DAY = 2;
export const DEFAULT_SETTINGS = { study_days: [0, 1, 2, 3, 4, 5, 6], daily_minutes: 15 };

/** Roughly two minutes per new word (listen, say it, first checks), plus reviews. */
export function maxNewPerDay(minutes: number): number {
  return Math.max(3, Math.min(20, Math.floor(minutes / 2)));
}

/** Find the entry that answers a goal item: a built-in prompt ID, or "entry:<id>". */
export function entryIndex(entries: Entry[]): (key: string) => Entry | null {
  const byId = new Map<string, Entry>();
  const byPrompt = new Map<string, Entry>();
  for (const e of entries) {
    if (e.status !== 'published') continue;
    byId.set(e.id, e);
    if (e.prompt_id) {
      const prev = byPrompt.get(e.prompt_id);
      // Prefer a version with a recording, then the oldest.
      if (!prev || (!prev.audio_path && e.audio_path) || (!!prev.audio_path === !!e.audio_path && e.created_at < prev.created_at)) byPrompt.set(e.prompt_id, e);
    }
  }
  return (key) => (key.startsWith('entry:') ? (byId.get(key.slice(6)) ?? null) : (byPrompt.get(key) ?? null));
}

/** When a word now in this state would be learned if every answer from here on is right. */
function learnedBy(r: Review, today: string): string {
  const start = r.due_on > today ? r.due_on : today;
  let days = 0;
  for (let b = Math.max(r.box, 0) + 1; b < LEARNED_BOX; b++) days += INTERVALS[b]!;
  return addDays(start, days);
}

/** Assign keys to study days from `from` onwards, `perDay` each (minus what today already had). */
function assignDays(keys: string[], from: string, perDay: number, studyDays: Set<number>, usedToday: number): Map<string, string> {
  const out = new Map<string, string>();
  let i = 0;
  let day = from;
  for (let guard = 0; i < keys.length && guard < 3660; guard++, day = addDays(day, 1)) {
    if (!studyDays.has(weekday(day))) continue;
    let slots = perDay - (day === from ? usedToday : 0);
    while (slots-- > 0 && i < keys.length) out.set(keys[i++]!, day);
  }
  return out;
}

export function buildPlan(input: PlanInput): Plan {
  const { goal, today } = input;
  const studyDays = new Set(input.settings.study_days.length ? input.settings.study_days : DEFAULT_SETTINGS.study_days);
  const maxNew = maxNewPerDay(input.settings.daily_minutes);
  const find = entryIndex(input.entries);
  const reviewByEntry = new Map(input.reviews.map((r) => [r.entry_id, r]));

  const seen = new Set<string>();
  const items: PlanItem[] = [];
  for (const key of goal.items) {
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = find(key);
    const review = entry ? reviewByEntry.get(entry.id) : undefined;
    const state: ItemState = !entry ? 'not-recorded' : !review ? 'new' : isLearned(review) ? 'learned' : 'learning';
    items.push({ key, entry, review, state });
  }

  const total = items.length;
  const learned = items.filter((i) => i.state === 'learned').length;
  const learning = items.filter((i) => i.state === 'learning').length;
  const notRecorded = items.filter((i) => i.state === 'not-recorded').length;
  const notStarted = items.filter((i) => i.state === 'new').length;
  const introducedToday = items.filter((i) => i.review?.first_seen === today).length;

  const introduceBy = addDays(goal.target_date, -LEARN_LEAD_DAYS);
  const isStudyDay = studyDays.has(weekday(today));
  let studyDaysLeft = 0;
  for (let d = today; d <= introduceBy; d = addDays(d, 1)) if (studyDays.has(weekday(d))) studyDaysLeft++;

  // Everything not started yet, recorded or not, in the goal's teaching order.
  const queue = items.filter((i) => i.state === 'new' || i.state === 'not-recorded');
  const toPlace = queue.length + (isStudyDay ? introducedToday : 0);
  const needed = studyDaysLeft > 0 ? Math.ceil(toPlace / studyDaysLeft) : toPlace;
  const newPerDay = queue.length === 0 ? 0 : Math.min(maxNew, Math.max(needed, MIN_NEW_PER_DAY));

  const planned = assignDays(
    queue.map((i) => i.key),
    today,
    newPerDay,
    studyDays,
    introducedToday,
  );
  for (const it of queue) it.plannedOn = planned.get(it.key);

  // Today's new words: the planned ones that are recorded; if the teacher hasn't recorded some yet,
  // move on to later recorded words so the student isn't stuck.
  const slotsToday = isStudyDay ? Math.max(0, newPerDay - introducedToday) : 0;
  const plannedNow = queue.filter((i) => i.plannedOn && i.plannedOn <= today);
  const waitingForTeacher = plannedNow.filter((i) => i.state === 'not-recorded').length;
  const newToday = queue
    .filter((i) => i.state === 'new')
    .slice(0, slotsToday)
    .map((i) => i.entry!);

  const dueToday = input.reviews
    .filter((r) => isDue(r, today) && !newToday.some((e) => e.id === r.entry_id))
    .sort((a, b) => (a.due_on < b.due_on ? -1 : a.due_on > b.due_on ? 1 : a.box - b.box))
    .map((r) => input.entries.find((e) => e.id === r.entry_id && e.status === 'published'))
    .filter((e): e is Entry => !!e);

  // When would everything be learned at this pace?
  let projectedFinish: string | null = null;
  for (const it of items) {
    let d: string | null = null;
    if (it.state === 'learning' && it.review) d = learnedBy(it.review, today);
    else if (it.plannedOn) d = addDays(it.plannedOn, LEARN_LEAD_DAYS);
    if (d && (!projectedFinish || d > projectedFinish)) projectedFinish = d;
  }

  let status: PlanStatus;
  if (total === 0) status = 'empty';
  else if (learned === total) status = 'achieved';
  else if (today > goal.target_date) status = 'overdue';
  else if (projectedFinish && projectedFinish > goal.target_date) status = 'behind';
  else if (projectedFinish && daysBetween(projectedFinish, goal.target_date) >= 7) status = 'ahead';
  else status = 'on-track';

  let suggestion: Plan['suggestion'] = null;
  if (status === 'behind' || status === 'overdue') {
    const fast = assignDays(
      queue.map((i) => i.key),
      today,
      maxNew,
      studyDays,
      introducedToday,
    );
    let last = today;
    for (const d of fast.values()) if (d > last) last = d;
    const laterDate = addDays(last, LEARN_LEAD_DAYS);
    suggestion = { laterDate, fitsByTarget: learned + learning + Math.min(queue.length, maxNew * studyDaysLeft) };
  }

  return {
    items,
    total,
    learned,
    learning,
    notStarted,
    notRecorded,
    percent: total ? Math.round((learned / total) * 100) : 0,
    isStudyDay,
    newPerDay,
    maxNewPerDay: maxNew,
    introducedToday,
    newToday,
    dueToday,
    introduceBy,
    studyDaysLeft,
    projectedFinish,
    status,
    waitingForTeacher,
    suggestion,
  };
}

/** Recorded goal words the learner hasn't started, after today's — for "learn a few more". */
export function extraNew(plan: Plan, n: number): Entry[] {
  const already = new Set(plan.newToday.map((e) => e.id));
  return plan.items
    .filter((i) => i.state === 'new' && i.entry && !already.has(i.entry.id))
    .slice(0, n)
    .map((i) => i.entry!);
}

export interface RecordNextItem {
  key: string;
  /** The earliest day any student's plan reaches it. */
  neededBy: string | null;
}

/**
 * What the teacher should record next: goal items nobody can learn yet, ordered by when the
 * students' plans will reach them. With no students yet, pass a plan for a new student
 * (buildPlan with no reviews and DEFAULT_SETTINGS).
 */
export function recordNext(goal: Pick<Goal, 'items'>, plans: Plan[]): RecordNextItem[] {
  const order = new Map(goal.items.map((k, i) => [k, i]));
  const needed = new Map<string, string | null>();
  for (const p of plans)
    for (const it of p.items) {
      if (it.state !== 'not-recorded') continue;
      const prev = needed.get(it.key);
      const d = it.plannedOn ?? null;
      if (prev === undefined || (d && (!prev || d < prev))) needed.set(it.key, d);
    }
  return [...needed.entries()]
    .map(([key, neededBy]) => ({ key, neededBy }))
    .sort((a, b) => {
      if (a.neededBy && b.neededBy && a.neededBy !== b.neededBy) return a.neededBy < b.neededBy ? -1 : 1;
      if (!!a.neededBy !== !!b.neededBy) return a.neededBy ? -1 : 1;
      return (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0);
    });
}

export const STATUS_LABEL: Record<PlanStatus, string> = {
  achieved: 'Goal reached 🎉',
  'on-track': 'On track',
  ahead: 'Ahead of plan',
  behind: 'Behind plan',
  overdue: 'Past the target date',
  empty: 'No words in this goal yet',
};
