/** Today's practice: meet the new words, then recall new and due words (spaced repetition). */
import { useMemo, useState } from 'preact/hooks';
import { api } from '../../api';
import type { Entry, Review } from '../../api/types';
import { today } from '../../domain/dates';
import { extraNew, STATUS_LABEL } from '../../domain/plan';
import { firstReview, schedule, type Grade } from '../../domain/srs';
import { showToast, user, errorText } from '../../state';
import { Card, Empty, Progress } from '../components/common';
import { PlayButton } from '../components/Audio';
import { planFor } from './model';
import type { SectionProps } from './SpaceScreen';

interface CardItem {
  kind: 'learn' | 'recall';
  entry: Entry;
}

function shuffle<T>(a: T[]): T[] {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j]!, r[i]!];
  }
  return r;
}

function buildSession(fresh: Entry[], due: Entry[]): CardItem[] {
  return [...fresh.map((entry) => ({ kind: 'learn' as const, entry })), ...shuffle([...fresh, ...due]).map((entry) => ({ kind: 'recall' as const, entry }))];
}

export function TodayScreen({ data, reload, keepReview }: SectionProps) {
  const uid = user.value!.id;
  const day = today();
  const { plan, goal } = useMemo(() => planFor(data, uid, day), [data, uid, day]);
  const [cards, setCards] = useState<CardItem[]>(() => buildSession(plan.newToday, plan.dueToday));
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [mine, setMine] = useState<Map<string, Review>>(() => new Map(data.reviews.filter((r) => r.user_id === uid).map((r) => [r.entry_id, r])));
  const [stats, setStats] = useState({ learned: 0, reviewed: 0, again: 0 });
  const base = `#/s/${data.space.id}`;

  const card = cards[index];
  const finished = index >= cards.length;

  const grade = (g: Grade) => {
    if (!card) return;
    const prev = mine.get(card.entry.id);
    const next = prev ? schedule(prev, g, day) : firstReview(uid, card.entry.id, data.space.id, day, g);
    const m = new Map(mine);
    m.set(card.entry.id, next);
    setMine(m);
    api.saveReview(next).catch((e) => showToast(`Couldn’t save progress: ${errorText(e)}`));
    keepReview(next);
    setStats((s) => ({ learned: s.learned + (prev ? 0 : 1), reviewed: s.reviewed + 1, again: s.again + (g === 'again' ? 1 : 0) }));
    // Missed words come back at the end of today's session.
    if (g === 'again') setCards((c) => [...c, { kind: 'recall', entry: card.entry }]);
    setRevealed(false);
    setIndex((i) => i + 1);
  };

  const more = (entries: Entry[]) => {
    setCards(buildSession(entries, []));
    setIndex(0);
    setRevealed(false);
  };

  if (cards.length === 0 || finished) {
    const extra = extraNew(plan, 3).filter((e) => !mine.has(e.id));
    const started = data.entries.filter((e) => e.status === 'published' && mine.has(e.id));
    return (
      <div class="stack">
        {finished && cards.length > 0 ? (
          <Card class="center" data-testid="session-done">
            <div class="big-emoji">🎉</div>
            <h2>Done for today</h2>
            <p>
              {stats.learned > 0 && `${stats.learned} new ${stats.learned === 1 ? 'word' : 'words'} · `}
              {stats.reviewed} answers{stats.again > 0 && ` · ${stats.again} to try again next time`}
            </p>
            {goal && <p class="muted">Goal: {goal.title} · {STATUS_LABEL[plan.status]}</p>}
          </Card>
        ) : (
          <Empty icon={plan.isStudyDay ? '✅' : '🌙'} title={plan.isStudyDay ? 'Nothing due right now' : 'Rest day'}>
            <p>
              {plan.waitingForTeacher > 0
                ? `Your next ${plan.waitingForTeacher === 1 ? 'word hasn’t' : `${plan.waitingForTeacher} words haven’t`} been recorded yet. Your teacher can see what to record next.`
                : 'Come back tomorrow for your next words, or practise a little extra.'}
            </p>
          </Empty>
        )}
        <div class="actions-col">
          {extra.length > 0 && (
            <button class="btn btn-primary" onClick={() => more(extra)} data-testid="learn-more">
              Learn {extra.length} more
            </button>
          )}
          {started.length >= 1 && (
            <button
              class="btn"
              onClick={() => {
                setCards(shuffle(started).slice(0, 10).map((entry) => ({ kind: 'recall', entry })));
                setIndex(0);
                setRevealed(false);
              }}
            >
              Practise words I know
            </button>
          )}
          {data.entries.some((e) => e.status === 'published' && e.audio_path) && (
            <a class="btn" href={`${base}/lesson`}>
              🎧 Audio lesson (hands-free)
            </a>
          )}
          {data.entries.filter((e) => e.status === 'published').length >= 4 && (
            <a class="btn" href={`${base}/quiz`}>
              Take a quiz
            </a>
          )}
          <a class="btn btn-ghost" href={base} onClick={reload}>
            Back
          </a>
        </div>
      </div>
    );
  }

  const e = card!.entry;
  const total = cards.length;
  return (
    <div class="stack">
      <Progress value={(index / total) * 100} label="Session progress" />
      <p class="small muted center">
        Card {index + 1} of {total}
      </p>
      {card!.kind === 'learn' ? (
        <Card class="flash" data-testid="learn-card">
          <span class="badge badge-accent">New word</span>
          <p class="flash-meaning">{e.meaning}</p>
          {e.text && <p class="flash-text" lang="">{e.text}</p>}
          {e.romanization && <p class="flash-roman">{e.romanization}</p>}
          <PlayButton path={e.audio_path} big autoPlay label="Listen" />
          {e.notes && <p class="flash-notes">{e.notes}</p>}
          <p class="small muted">Listen, then say it out loud a couple of times.</p>
          <button class="btn btn-primary btn-block" onClick={() => setIndex((i) => i + 1)} data-testid="got-it">
            Next →
          </button>
        </Card>
      ) : (
        <Card class="flash" data-testid="recall-card">
          <span class="small muted">How do you say…</span>
          <p class="flash-meaning">{e.meaning}</p>
          {!revealed ? (
            <>
              <p class="small muted">Say it out loud, then check.</p>
              <button class="btn btn-primary btn-block" onClick={() => setRevealed(true)} data-testid="show-answer">
                Show answer
              </button>
            </>
          ) : (
            <>
              {e.text && <p class="flash-text">{e.text}</p>}
              {e.romanization && <p class="flash-roman">{e.romanization}</p>}
              <PlayButton path={e.audio_path} big autoPlay label="Listen" />
              {e.notes && <p class="flash-notes">{e.notes}</p>}
              <p class="small muted">Did you know it?</p>
              <div class="grade-row" role="group" aria-label="Did you know it?">
                <button class="btn grade-again" onClick={() => grade('again')} data-testid="grade-again">
                  Didn’t know
                </button>
                <button class="btn grade-good" onClick={() => grade('good')} data-testid="grade-good">
                  Knew it
                </button>
                <button class="btn grade-easy" onClick={() => grade('easy')} data-testid="grade-easy">
                  Easy
                </button>
              </div>
            </>
          )}
        </Card>
      )}
    </div>
  );
}
