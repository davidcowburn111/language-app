/** Derived data for a space: the active goal, plans, and the teacher's recording queue. */
import type { Entry, Goal, Member, Review, Role, SpaceSummary, SpeakerAnswer, SpeakerLink, StudySettings, Voice } from '../../api/types';
import { PROMPTS, PROMPT_BY_ID, teachingOrder } from '../../content/prompts';
import { addDays, relativeDay, toISODate } from '../../domain/dates';
import { can } from '../../domain/permissions';
import { buildPlan, DEFAULT_SETTINGS, recordNext, type Plan, type RecordNextItem } from '../../domain/plan';
import { bankPrompts, wordBankOf, type WordBank } from '../../content/wordBank';

export interface SpaceData {
  space: SpaceSummary;
  entries: Entry[];
  goals: Goal[];
  settings: StudySettings[];
  reviews: Review[];
  members: Member[];
  /** Other speakers' recordings of words (whoever can see a word can hear them). */
  voices: Voice[];
  /** Speaker links and their answers (teachers and maintainers only). */
  links: SpeakerLink[];
  answers: SpeakerAnswer[];
}

export const entryKey = (e: Entry) => e.prompt_id ?? `entry:${e.id}`;

/** Text to show for a goal item key. */
export function keyLabel(key: string, entries: Entry[]): string {
  if (key.startsWith('entry:')) return entries.find((e) => e.id === key.slice(6))?.meaning ?? 'Your own word';
  return PROMPT_BY_ID.get(key)?.text ?? key;
}

/**
 * The goal that drives someone's plan: the circle's shared goal (set by a teacher), otherwise their
 * own personal goal.
 */
export function activeGoal(goals: Goal[], userId: string | null): Goal | null {
  const active = goals.filter((g) => g.status === 'active');
  return active.find((g) => g.shared) ?? active.find((g) => !g.shared && g.created_by === userId) ?? null;
}

export function settingsFor(settings: StudySettings[], userId: string | null, spaceId: string): StudySettings {
  return settings.find((s) => s.user_id === userId) ?? { user_id: userId ?? '', language_id: spaceId, ...DEFAULT_SETTINGS };
}

/** Without a goal, learners still get a gentle plan through the whole library. */
export function libraryGoal(entries: Entry[], today: string): Pick<Goal, 'items' | 'target_date'> {
  const published = entries.filter((e) => e.status === 'published');
  const promptIds = new Set(published.map((e) => e.prompt_id).filter(Boolean) as string[]);
  const ordered = teachingOrder(PROMPTS.filter((p) => promptIds.has(p.id))).map((p) => p.id);
  const own = published.filter((e) => !e.prompt_id).map((e) => `entry:${e.id}`);
  return { items: [...ordered, ...own], target_date: addDays(today, 365) };
}

export const wordBank = (data: SpaceData): WordBank => wordBankOf(data.space);

/** A goal minus prompts hidden from the word bank since it was set (unless they were answered anyway). */
function withoutHidden<G extends Pick<Goal, 'items' | 'target_date'>>(goal: G, data: SpaceData): G {
  const skipped = new Set(wordBank(data).skipped);
  if (!skipped.size) return goal;
  const answered = new Set(data.entries.filter((e) => e.status === 'published').map((e) => e.prompt_id));
  return { ...goal, items: goal.items.filter((k) => !skipped.has(k) || answered.has(k)) };
}

export function planFor(data: SpaceData, userId: string, today: string): { plan: Plan; goal: Goal | null } {
  const goal = activeGoal(data.goals, userId);
  const plan = buildPlan({
    goal: goal ? withoutHidden(goal, data) : libraryGoal(data.entries, today),
    entries: data.entries.filter((e) => e.status === 'published'),
    reviews: data.reviews.filter((r) => r.user_id === userId),
    settings: settingsFor(data.settings, userId, data.space.id),
    today,
  });
  return { plan, goal };
}

export interface StudentProgress {
  member: Member;
  plan: Plan;
}

/** Teachers: each student's plan toward the shared goal. */
export function studentPlans(data: SpaceData, goal: Goal, today: string): StudentProgress[] {
  const published = data.entries.filter((e) => e.status === 'published');
  return data.members
    .filter((m) => m.role === 'student')
    .map((member) => ({
      member,
      plan: buildPlan({
        goal: withoutHidden(goal, data),
        entries: published,
        reviews: data.reviews.filter((r) => r.user_id === member.user_id),
        settings: settingsFor(data.settings, member.user_id, data.space.id),
        today,
      }),
    }));
}

export interface TeachItem {
  promptId: string;
  /** Planned day a student needs it (from the shared goal), if any. */
  neededBy: string | null;
  inGoal: boolean;
  /** A draft the teacher already started. */
  draft: Entry | null;
}

/**
 * What to record next: first what students' plans need soonest, then the rest of the goal, then the
 * rest of the library. Prompts that already have a published (or pending) entry are skipped.
 */
export function teachQueue(data: SpaceData, goal: Goal | null, today: string, userId: string | null): { queue: TeachItem[]; answered: number; total: number } {
  const bank = wordBank(data);
  const skipped = new Set(bank.skipped);
  const byPrompt = new Map<string, Entry[]>();
  for (const e of data.entries) if (e.prompt_id) byPrompt.set(e.prompt_id, [...(byPrompt.get(e.prompt_id) ?? []), e]);
  const done = (pid: string) => (byPrompt.get(pid) ?? []).some((e) => e.status === 'published' || (e.status === 'pending' && e.created_by === userId));
  const draftOf = (pid: string) => (byPrompt.get(pid) ?? []).find((e) => e.status === 'draft' && e.created_by === userId) ?? null;

  const queue: TeachItem[] = [];
  const seen = new Set<string>();
  const push = (pid: string, neededBy: string | null, inGoal: boolean) => {
    if (seen.has(pid) || !PROMPT_BY_ID.has(pid) || skipped.has(pid) || done(pid)) return;
    seen.add(pid);
    queue.push({ promptId: pid, neededBy, inGoal, draft: draftOf(pid) });
  };

  if (goal) {
    const plans = studentPlans(data, goal, today).map((s) => s.plan);
    const forNew =
      plans.length > 0
        ? plans
        : [buildPlan({ goal: withoutHidden(goal, data), entries: data.entries.filter((e) => e.status === 'published'), reviews: [], settings: DEFAULT_SETTINGS, today })];
    const next: RecordNextItem[] = recordNext(goal, forNew);
    for (const r of next) push(r.key, r.neededBy, true);
    for (const k of goal.items) if (!k.startsWith('entry:')) push(k, null, true);
  }
  // Then the rest of the word bank the space chose.
  const inBank = bankPrompts(bank);
  for (const p of teachingOrder(inBank)) push(p.id, null, false);
  const answered = inBank.filter((p) => done(p.id)).length;
  return { queue, answered, total: inBank.length };
}

export function roleOf(data: SpaceData | null): Role | null {
  return data?.space.my_role ?? null;
}

export const canTeach = (role: Role | null) => can(role, 'addEntry');

/** "Practised today" / "Last practised 3 days ago" / "Hasn't practised yet", for the teacher's view of a student. */
export function lastPractised(reviews: Pick<Review, 'user_id' | 'updated_at'>[], userId: string, day: string): string {
  let last = '';
  for (const r of reviews) if (r.user_id === userId && r.updated_at && r.updated_at > last) last = r.updated_at;
  if (!last) return 'Hasn’t practised yet';
  const on = toISODate(new Date(last));
  if (on >= day) return 'Practised today';
  return `Last practised ${relativeDay(on, day)}`;
}
