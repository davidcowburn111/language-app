/**
 * Hands-free audio lessons: the app reads each prompt aloud, gives the learner time to say the answer,
 * then plays the teacher's recording. New phrases come back at growing intervals within the lesson
 * (see domain/audioLesson.ts) and progress is saved to the same spaced repetition as Practice.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../../api';
import type { Entry, Review } from '../../api/types';
import { playToEnd, stop } from '../../audio/player';
import { canSpeak, speak, speechLang, stopSpeaking } from '../../audio/speech';
import { answerPause, buildLesson, guessSeconds, newPerLesson, repeatPause, type Lesson, type LessonStep } from '../../domain/audioLesson';
import { today } from '../../domain/dates';
import { extraNew } from '../../domain/plan';
import { firstReview, schedule, type Grade } from '../../domain/srs';
import { errorText, showToast, user } from '../../state';
import { Card, Empty, Progress } from '../components/common';
import { PlayButton } from '../components/Audio';
import { planFor } from './model';
import type { SectionProps } from './SpaceScreen';

const MINUTES_KEY = 'langapp.lessonMinutes';
const PACE_KEY = 'langapp.lessonPace';
const SHOW_TEXT_KEY = 'langapp.lessonShowText';
const CLIP_SECONDS_KEY = 'langapp.clipSeconds';

const PACES: [number, string][] = [
  [0.75, 'More time'],
  [1, 'Normal'],
  [1.4, 'Less time'],
];

function readNumber(key: string, fallback: number): number {
  const n = Number(localStorage.getItem(key));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Measured recording lengths, so the next lesson plans its pauses better. */
