/** The shared goal and the study plan the app builds toward it; plus the goal editor. */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import type { Goal, StudySettings } from '../../api/types';
import { GOAL_TEMPLATES, TEMPLATE_BY_ID, categoryItems, templateItems } from '../../content/goals';
import { CATEGORIES, type PromptLevel } from '../../content/prompts';
import { WORD_BANK_SIZES } from '../../content/wordBank';
import { addDays, daysBetween, formatDate, isValidISODate, relativeDay, today } from '../../domain/dates';
import { can } from '../../domain/permissions';
import { maxNewPerDay, type ItemState, type Plan } from '../../domain/plan';
import { LEARN_LEAD_DAYS } from '../../domain/srs';
import { go, showToast, user, errorText } from '../../state';
import { Badge, Card, Empty, ErrorNote, Field, useAction } from '../components/common';
import { GoalSummary } from './SpaceHome';
import { activeGoal, keyLabel, planFor, settingsFor, studentPlans, wordBank, type SpaceData } from './model';
import type { SectionProps } from './SpaceScreen';

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const MINUTE_CHOICES = [5, 10, 15, 20, 30, 45, 60];
/** Goal sizes: the word bank's, minus "None". */
const SIZES = WORD_BANK_SIZES.filter((b) => b.level > 0);

const STATE_LABEL: Record<ItemState, string> = { learned: 'Learned', learning: 'Learning', new: 'Coming up', 'not-recorded': 'Not recorded yet' };
const STATE_TONE: Record<ItemState, 'good' | 'accent' | 'neutral' | 'warn'> = { learned: 'good', learning: 'accent', new: 'neutral', 'not-recorded': 'warn' };

function canEditGoal(data: SpaceData, goal: Goal, uid: string | null) {
  return goal.shared ? can(data.space.my_role, 'manageSharedGoal') : goal.created_by === uid;
}

