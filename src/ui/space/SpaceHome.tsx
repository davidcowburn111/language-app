/** The space dashboard: the shared goal, today's practice and what to record next. */
import { PROMPT_BY_ID } from '../../content/prompts';
import { formatDate, relativeDay, today } from '../../domain/dates';
import { can } from '../../domain/permissions';
import { STATUS_LABEL, type Plan } from '../../domain/plan';
import { user } from '../../state';
import { Badge, Card, Progress } from '../components/common';
import { activeGoal, lastPractised, planFor, studentPlans, teachQueue } from './model';
import type { SectionProps } from './SpaceScreen';
import { AskCard, linksToReview } from './AskScreen';

const toneFor = (p: Plan) => (p.status === 'achieved' || p.status === 'ahead' || p.status === 'on-track' ? 'good' : p.status === 'behind' || p.status === 'overdue' ? 'warn' : 'neutral');

export function GoalSummary({ plan, title, targetDate }: { plan: Plan; title: string; targetDate: string }) {
  return (
    <div class="goal-summary">
      <div class="goal-head">
        <strong>{title}</strong>
        <Badge tone={toneFor(plan)}>{STATUS_LABEL[plan.status]}</Badge>
      </div>
      <Progress value={plan.percent} label="Goal progress" />
      <div class="small muted">
        {plan.learned} of {plan.total} learned · {plan.learning} in progress · target {formatDate(targetDate)} ({relativeDay(targetDate)})
      </div>
    </div>
  );
}