function clipSeconds(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(CLIP_SECONDS_KEY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}
function rememberClip(path: string, seconds: number) {
  if (!(seconds > 0)) return;
  const all = clipSeconds();
  all[path] = Math.round(seconds * 10) / 10;
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete all[k];
  localStorage.setItem(CLIP_SECONDS_KEY, JSON.stringify(all));
}

const RECALL_LINES = ['How do you say', 'Do you remember how to say', 'Try saying', 'Now say'];
const INTRO_LINES = ['Here’s how you say', 'Listen: this is how you say', 'Here’s a new one:'];

interface Material {
  newItems: Entry[];
  reviewItems: Entry[];
  dueIds: Set<string>;
  mine: Map<string, Review>;
}

function pickMaterial(props: SectionProps, uid: string, day: string, minutes: number): Material {
  const { data } = props;
  const { plan } = planFor(data, uid, day);
  const mine = new Map(data.reviews.filter((r) => r.user_id === uid).map((r) => [r.entry_id, r]));
  const hasAudio = (e: Entry) => !!e.audio_path;
  const seen = new Set<string>();
  const newItems = [...plan.newToday, ...extraNew(plan, 30)]
    .filter((e) => hasAudio(e) && !mine.has(e.id) && !seen.has(e.id) && seen.add(e.id))
    .slice(0, newPerLesson(minutes));
  const due = plan.dueToday.filter(hasAudio);
  const dueIds = new Set(due.map((e) => e.id));
  // Then phrases already started, weakest first, to fill the gaps between recalls.
  const started = data.entries
    .filter((e) => e.status === 'published' && hasAudio(e) && mine.has(e.id) && !dueIds.has(e.id))
    .sort((a, b) => mine.get(a.id)!.box - mine.get(b.id)!.box || mine.get(a.id)!.due_on.localeCompare(mine.get(b.id)!.due_on));
  return { newItems, reviewItems: [...due, ...started], dueIds, mine };
}

function makeLesson(m: Material, minutes: number): Lesson {
  const known = clipSeconds();
  const item = (isNew: boolean) => (e: Entry) => ({ id: e.id, isNew, seconds: known[e.audio_path!] ?? guessSeconds(e.kind) });
  return buildLesson(m.newItems.map(item(true)), m.reviewItems.map(item(false)), minutes);
}

export function LessonScreen(props: SectionProps) {
  const { data } = props;
  const uid = user.value!.id;
  const day = today();
  const [minutes, setMinutes] = useState(() => {
    const m = readNumber(MINUTES_KEY, 20);
    return [10, 20, 30].includes(m) ? m : 20;
  });
  const [pace, setPace] = useState(() => readNumber(PACE_KEY, 1));
  const [showText, setShowText] = useState(() => localStorage.getItem(SHOW_TEXT_KEY) === '1');
  const [started, setStarted] = useState<{ material: Material; lesson: Lesson } | null>(null);
  const material = useMemo(() => pickMaterial(props, uid, day, minutes), [data, uid, day, minutes]);
  const lesson = useMemo(() => makeLesson(material, minutes), [material, minutes]);
  const base = `#/s/${data.space.id}`;

  if (started) return <LessonRunner {...props} material={started.material} lesson={started.lesson} pace={pace} showText={showText} setShowText={setShowText} />;

  const total = material.newItems.length + material.reviewItems.length;
  if (total === 0)
    return (
      <Empty icon="🎧" title="No recordings to learn from yet">
        <p>Audio lessons use the recordings in this space. Once some words are recorded, you can learn them hands-free here.</p>
        <a class="btn" href={base}>
          Back
        </a>
      </Empty>
    );

  const estimate = Math.max(1, Math.round(lesson.seconds / pace / 60));
  return (
    <div class="stack">
      <Card>
        <h2 class="card-title">🎧 Audio lesson</h2>
        <p>
          Hands-free: you’ll hear a prompt, say the answer out loud, then hear how it’s really said. New phrases come back after a few seconds, then a little
          later, then later still, so they stick without flashcards.
        </p>
        <p class="small muted">Headphones help. Keep the screen on; the lesson keeps it awake while it plays.</p>
      </Card>
      <Card class="stack-sm">
        <span class="field-label">Length</span>
        <div class="chips" role="radiogroup" aria-label="Lesson length">
          {[10, 20, 30].map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={minutes === m}
              class={`chip ${minutes === m ? 'on' : ''}`}
              onClick={() => {
                setMinutes(m);
                localStorage.setItem(MINUTES_KEY, String(m));
              }}
            >
              {m} min
            </button>
          ))}
        </div>
        <span class="field-label">Time to answer</span>
        <div class="chips" role="radiogroup" aria-label="Time to answer">
          {PACES.map(([p, label]) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={pace === p}
              class={`chip ${pace === p ? 'on' : ''}`}
              onClick={() => {
                setPace(p);
                localStorage.setItem(PACE_KEY, String(p));
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <label class="check-row">
          <input
            type="checkbox"
            checked={showText}
            onChange={(e) => {
              setShowText(e.currentTarget.checked);
              localStorage.setItem(SHOW_TEXT_KEY, e.currentTarget.checked ? '1' : '0');
            }}
          />
          <span>Show how words are written (off = audio only, like a real conversation)</span>
        </label>
      </Card>
      <p class="center muted" data-testid="lesson-preview">
        {lesson.newIds.length > 0 && `${lesson.newIds.length} new ${lesson.newIds.length === 1 ? 'phrase' : 'phrases'} · `}
        {lesson.reviewIds.length > 0 && `${lesson.reviewIds.length} to practise · `}
        about {estimate} min
        {lesson.seconds < minutes * 60 * 0.7 && ' (shorter: there isn’t enough recorded yet)'}
      </p>
      <button class="btn btn-primary btn-block" onClick={() => setStarted({ material, lesson })} data-testid="start-lesson">
        ▶ Start lesson
      </button>
      <a class="btn btn-ghost" href={base}>
        Back
      </a>
    </div>
  );
}

type Phase =
  | { kind: 'narrator'; text: string }
  | { kind: 'audio'; label: string }
  | { kind: 'wait'; label: string; seconds: number; key: number };

interface Track {
  checks: number;
  missedLast: boolean;
  missedAny: boolean;
  saved: boolean;
}

type Action = 'skip' | 'repeat' | 'pause' | 'end' | null;

function LessonRunner({
  data,
  reload,
  keepReview,
  material,
  lesson,
  pace,
  showText,
  setShowText,
}: SectionProps & { material: Material; lesson: Lesson; pace: number; showText: boolean; setShowText: (b: boolean) => void }) {
  const uid = user.value!.id;
  const day = today();
  const space = data.space;
  const lang = speechLang(space.explain_in);
  const byId = useMemo(() => new Map([...material.newItems, ...material.reviewItems].map((e) => [e.id, e])), [material]);
  const newIds = useMemo(() => new Set(material.newItems.map((e) => e.id)), [material]);

  const steps = useRef<LessonStep[]>([...lesson.steps]);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>({ kind: 'narrator', text: '' });
  const [paused, setPaused] = useState(false);
  const [done, setDone] = useState(false);
  const [missedNow, setMissedNow] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const ctl = useRef({ gen: 0, action: null as Action, paused: false, wake: [] as (() => void)[], missed: false });
  const track = useRef(new Map<string, Track>());
  const reviews = useRef(new Map(material.mine));
  const wakeLock = useRef<{ release: () => Promise<void> } | null>(null);
  const releaseWakeLock = () => {
    void wakeLock.current?.release().catch(() => undefined);
    wakeLock.current = null;
  };

  const interrupt = (action: Action) => {
    ctl.current.action = action;
    ctl.current.gen++;
    stop();
    stopSpeaking();
    for (const w of ctl.current.wake.splice(0)) w();
  };

  const save = (id: string) => {
    const t = track.current.get(id);
    if (!t || t.saved || t.checks === 0) return;
    const prev = reviews.current.get(id);
    const grade: Grade = t.missedLast ? 'again' : 'good';
    let next: Review | null = null;
    if (newIds.has(id) && !prev) next = firstReview(uid, id, space.id, day, grade);
    else if (prev && material.dueIds.has(id)) next = schedule(prev, grade, day);
    // Phrases that weren't due only change if they were missed (they come back sooner).
    else if (prev && t.missedAny) next = schedule(prev, 'again', day);
    t.saved = true;
    if (!next) return;
    reviews.current.set(id, next);
    api.saveReview(next).catch((e) => showToast(`Couldn’t save progress: ${errorText(e)}`));
    keepReview(next);
  };

  useEffect(() => {
    let alive = true;
    let finished = false;
    const screenLock = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    const keepAwake = () => {
      if (screenLock && document.visibilityState === 'visible' && alive && !finished)
        screenLock
          .request('screen')
          .then((l) => (wakeLock.current = l))
          .catch(() => undefined);
    };
    keepAwake();
    document.addEventListener('visibilitychange', keepAwake);

    // Headset and lock-screen play/pause buttons.
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: 'Audio lesson', artist: space.name });
      navigator.mediaSession.setActionHandler('pause', () => pauseNow());
      navigator.mediaSession.setActionHandler('play', () => resumeNow());
    } catch {
      /* not supported */
    }

    const c = ctl.current;
    const wait = (seconds: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, (seconds * 1000) / pace);
        c.wake.push(() => {
          clearTimeout(t);
          resolve();
        });
      });
    const say = async (framing: string, meaning?: string) => {
      setPhase({ kind: 'narrator', text: meaning ? `${framing} “${meaning}”` : framing });
      if (meaning && lang !== 'en-US') {
        await speak(framing, { pace });
        await speak(meaning, { lang, pace });
      } else await speak(meaning ? `${framing}: ${meaning}` : framing, { lang: 'en-US', pace });
    };
    const playClip = async (e: Entry, label: string) => {
      setPhase({ kind: 'audio', label });
      const s = await playToEnd(e.audio_path!);
      rememberClip(e.audio_path!, s);
      return s || 2;
    };
    let waitKey = 0;
    const pauseFor = async (label: string, seconds: number) => {
      setPhase({ kind: 'wait', label, seconds: seconds / pace, key: ++waitKey });
      await wait(seconds);
    };

    const runStep = async (step: LessonStep, n: number, gen: number): Promise<boolean> => {
      const e = byId.get(step.id)!;
      const live = () => alive && c.gen === gen;
      const seq: (() => Promise<unknown>)[] = [];
      let secs = 2;
      if (step.kind === 'intro') {
        setRevealed(true);
        seq.push(
          () => say(INTRO_LINES[n % INTRO_LINES.length]!, e.meaning),
          async () => (secs = await playClip(e, 'Listen')),
          () => pauseFor('Say it out loud', repeatPause(secs)),
          () => say('Once more.'),
          () => playClip(e, 'Listen'),
          () => pauseFor('Say it again', repeatPause(secs)),
        );
      } else if (step.kind === 'recall') {
        setRevealed(false);
        secs = clipSeconds()[e.audio_path!] ?? guessSeconds(e.kind);
        seq.push(
          () => say(RECALL_LINES[n % RECALL_LINES.length]!, e.meaning),
          () => pauseFor('Your turn: say it', answerPause(secs)),
          async () => {
            setRevealed(true);
            secs = await playClip(e, 'Listen and check');
          },
          () => pauseFor('Repeat it', repeatPause(secs)),
        );
      } else {
        setRevealed(false);
        seq.push(
          () => say('What does this mean?'),
          async () => (secs = await playClip(e, 'What does it mean?')),
          () => pauseFor('Think of the meaning', 3),
          async () => {
            setRevealed(true);
            await say('It means', e.meaning);
          },
          () => pauseFor('', 1.2),
        );
      }
      for (const part of seq) {
        if (!live()) return false;
        await part();
      }
      return live();
    };

    const finishStep = (i: number, completed: boolean) => {
      const step = steps.current[i]!;
      const t = track.current.get(step.id) ?? { checks: 0, missedLast: false, missedAny: false, saved: false };
      track.current.set(step.id, t);
      if (completed && step.kind !== 'intro') {
        t.checks++;
        t.missedLast = c.missed;
      }
      c.missed = false;
      setMissedNow(false);
      if (!steps.current.slice(i + 1).some((s) => s.id === step.id)) save(step.id);
    };

    const main = async () => {
      const nNew = lesson.newIds.length;
      await say(
        `Welcome to your lesson in ${space.name}. ` +
          (nNew ? `You’ll learn ${nNew} new ${nNew === 1 ? 'phrase' : 'phrases'} and practise ones you know. ` : 'You’ll practise phrases you know. ') +
          'When you’re asked, say the answer out loud before you hear it.',
      );
      let i = 0;
      while (alive && i < steps.current.length) {
        if (c.paused) await new Promise<void>((r) => c.wake.push(r));
        if (!alive || c.action === 'end') break;
        if (c.paused) continue;
        c.action = null;
        const gen = c.gen;
        setIndex(i);
        const ok = await runStep(steps.current[i]!, i, gen);
        const action = c.action as Action;
        if (!alive || action === 'end') break;
        if (ok || action === 'skip') {
          finishStep(i, ok);
          i++;
        }
        // 'repeat' and 'pause' replay the same step.
      }
      for (const id of track.current.keys()) save(id);
      if (alive && c.action !== 'end') await say('That’s the end of this lesson. Well done!');
      finished = true;
      releaseWakeLock();
      if (alive) setDone(true);
    };
    void main();

    return () => {
      alive = false;
      interrupt('end');
      document.removeEventListener('visibilitychange', keepAwake);
      releaseWakeLock();
      try {
        navigator.mediaSession.setActionHandler('pause', null);
        navigator.mediaSession.setActionHandler('play', null);
      } catch {
        /* not supported */
      }
    };
  }, []);

  const pauseNow = () => {
    ctl.current.paused = true;
    setPaused(true);
    interrupt('pause');
  };
  const resumeNow = () => {
    ctl.current.paused = false;
    setPaused(false);
    for (const w of ctl.current.wake.splice(0)) w();
  };
  const missed = () => {
    const step = steps.current[index];
    if (!step || ctl.current.missed) return;
    ctl.current.missed = true;
    setMissedNow(true);
    const t = track.current.get(step.id) ?? { checks: 0, missedLast: false, missedAny: false, saved: false };
    t.missedAny = true;
    track.current.set(step.id, t);
    // Bring it back a few phrases later (unless it's already coming up soon).
    const soon = steps.current.slice(index + 1, index + 4).some((s) => s.id === step.id);
    if (!soon) steps.current.splice(Math.min(steps.current.length, index + 4), 0, { kind: 'recall', id: step.id, at: step.at, last: false });
  };

  const endNow = () => {
    interrupt('end');
    for (const id of track.current.keys()) save(id);
    releaseWakeLock();
    setDone(true);
  };

  const base = `#/s/${space.id}`;
  if (done) {
    const checked = [...track.current].filter(([, t]) => t.checks > 0);
    const learnedIds = lesson.newIds.filter((id) => track.current.get(id)?.checks);
    const stats = {
      learned: checked.filter(([id, t]) => newIds.has(id) && !t.missedLast).length,
      practised: checked.filter(([id]) => !newIds.has(id)).length,
      missed: checked.filter(([, t]) => t.missedAny).length,
    };
    return (
      <div class="stack">
        <Card class="center" data-testid="lesson-done">
          <div class="big-emoji">🎧</div>
          <h2>Lesson complete</h2>
          <p>
            {stats.learned > 0 && `${stats.learned} new ${stats.learned === 1 ? 'phrase' : 'phrases'} · `}
            {stats.practised} practised{stats.missed > 0 && ` · ${stats.missed} to go over again`}
          </p>
          <p class="small muted">
            {learnedIds.length > 0 ? 'New phrases come back in Practice tomorrow, then at longer and longer gaps.' : stats.missed > 0 ? 'The ones you missed come back in Practice sooner.' : 'Nicely done.'}
          </p>
        </Card>
        {learnedIds.length > 0 && (
          <Card>
            <h2 class="card-title">New in this lesson</h2>
            <ul class="list lesson-recap">
              {learnedIds.map((id) => {
                const e = byId.get(id)!;
                return (
                  <li key={id} class="row lesson-recap-row">
                    <PlayButton path={e.audio_path} />
                    <div class="lesson-recap-text">
                      <div>{e.meaning}</div>
                      {(e.text || e.romanization) && <div class="small muted">{[e.text, e.romanization].filter(Boolean).join(' · ')}</div>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
        <a class="btn btn-primary" href={base} onClick={reload}>
          Done
        </a>
      </div>
    );
  }

  const step = steps.current[index];
  const e = step ? byId.get(step.id) : undefined;
  const label = phase.kind === 'narrator' ? (step ? (step.kind === 'intro' ? 'New phrase' : step.kind === 'listen' ? 'Listening' : 'Remember') : 'Getting ready') : phase.label;
  return (
    <div class="stack lesson" data-testid="lesson-running">
      <Progress value={(index / Math.max(1, steps.current.length)) * 100} label="Lesson progress" />
      <Card class="flash lesson-card">
        <span class={`badge ${step?.kind === 'intro' ? 'badge-accent' : ''}`} data-testid="lesson-phase">
          {paused ? 'Paused' : label || ' '}
        </span>
        {phase.kind === 'narrator' && (!step || !canSpeak.value) && <p class="lesson-narration">{phase.text}</p>}
        {e && (step!.kind !== 'listen' || revealed) && <p class="flash-meaning">{e.meaning}</p>}
        {e && revealed && showText && (
          <>
            {e.text && <p class="flash-text">{e.text}</p>}
            {e.romanization && <p class="flash-roman">{e.romanization}</p>}
          </>
        )}
        <div class={`lesson-signal ${phase.kind}`} aria-hidden="true">
          {phase.kind === 'audio' ? '🔊' : phase.kind === 'wait' ? '🗣️' : '💬'}
        </div>
        {phase.kind === 'wait' && !paused && (
          <div class="lesson-timer" aria-hidden="true">
            <div key={phase.key} class="lesson-timer-fill" style={{ animationDuration: `${phase.seconds}s` }} />
          </div>
        )}
        {!canSpeak.value && <p class="small muted">No voice is available on this device, so prompts are shown instead of read aloud.</p>}
      </Card>
      <div class="lesson-controls">
        <button class="btn" onClick={() => interrupt('repeat')} disabled={paused || !step} aria-label="Repeat this phrase">
          ↺ Repeat
        </button>
        {paused ? (
          <button class="btn btn-primary" onClick={resumeNow} data-testid="lesson-resume">
            ▶ Resume
          </button>
        ) : (
          <button class="btn btn-primary" onClick={pauseNow} data-testid="lesson-pause">
            ❚❚ Pause
          </button>
        )}
        <button class="btn" onClick={() => interrupt('skip')} disabled={paused || !step} data-testid="lesson-skip" aria-label="Skip to the next phrase">
          Skip ⏭
        </button>
      </div>
      <div class="lesson-controls">
        <button class="btn btn-ghost" onClick={missed} disabled={!step || step.kind === 'intro' || missedNow} data-testid="lesson-missed">
          {missedNow ? 'It’ll come back soon ✓' : '✗ I missed that one'}
        </button>
        <label class="check-row small">
          <input
            type="checkbox"
            checked={showText}
            onChange={(ev) => {
              setShowText(ev.currentTarget.checked);
              localStorage.setItem(SHOW_TEXT_KEY, ev.currentTarget.checked ? '1' : '0');
            }}
          />
          <span>Show writing</span>
        </label>
      </div>
      <button class="btn btn-ghost" onClick={endNow} data-testid="lesson-end">
        End lesson
      </button>
      <p class="small muted center">
        Step {Math.min(index + 1, steps.current.length)} of {steps.current.length}
      </p>
    </div>
  );
}
