/** The space dashboard: the shared goal, today's practice and what to record next. */
import { PROMPT_BY_ID } from '../../content/prompts';
import { formatDate, relativeDay, today } from '../../domain/dates';
import { can } from '../../domain/permissions';
import { STATUS_LABEL, type Plan } from '../../domain/plan';
import { user } from '../../state';
import { Badge, Card, Progress } from '../components/common';
import { activeGoal, planFor, studentPlans, teachQueue } from './model';
import type { SectionProps } from './SpaceScreen';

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

  return (
    <div class="stack">
      {/* The shared goal */}
      <Card>
        <h2 class="card-title">{isPrivate ? 'Our shared goal' : 'My goal'}</h2>
        {goal ? (
          <>
            {goal.why && <p class="goal-why">“{goal.why}”</p>}
            {isTeacher && students.length > 0 ? (
              students.map((s) => (
                <div key={s.member.user_id} class="student-goal">
                  <div class="small">
                    <strong>{s.member.display_name || 'Student'}</strong>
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
            <a href={`${base}/goal`} class="link">
              See the plan →
            </a>
          </>
        ) : isPrivate && !isTeacher ? (
          <p class="muted">Your teacher hasn’t set a goal yet. Until then, you’ll learn from everything they record.</p>
        ) : (
          <>
            <p class="muted">{isPrivate ? 'Agree on a goal together, like being able to chat with family at the next visit, and the app will plan the study for you.' : 'Set yourself a goal and the app will plan your daily practice.'}</p>
            <a class="btn btn-primary" href={`${base}/goal/edit${isPrivate ? '' : '?personal=1'}`} data-testid="set-goal">
              Set a goal
            </a>
          </>
        )}
      </Card>

      {/* Today's practice for learners */}
      {learner && (role === 'student' || !isPrivate) && (
        <Card class="today-card">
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
                    : 'Nothing to learn yet: words appear here once they’re recorded.'}
            </p>
          )}
          {data.entries.some((e) => e.status === 'published' && e.audio_path) && (
            <a class="btn btn-block" href={`${base}/lesson`} data-testid="open-lesson">
              🎧 Audio lesson (hands-free)
            </a>
          )}
          {data.entries.filter((e) => e.status === 'published').length >= 4 && (
            <a class="link" href={`${base}/quiz`}>
              Take a quiz →
            </a>
          )}
        </Card>
      )}

      {/* Teacher: record next */}
      {teach && (
        <Card>
          <h2 class="card-title">{isPrivate ? 'Record next' : 'Add words'}</h2>
          {teach.queue.length === 0 ? (
            <p>Every prompt in the library has an answer. Add your own words any time.</p>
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
                {isPrivate ? 'Record words' : 'Add words'} ({teach.answered} of {teach.total} prompts done)
              </a>
            </>
          )}
        </Card>
      )}

      {isPrivate && isTeacher && studentCount === 0 && (
        <Card class="callout">
          <h2 class="card-title">Invite your student</h2>
          <p>Show them a QR code when you’re together, or send a code. Only people you invite can see this circle.</p>
          <a class="btn btn-primary" href={`${base}/members`} data-testid="invite-cta">
            Invite someone
          </a>
        </Card>
      )}

      {!isPrivate && can(role, 'review') && pending > 0 && (
        <Card class="callout">
          <h2 class="card-title">{pending} waiting for review</h2>
          <a class="btn" href={`${base}/review`}>
            Review additions
          </a>
        </Card>
      )}
    </div>
  );
}