/** Pace, projection and (when behind) a way to fix it. */
function PlanDetails({ plan, goal, data, mine, onMoveDate }: { plan: Plan; goal: Goal; data: SpaceData; mine: boolean; onMoveDate?: (d: string) => void }) {
  return (
    <div class="stack-sm">
      <ul class="facts">
        <li>
          <strong>{plan.newPerDay}</strong> new {plan.newPerDay === 1 ? 'word' : 'words'} per study day (up to {plan.maxNewPerDay})
        </li>
        <li>
          <strong>{plan.studyDaysLeft}</strong> study days left to start new words (until {formatDate(plan.introduceBy)})
        </li>
        {plan.projectedFinish && plan.status !== 'achieved' && (
          <li>
            At this pace: finished around <strong>{formatDate(plan.projectedFinish)}</strong>
          </li>
        )}
        {plan.notRecorded > 0 && (
          <li class={plan.waitingForTeacher > 0 ? 'warn-text' : ''}>
            {plan.notRecorded} still to be recorded{plan.waitingForTeacher > 0 && ` · ${plan.waitingForTeacher} needed already`}
          </li>
        )}
      </ul>
      {plan.suggestion && (plan.status === 'behind' || plan.status === 'overdue') && (
        <div class="callout-inline">
          <p>
            {plan.status === 'overdue' ? 'The target date has passed.' : 'At the most new words a day this allows, the goal won’t fit by the target date.'} Moving the target to{' '}
            <strong>{formatDate(plan.suggestion.laterDate)}</strong> would work{plan.suggestion.fitsByTarget > 0 && plan.status !== 'overdue' && <>, or about {plan.suggestion.fitsByTarget} of the words fit in time</>}.
            {mine && ' More study days or minutes per day also help.'}
          </p>
          {onMoveDate && canEditGoal(data, goal, user.value?.id ?? null) && (
            <button class="btn btn-small" onClick={() => onMoveDate(plan.suggestion!.laterDate)} data-testid="move-date">
              Move target to {formatDate(plan.suggestion.laterDate)}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function ItemList({ plan, data }: { plan: Plan; data: SpaceData }) {
  return (
    <details class="item-list">
      <summary>All {plan.total} words and phrases in the goal</summary>
      <ul>
        {plan.items.map((it) => (
          <li key={it.key}>
            <span>
              {it.entry?.meaning ?? keyLabel(it.key, data.entries)}
              {it.entry?.text && <span class="muted"> · {it.entry.text}</span>}
            </span>
            <span class="small">
              {it.state === 'new' && it.plannedOn ? <span class="muted">{relativeDay(it.plannedOn)}</span> : <Badge tone={STATE_TONE[it.state]}>{STATE_LABEL[it.state]}</Badge>}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function StudySettingsCard({ data, setData }: Pick<SectionProps, 'data' | 'setData'>) {
  const uid = user.value!.id;
  const current = settingsFor(data.settings, uid, data.space.id);
  const [days, setDays] = useState<number[]>(current.study_days);
  const [minutes, setMinutes] = useState(current.daily_minutes);
  const { busy, error, run } = useAction();
  const dirty = minutes !== current.daily_minutes || days.slice().sort().join() !== current.study_days.slice().sort().join();
  const save = () =>
    void run(async () => {
      if (!days.length) throw new Error('Pick at least one day.');
      await api.saveStudySettings(data.space.id, days, minutes);
      const s: StudySettings = { user_id: uid, language_id: data.space.id, study_days: days, daily_minutes: minutes };
      setData({ ...data, settings: [...data.settings.filter((x) => x.user_id !== uid), s] });
      showToast('Study plan updated ✓');
    });
  return (
    <Card class="stack">
      <h2 class="card-title">My study time</h2>
      <div class="day-picker" role="group" aria-label="Study days">
        {WEEK_ORDER.map((d) => (
          <button key={d} type="button" class={days.includes(d) ? 'chip on' : 'chip'} aria-pressed={days.includes(d)} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])}>
            {DAY_NAMES[d]}
          </button>
        ))}
      </div>
      <Field label="Minutes per study day" hint={`Up to ${maxNewPerDay(minutes)} new words a day, plus reviews.`}>
        <select value={minutes} onChange={(e) => setMinutes(Number(e.currentTarget.value))} data-testid="minutes">
          {MINUTE_CHOICES.map((m) => (
            <option key={m} value={m}>
              {m} minutes
            </option>
          ))}
        </select>
      </Field>
      <ErrorNote error={error} />
      {dirty && (
        <button class="btn btn-primary" disabled={busy} onClick={save} data-testid="save-study">
          Save
        </button>
      )}
    </Card>
  );
}

export function GoalScreen({ data, setData }: SectionProps) {
  const uid = user.value?.id ?? null;
  const role = data.space.my_role;
  const day = today();
  const isPrivate = data.space.visibility === 'private';
  const isTeacher = can(role, 'manageSharedGoal');
  const learns = role === 'student' || !isPrivate;
  const goal = activeGoal(data.goals, uid);
  const base = `#/s/${data.space.id}`;
  const past = data.goals.filter((g) => g.status !== 'active' && (g.shared || g.created_by === uid));

  const update = async (g: Goal, patch: Partial<Goal>) => {
    try {
      const saved = await api.saveGoal({ ...g, ...patch });
      setData({ ...data, goals: data.goals.map((x) => (x.id === saved.id ? saved : x)) });
      return true;
    } catch (e) {
      showToast(errorText(e));
      return false;
    }
  };
  const moveDate = (d: string) => goal && void update(goal, { target_date: d }).then((ok) => ok && showToast(`Target moved to ${formatDate(d)}`));

  if (!goal)
    return (
      <div class="stack">
        <Empty icon="🎯" title="No goal yet">
          {isPrivate && !isTeacher ? (
            <p>Your teacher sets the circle’s goal. Until then, you learn from everything they record.</p>
          ) : (
            <>
              <p>{isPrivate ? 'Choose what your student should be able to do, and by when. The app plans each day’s practice and tells you what to record next.' : 'Choose what you want to be able to say, and by when. The app plans each day’s practice.'}</p>
              <a class="btn btn-primary" href={`${base}/goal/edit${isPrivate ? '' : '?personal=1'}`} data-testid="set-goal">
                Set a goal
              </a>
            </>
          )}
        </Empty>
        {learns && uid && <StudySettingsCard data={data} setData={setData} />}
      </div>
    );

  const editable = canEditGoal(data, goal, uid);
  const mine = uid && learns ? planFor(data, uid, day) : null;
  const students = isTeacher && goal.shared ? studentPlans(data, goal, day) : [];
  const daysLeft = daysBetween(day, goal.target_date);

  return (
    <div class="stack">
      <Card class="stack-sm">
        <div class="row-between">
          <h2 class="card-title">{goal.title}</h2>
          {goal.shared && isPrivate && <Badge tone="accent">Shared goal</Badge>}
        </div>
        {goal.why && <p class="goal-why">“{goal.why}”</p>}
        <p class="small muted">
          Target {formatDate(goal.target_date)} · {daysLeft > 0 ? `${daysLeft} days to go` : daysLeft === 0 ? 'today' : `${-daysLeft} days ago`} · {goal.items.length} words and phrases
          {goal.template_id && TEMPLATE_BY_ID.get(goal.template_id) ? ` · from “${TEMPLATE_BY_ID.get(goal.template_id)!.title}”` : ''}
        </p>
        {editable && (
          <div class="row">
            <a class="btn btn-small" href={`${base}/goal/edit?id=${goal.id}`} data-testid="edit-goal">
              Edit goal
            </a>
            <button
              class="btn btn-small btn-ghost"
              onClick={() => {
                if (confirm('Mark this goal as reached? You can then set a new one.')) void update(goal, { status: 'achieved' }).then((ok) => ok && showToast('Congratulations! 🎉'));
              }}
            >
              Mark reached
            </button>
          </div>
        )}
      </Card>

      {mine && (
        <Card class="stack-sm">
          <h2 class="card-title">My plan</h2>
          <GoalSummary plan={mine.plan} title="Progress" targetDate={goal.target_date} />
          <PlanDetails plan={mine.plan} goal={goal} data={data} mine onMoveDate={moveDate} />
          <ItemList plan={mine.plan} data={data} />
        </Card>
      )}

      {isTeacher && goal.shared && (
        <Card class="stack">
          <h2 class="card-title">{students.length === 1 ? 'Your student' : 'Your students'}</h2>
          {students.length === 0 && (
            <p class="muted">
              No students yet. <a href={`${base}/members?invite=student`}>Invite your student</a> and they’ll get a daily plan toward this goal.
            </p>
          )}
          {students.map((s) => (
            <div key={s.member.user_id} class="student-goal stack-sm">
              <GoalSummary plan={s.plan} title={s.member.display_name || 'Student'} targetDate={goal.target_date} />
              <PlanDetails plan={s.plan} goal={goal} data={data} mine={false} onMoveDate={moveDate} />
              <ItemList plan={s.plan} data={data} />
            </div>
          ))}
          <a class="btn" href={`${base}/teach`}>
            Record what’s needed next
          </a>
        </Card>
      )}

      {learns && uid && <StudySettingsCard data={data} setData={setData} />}

      {past.length > 0 && (
        <details class="card">
          <summary>Earlier goals ({past.length})</summary>
          <ul class="plain">
            {past.map((g) => (
              <li key={g.id}>
                {g.title} · {g.status === 'achieved' ? 'reached' : 'replaced'} · target {formatDate(g.target_date)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ editor

export function GoalEditor({ data, setData, goalId, personal }: SectionProps & { goalId: string | null; personal: boolean }) {
  const uid = user.value?.id ?? null;
  const role = data.space.my_role;
  const isPrivate = data.space.visibility === 'private';
  const existing = goalId ? (data.goals.find((g) => g.id === goalId) ?? null) : null;
  const shared = existing ? existing.shared : isPrivate && !personal && can(role, 'manageSharedGoal');
  const day = today();

  const initialSource = existing ? (existing.template_id ?? 'custom') : 'family-chat';
  const [source, setSource] = useState<string>(initialSource);
  const [cats, setCats] = useState<string[]>(['greet', 'people']);
  const [level, setLevel] = useState<PromptLevel>(1);
  const hidden = new Set(wordBank(data).skipped);
  const [itemsChanged, setItemsChanged] = useState(!existing);
  const [title, setTitle] = useState(existing?.title ?? TEMPLATE_BY_ID.get('family-chat')!.title);
  const [why, setWhy] = useState(existing?.why ?? '');
  const [target, setTarget] = useState(existing?.target_date ?? addDays(day, TEMPLATE_BY_ID.get('family-chat')!.weeks * 7));
  const { busy, error, run } = useAction();

  if (existing ? !canEditGoal(data, existing, uid) : isPrivate && !shared && !personal) return <p class="muted">Only teachers set the circle’s goal.</p>;
  if (!role) return null;

  const pick = (id: string) => {
    setSource(id);
    setItemsChanged(true);
    const t = TEMPLATE_BY_ID.get(id);
    if (t) {
      if (!existing || title === TEMPLATE_BY_ID.get(source)?.title || !title.trim()) setTitle(t.title);
      if (!existing) setTarget(addDays(day, t.weeks * 7));
    } else if (!existing && TEMPLATE_BY_ID.has(source) && title === TEMPLATE_BY_ID.get(source)!.title) setTitle('');
  };

  const ownEntries = (categories: string[]) =>
    data.entries.filter((e) => !e.prompt_id && e.status === 'published' && categories.includes(e.category)).map((e) => `entry:${e.id}`);
  // Prompts hidden from the word bank (no equivalent in the language) never go into a new goal.
  const visible = (ids: string[]) => ids.filter((k) => !hidden.has(k));
  const items = !itemsChanged && existing ? existing.items : source === 'custom' ? [...visible(categoryItems(cats, level)), ...ownEntries(cats)] : visible(templateItems(TEMPLATE_BY_ID.get(source)!));
  const days = Math.max(1, daysBetween(day, target));
  const perDay = Math.ceil(items.length / Math.max(1, days - LEARN_LEAD_DAYS));

  const save = () =>
    void run(async () => {
      if (!title.trim()) throw new Error('Give the goal a name.');
      if (!isValidISODate(target) || target <= day) throw new Error('Pick a target date in the future.');
      if (!items.length) throw new Error('Choose at least one topic.');
      // A new goal replaces the current one of the same kind.
      const replaced = existing ? [] : data.goals.filter((g) => g.status === 'active' && g.shared === shared && (shared || g.created_by === uid));
      for (const g of replaced) await api.saveGoal({ ...g, status: 'archived' });
      const saved = await api.saveGoal({
        id: existing?.id,
        language_id: data.space.id,
        title: title.trim(),
        why: why.trim(),
        target_date: target,
        template_id: source === 'custom' ? null : source,
        items,
        shared,
        status: 'active',
      });
      const replacedIds = new Set(replaced.map((g) => g.id));
      const goals = data.goals.map((g) => (replacedIds.has(g.id) ? { ...g, status: 'archived' as const } : g)).filter((g) => g.id !== saved.id);
      setData({ ...data, goals: [...goals, saved] });
      showToast(existing ? 'Goal updated ✓' : 'Goal set ✓ The plan is ready.');
      go(`/s/${data.space.id}/goal`, true);
    });

  return (
    <form class="stack" onSubmit={(e) => (e.preventDefault(), save())}>
      <p class="muted">{shared ? 'Agree on this together. Your students get a daily plan toward it, and you see what to record next.' : 'The app plans your daily practice toward this.'}</p>
      <Card class="stack-sm">
        <h2 class="card-title">What do you want to be able to do?</h2>
        <div class="template-grid">
          {GOAL_TEMPLATES.map((t) => (
            <button type="button" key={t.id} class={source === t.id ? 'template on' : 'template'} onClick={() => pick(t.id)} aria-pressed={source === t.id} data-testid={`template-${t.id}`}>
              <strong>{t.title}</strong>
              <span class="small">{t.description}</span>
              <span class="small muted">
                {visible(templateItems(t)).length} words and phrases · about {t.weeks} weeks
              </span>
            </button>
          ))}
          <button type="button" class={source === 'custom' ? 'template on' : 'template'} onClick={() => pick('custom')} aria-pressed={source === 'custom'} data-testid="template-custom">
            <strong>Choose topics myself</strong>
            <span class="small">Pick categories and how far to go.</span>
          </button>
        </div>
        {existing && !itemsChanged && <p class="small muted">The goal keeps its current {existing.items.length} words and phrases unless you pick something above.</p>}
        {source === 'custom' && itemsChanged && (
          <div class="stack-sm">
            <div class="chips">
              {CATEGORIES.map((c) => (
                <button type="button" key={c.id} class={cats.includes(c.id) ? 'chip on' : 'chip'} aria-pressed={cats.includes(c.id)} onClick={() => setCats(cats.includes(c.id) ? cats.filter((x) => x !== c.id) : [...cats, c.id])}>
                  {c.icon} {c.title}
                </button>
              ))}
            </div>
            {/* The same sizes as the word bank (Starter, Everyday…): how far into the suggested words to go. */}
            <Field label="How far" hint={SIZES.find((b) => b.maxPromptLevel === level)?.description}>
              <select value={level} onChange={(e) => setLevel(Number(e.currentTarget.value) as PromptLevel)}>
                {SIZES.map((b) => (
                  <option key={b.level} value={b.maxPromptLevel}>
                    {b.title}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
      </Card>
      <Card class="stack">
        <Field label="Goal name">
          <input value={title} onInput={(e) => setTitle(e.currentTarget.value)} required maxLength={120} data-testid="goal-title" />
        </Field>
        <Field label="Why it matters (optional)" hint="e.g. “Talk with Aaji when we visit for Diwali.” It’s shown on the plan as a reminder.">
          <input value={why} onInput={(e) => setWhy(e.currentTarget.value)} maxLength={300} data-testid="goal-why" />
        </Field>
        <Field label="Target date">
          <input type="date" value={target} min={addDays(day, 1)} onInput={(e) => setTarget(e.currentTarget.value)} required data-testid="goal-date" />
        </Field>
        <p class="small muted">
          {items.length} words and phrases by {isValidISODate(target) ? formatDate(target) : '…'}: about {perDay} new {perDay === 1 ? 'one' : 'ones'} a day if practising daily.
        </p>
      </Card>
      <ErrorNote error={error} />
      <button class="btn btn-primary" type="submit" disabled={busy} data-testid="goal-save">
        {busy ? 'Saving…' : existing ? 'Save goal' : 'Set goal'}
      </button>
      {existing && (
        <button
          class="btn btn-ghost"
          type="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              if (!confirm('Remove this goal? Progress on the words is kept.')) return;
              await api.deleteGoal(existing.id);
              setData({ ...data, goals: data.goals.filter((g) => g.id !== existing.id) });
              go(`/s/${data.space.id}/goal`, true);
            })
          }
        >
          Remove goal
        </button>
      )}
    </form>
  );
}
