/** Teachers and contributors: work through the prompt library, most-needed first. */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import { needsVoice } from '../../domain/importFile';
import { errorText, showToast } from '../../state';
import { CATEGORIES, PROMPT_BY_ID, categoryTitle } from '../../content/prompts';
import { relativeDay, today } from '../../domain/dates';
import { can } from '../../domain/permissions';
import { user } from '../../state';
import { Badge, Card, Progress } from '../components/common';
import { WORD_BANK_SIZES } from '../../content/wordBank';
import { activeGoal, teachQueue, wordBank } from './model';
import type { SectionProps } from './SpaceScreen';
import { setHidden } from './wordBankActions';
import { AskCard } from './AskScreen';

export function TeachScreen({ data, setData, updateData }: SectionProps) {
  const uid = user.value?.id ?? null;
  const day = today();
  const goal = activeGoal(data.goals, uid);
  const { queue, answered, total } = teachQueue(data, goal, day, uid);
  const [cat, setCat] = useState<string>('next');
  const base = `#/s/${data.space.id}`;
  const isOpen = data.space.visibility === 'open';
  const next = queue[0];
  // The next word has its own card above, so the "Up next" list starts after it.
  const shown = cat === 'next' ? queue.slice(1, 31) : queue.filter((t) => PROMPT_BY_ID.get(t.promptId)?.category === cat);
  const manager = can(data.space.my_role, 'review');
  const bank = wordBank(data);
  const hide = async (promptId: string) => {
    const d = await setHidden(data, [promptId], true, updateData);
    if (d) setData(d);
  };
  // Progress toward the goal leads; the whole word bank is secondary.
  const hiddenSet = new Set(bank.skipped);
  const goalKeys = goal ? goal.items.filter((k) => !hiddenSet.has(k)) : [];
  const published = data.entries.filter((e) => e.status === 'published');
  const publishedPrompts = new Set(published.map((e) => e.prompt_id).filter(Boolean));
  const publishedIds = new Set(published.map((e) => e.id));
  const goalDone = goalKeys.filter((k) => (k.startsWith('entry:') ? publishedIds.has(k.slice(6)) : publishedPrompts.has(k))).length;
  const voice = needsVoice(data.entries, uid);
  const written = voice.filter((e) => e.text || e.romanization);
  const reviewed = isOpen && !can(data.space.my_role, 'publish');
  const [publishing, setPublishing] = useState(false);
  const publishWritten = async () => {
    const what = reviewed ? `Send ${written.length} written drafts for review` : `Publish ${written.length} written drafts`;
    if (!confirm(`${what} without a recording? Learners will see the writing but won’t hear it until someone records it.`)) return;
    setPublishing(true);
    try {
      const saved = await api.publishDrafts(data.space.id, written.map((e) => e.id));
      const byId = new Map(saved.map((e) => [e.id, e]));
      setData({ ...data, entries: data.entries.map((e) => byId.get(e.id) ?? e) });
      showToast(reviewed ? `Sent ${saved.length} for review ✓` : `Published ${saved.length} ✓`);
    } catch (e) {
      showToast(errorText(e));
    } finally {
      setPublishing(false);
    }
  };
  const remaining = new Map<string, number>();
  for (const t of queue) {
    const c = PROMPT_BY_ID.get(t.promptId)?.category ?? 'other';
    remaining.set(c, (remaining.get(c) ?? 0) + 1);
  }

  return (
    <div class="stack">
      <Card class="stack-sm">
        {goal && goalKeys.length > 0 ? (
          <>
            <h2 class="card-title" data-testid="teach-goal-progress">
              {goalDone} of {goalKeys.length} recorded for the goal
            </h2>
            <Progress value={(goalDone / goalKeys.length) * 100} />
          </>
        ) : (
          <>
            <h2 class="card-title">
              {answered} of {total} suggested words done
            </h2>
            {total > 0 && <Progress value={(answered / total) * 100} />}
          </>
        )}
        <p class="small muted">
          {goal && goalKeys.length > 0 && `${answered} of ${total} done in the `}Word bank: {WORD_BANK_SIZES[bank.level]!.title.toLowerCase()}
          {bank.categories.length > 0 && `, ${bank.categories.length} categories`}
          {bank.skipped.length > 0 && `, ${bank.skipped.length} hidden`}
          {manager && (
            <>
              {' · '}
              <a href={`${base}/settings`} data-testid="change-bank">
                change
              </a>
            </>
          )}
        </p>
        {total === 0 && queue.length === 0 && (
          <p class="muted" data-testid="bank-empty">
            No built-in prompts: {manager ? 'add your own words, or choose a word bank in Settings.' : 'add your own words.'}
          </p>
        )}
        {isOpen && !can(data.space.my_role, 'publish') && <p class="small muted">Your additions are checked by a maintainer before everyone can see them.</p>}
        <div class="row">
          <a class="btn btn-small grow" href={`${base}/entry/new`} data-testid="add-own">
            ＋ Add your own word
          </a>
          <a class="btn btn-small grow" href={`${base}/import`} data-testid="open-import">
            📖 Import from a book
          </a>
        </div>
      </Card>

      <AskCard data={data} />

      {voice.length > 0 && (
        <Card class="stack-sm" data-testid="voice-card">
          <h3 class="card-title">
            🎙 Needs your voice <span class="muted" data-testid="voice-count">{voice.length}</span>
          </h3>
          <p class="small muted">Drafts with no recording yet, such as words imported from a book. A real speaker’s voice is what learners hear.</p>
          <div class="row">
            <a class="btn btn-primary btn-small" href={`${base}/entry/${voice[0]!.id}?voice=1`} data-testid="voice-start">
              Record them
            </a>
            {written.length > 0 && (
              <button class="btn btn-small" disabled={publishing} onClick={() => void publishWritten()} data-testid="voice-publish-all">
                {reviewed ? 'Send' : 'Publish'} {written.length} without recording
              </button>
            )}
            {manager && (
              <a class="btn btn-small btn-ghost" href={`${base}/ask/new?source=voice`} data-testid="voice-ask">
                Ask a native speaker
              </a>
            )}
          </div>
        </Card>
      )}

      {next && (
        <Card class="next-prompt">
          <span class="small muted">{next.neededBy ? `Needed ${next.neededBy <= day ? 'now' : relativeDay(next.neededBy)} for the goal` : next.inGoal ? 'Part of the goal' : 'Next in the library'}</span>
          <p class="prompt-text">{PROMPT_BY_ID.get(next.promptId)?.text}</p>
          {PROMPT_BY_ID.get(next.promptId)?.hint && <p class="small muted">{PROMPT_BY_ID.get(next.promptId)?.hint}</p>}
          <a class="btn btn-primary btn-block" href={`${base}/entry/new?prompt=${encodeURIComponent(next.promptId)}`} data-testid="record-next">
            {next.draft ? 'Finish this one' : 'Say it in your language'}
          </a>
          {manager && !next.draft && (
            <button class="btn btn-ghost btn-block" onClick={() => void hide(next.promptId)} data-testid="no-equivalent">
              There’s no word for this in {data.space.name}: hide it
            </button>
          )}
        </Card>
      )}

      <div class="chips">
        <button class={cat === 'next' ? 'chip on' : 'chip'} aria-pressed={cat === 'next'} onClick={() => setCat('next')}>
          Up next
        </button>
        {CATEGORIES.filter((c) => remaining.has(c.id) || cat === c.id).map((c) => (
          <button key={c.id} class={cat === c.id ? 'chip on' : 'chip'} aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>
            {c.icon} {c.title} <span class="muted">{remaining.get(c.id) ?? 0}</span>
          </button>
        ))}
      </div>
      <Card class="list">
        {shown.length === 0 && <p class="muted pad">{cat === 'next' && next ? 'That’s the last one ✓' : `All done in ${cat === 'next' ? 'the word bank' : categoryTitle(cat)} ✓`}</p>}
        {shown.map((t) => {
          const p = PROMPT_BY_ID.get(t.promptId)!;
          return (
            <div key={t.promptId} class="prompt-row-wrap">
              <a class="prompt-row" href={`${base}/entry/new?prompt=${encodeURIComponent(t.promptId)}`} data-testid="prompt-row">
                <div>
                  <div>{p.text}</div>
                  <div class="small muted">
                    {categoryTitle(p.category)}
                    {t.neededBy && <span class={t.neededBy <= day ? 'warn-text' : ''}> · needed {t.neededBy <= day ? 'now' : relativeDay(t.neededBy)}</span>}
                  </div>
                </div>
                {t.draft ? <Badge>draft</Badge> : t.inGoal ? <Badge tone="accent">goal</Badge> : null}
              </a>
              {manager && !t.draft && (
                <button class="hide-btn" onClick={() => void hide(t.promptId)} aria-label={`No equivalent: hide “${p.text}”`} title="No equivalent: hide" data-testid="hide-prompt">
                  Hide
                </button>
              )}
            </div>
          );
        })}
      </Card>
    </div>
  );
}
