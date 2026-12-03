/** Teachers and contributors: work through the prompt library, most-needed first. */
import { useState } from 'preact/hooks';
import { CATEGORIES, PROMPT_BY_ID, categoryTitle } from '../../content/prompts';
import { relativeDay, today } from '../../domain/dates';
import { can } from '../../domain/permissions';
import { user } from '../../state';
import { Badge, Card, Progress } from '../components/common';
import { activeGoal, teachQueue } from './model';
import type { SectionProps } from './SpaceScreen';

export function TeachScreen({ data }: SectionProps) {
  const uid = user.value?.id ?? null;
  const day = today();
  const goal = activeGoal(data.goals, uid);
  const { queue, answered, total } = teachQueue(data, goal, day, uid);
  const [cat, setCat] = useState<string>('next');
  const base = `#/s/${data.space.id}`;
  const isOpen = data.space.visibility === 'open';
  const shown = cat === 'next' ? queue.slice(0, 30) : queue.filter((t) => PROMPT_BY_ID.get(t.promptId)?.category === cat);
  const next = queue[0];

  return (
    <div class="stack">
      <Card>
        <div class="row-between">
          <h2 class="card-title">
            {answered} of {total} prompts done
          </h2>
          <a class="btn btn-small" href={`${base}/entry/new`} data-testid="add-own">
            ＋ Your own word
          </a>
        </div>
        <Progress value={(answered / total) * 100} />
        {isOpen && !can(data.space.my_role, 'publish') && <p class="small muted">Your additions are checked by a maintainer before everyone can see them.</p>}
      </Card>

      {next && (
        <Card class="next-prompt">
          <span class="small muted">{next.neededBy ? `Needed ${next.neededBy <= day ? 'now' : relativeDay(next.neededBy)} for the goal` : next.inGoal ? 'Part of the goal' : 'Next in the library'}</span>
          <p class="prompt-text">{PROMPT_BY_ID.get(next.promptId)?.text}</p>
          {PROMPT_BY_ID.get(next.promptId)?.hint && <p class="small muted">{PROMPT_BY_ID.get(next.promptId)?.hint}</p>}
          <a class="btn btn-primary btn-block" href={`${base}/entry/new?prompt=${encodeURIComponent(next.promptId)}`} data-testid="record-next">
            {next.draft ? 'Finish this one' : 'Say it in your language'}
          </a>
        </Card>
      )}

      <div class="chips">
        <button class={cat === 'next' ? 'chip on' : 'chip'} onClick={() => setCat('next')}>
          Up next
        </button>
        {CATEGORIES.filter((c) => c.id !== 'other').map((c) => (
          <button key={c.id} class={cat === c.id ? 'chip on' : 'chip'} onClick={() => setCat(c.id)}>
            {c.icon} {c.title}
          </button>
        ))}
      </div>
      <Card class="list">
        {shown.length === 0 && <p class="muted pad">All done in {cat === 'next' ? 'the library' : categoryTitle(cat)} ✓</p>}
        {shown.map((t) => {
          const p = PROMPT_BY_ID.get(t.promptId)!;
          return (
            <a key={t.promptId} class="prompt-row" href={`${base}/entry/new?prompt=${encodeURIComponent(t.promptId)}`} data-testid="prompt-row">
              <div>
                <div>{p.text}</div>
                <div class="small muted">
                  {categoryTitle(p.category)} · {p.kind}
                  {t.neededBy && <span class={t.neededBy <= day ? 'warn-text' : ''}> · needed {t.neededBy <= day ? 'now' : relativeDay(t.neededBy)}</span>}
                </div>
              </div>
              {t.draft ? <Badge>draft</Badge> : t.inGoal ? <Badge tone="accent">goal</Badge> : null}
            </a>
          );
        })}
      </Card>
    </div>
  );
}