function GettingStarted({ base, hasGoal, words, students }: { base: string; hasGoal: boolean; words: number; students: number }) {
  const steps = [
    { done: hasGoal, text: 'Set a goal you’re working toward together', href: `${base}/goal/edit`, action: 'Set a goal', id: 'gs-goal' },
    { done: words >= 5, text: `Record your first 5 words${words > 0 && words < 5 ? ` (${words} so far)` : ''}`, href: `${base}/teach`, action: 'Record', id: 'gs-record' },
    { done: students > 0, text: 'Invite your student', href: `${base}/members?invite=student`, action: 'Invite', id: 'gs-invite' },
  ];
  const current = steps.findIndex((s) => !s.done);
  if (current < 0) return null;
  return (
    <Card class="callout getting-started" data-testid="getting-started">
      <h2 class="card-title">Getting started</h2>
      <ol class="plain-list">
        {steps.map((s, i) => (
          <li key={s.id} class={s.done ? 'done' : ''}>
            <span class="check-icon" aria-hidden="true">
              {s.done ? '✓' : i + 1}
            </span>
            <span>{s.text}</span>
            {!s.done && (
              <a class={`btn btn-small ${i === current ? 'btn-primary' : ''}`} href={s.href} data-testid={s.id}>
                {s.action}
              </a>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
}

export function SpaceHome({ data }: SectionProps) {
  const uid = user.value?.id ?? null;
  const role = data.space.my_role;
  const base = `#/s/${data.space.id}`;
  const day = today();
  const goal = activeGoal(data.goals, uid);
  const isTeacher = can(role, 'manageSharedGoal');
  const learner = uid ? planFor(data, uid, day) : null;
  const students = goal && isTeacher ? studentPlans(data, goal, day) : [];
  const teach = can(role, 'addEntry') ? teachQueue(data, goal, day, uid) : null;
  const pending = data.entries.filter((e) => e.status === 'pending').length;
  const isPrivate = data.space.visibility === 'private';
  const studentCount = data.members.filter((m) => m.role === 'student').length;
  const publishedCount = data.entries.filter((e) => e.status === 'published').length;
  const newCircle = isPrivate && isTeacher && (!goal || publishedCount < 5 || studentCount === 0);

  return (
    <div class="stack">
      {!isPrivate && can(role, 'review') && pending > 0 && (
        <Card class="callout">
          <div class="row-between">
            <h2 class="card-title">{pending} waiting for review</h2>
            <a class="btn btn-primary btn-small" href={`${base}/review`} data-testid="home-review">
              Review
            </a>
          </div>
        </Card>
      )}
      {linksToReview(data).length > 0 && <AskCard data={data} />}
      {newCircle && <GettingStarted base={base} hasGoal={!!goal} words={publishedCount} students={studentCount} />}
      {/* The shared goal */}
      <Card>
        <h2 class="card-title">{isPrivate ? 'Our shared goal' : 'My goal'}</h2>
        {goal ? (
          <>
            {goal.why && <p class="goal-why">“{goal.why}”</p>}
            {isTeacher && students.length > 0 ? (
              students.map((s) => (
                <div key={s.member.user_id} class="student-goal">
                  <div class="row-between">
                    <strong>{s.member.display_name || 'Student'}</strong>
                    <span class="small muted" data-testid="last-practised">
                      {lastPractised(data.reviews, s.member.user_id, day)}
                    </span>
                  </div>
                  <GoalSummary plan={s.plan} title={goal.title} targetDate={goal.target_date} />
                </div>
              ))
            ) : learner && !isTeacher ? (
              <GoalSummary plan={learner.plan} title={goal.title} targetDate={goal.target_date} />
            ) : (
              <p>
                <strong>{goal.title}</strong> · by {formatDate(goal.target_date)}. {isTeacher && 'Invite a student to start following the plan.'}
              </p>
            )}
            <a href={`${base}/goal`} class="btn btn-small" data-testid="see-plan">
              See the plan
            </a>
          </>
        ) : isPrivate && !isTeacher ? (
          <p class="muted">Your teacher hasn’t set a goal yet. Until then, you’ll learn from everything they record.</p>
        ) : (
          <>
            <p class="muted">{isPrivate ? 'Agree on a goal together, like being able to chat with family at the next visit, and the app will plan the study for you.' : 'Set yourself a goal and the app will plan your daily practice.'}</p>
            <a class={`btn ${newCircle ? '' : 'btn-primary'}`} href={`${base}/goal/edit${isPrivate ? '' : '?personal=1'}`} data-testid="set-goal">
              Set a goal
            </a>
          </>
        )}
      </Card>

      {/* Today's practice for learners */}
      {learner && (role === 'student' || !isPrivate) && (
        <Card class="today-card stack-sm">
          <h2 class="card-title">Today</h2>
          {learner.plan.newToday.length + learner.plan.dueToday.length > 0 ? (
            <>
              <p>
                {learner.plan.newToday.length > 0 && (
                  <>
                    <strong>{learner.plan.newToday.length}</strong> new {learner.plan.newToday.length === 1 ? 'word' : 'words'}
                  </>
                )}
                {learner.plan.newToday.length > 0 && learner.plan.dueToday.length > 0 && ' and '}
                {learner.plan.dueToday.length > 0 && (
                  <>
                    <strong>{learner.plan.dueToday.length}</strong> to review
                  </>
                )}
                .
              </p>
              <a class="btn btn-primary btn-block" href={`${base}/today`} data-testid="start-today">
                Start today’s practice
              </a>
            </>
          ) : (
            <p class="muted">
              {learner.plan.waitingForTeacher > 0
                ? `You’re waiting for ${learner.plan.waitingForTeacher} new ${learner.plan.waitingForTeacher === 1 ? 'word' : 'words'} from your teacher.`
                : !learner.plan.isStudyDay
                  ? 'Rest day: nothing planned. You can still practise or take a quiz.'
                  : data.entries.some((e) => e.status === 'published')
                    ? 'All done for today ✓'
                    : can(role, 'addEntry')
                      ? 'Nothing to learn yet. Add the first words and they’ll appear here.'
                      : 'Nothing to learn yet: words appear here once they’re recorded.'}
            </p>
          )}
          {!data.entries.some((e) => e.status === 'published') && can(role, 'addEntry') && (
            <a class="btn btn-primary btn-block" href={`${base}/teach`} data-testid="empty-add-first">
              Record your first word
            </a>
          )}
          {data.entries.some((e) => e.status === 'published' && e.audio_path) && (
            <a class="btn btn-block" href={`${base}/lesson`} data-testid="open-lesson">
              🎧 Audio lesson (hands-free)
            </a>
          )}
          {data.entries.filter((e) => e.status === 'published').length >= 4 && (
            <a class="btn btn-block" href={`${base}/quiz`} data-testid="open-quiz">
              Take a quiz
            </a>
          )}
        </Card>
      )}

      {/* Teacher: record next */}
      {teach && (
        <Card>
          <h2 class="card-title">{isPrivate ? 'Record next' : 'Add words'}</h2>
          {teach.queue.length === 0 ? (
            <p>Every suggested word has an answer. Add your own words any time.</p>
          ) : (
            <>
              <ul class="record-next">
                {teach.queue.slice(0, 5).map((t) => (
                  <li key={t.promptId}>
                    <a href={`${base}/entry/new?prompt=${encodeURIComponent(t.promptId)}`}>{PROMPT_BY_ID.get(t.promptId)?.text}</a>
                    {t.neededBy && <span class={`small ${t.neededBy <= day ? 'warn-text' : 'muted'}`}> · needed {t.neededBy <= day ? 'now' : relativeDay(t.neededBy)}</span>}
                    {t.draft && <Badge>draft</Badge>}
                  </li>
                ))}
              </ul>
              <a class="btn btn-block" href={`${base}/teach`} data-testid="go-teach">
                {isPrivate ? 'Record words' : 'Add words'} ({teach.answered} of {teach.total} done)
              </a>
            </>
          )}
        </Card>
      )}

    </div>
  );
}
