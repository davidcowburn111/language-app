/**
 * Hands-free audio lessons, built on graduated-interval recall (Paul Pimsleur, "A Memory Schedule",
 * 1967): a new phrase is heard, repeated, then recalled after about 5 seconds, 25 seconds, 2 minutes and
 * 10 minutes, then on later days (the spaced repetition in srs.ts takes over). Recall uses
 * anticipation: the learner is asked to say it first, then hears the right answer. Phrases they already
 * know fill the gaps, some as "what does this mean?" listening checks. Pure and unit tested.
 */

/** Seconds of other material between one recall of a new phrase and the next (each gap ~5× longer). */
export const RECALL_GAPS = [5, 25, 120, 600] as const;

export type StepKind =
  | 'intro' // here's how you say X: listen, repeat, listen, repeat
  | 'recall' // how do you say X? (pause to answer) then the answer, then repeat
  | 'listen'; // what does this mean? (play) … it means X

export interface LessonItem {
  id: string;
  isNew: boolean;
  /** Length of the recording in seconds (an estimate is fine). */
  seconds: number;
}

export interface LessonStep {
  kind: StepKind;
  id: string;
  /** Estimated seconds from the start of the lesson. */
  at: number;
  /** The last time this item comes up in this lesson. */
  last: boolean;
}

export interface Lesson {
  steps: LessonStep[];
  /** Estimated length in seconds. */
  seconds: number;
  newIds: string[];
  reviewIds: string[];
}

/** Pause for repeating after hearing something. */
export const repeatPause = (s: number) => Math.max(2.5, s * 1.5 + 1.2);
/** Pause for thinking of the answer and saying it. */
export const answerPause = (s: number) => Math.min(12, Math.max(4, s * 1.5 + 3));

/** Rough length of each kind of step, used to plan the lesson. */
export function stepSeconds(kind: StepKind, s: number): number {
  if (kind === 'intro') return 3 + 2 * s + 2 * repeatPause(s);
  if (kind === 'recall') return 2.5 + answerPause(s) + s + repeatPause(s);
  return 2 + s + 3 + 2.5;
}

/** New phrases per lesson length: about one every three or four minutes, like a classic audio course. */
export function newPerLesson(minutes: number): number {
  return minutes <= 10 ? 3 : minutes <= 20 ? 5 : 8;
}

interface Pending {
  id: string;
  due: number;
  /** Which recall this is (index into RECALL_GAPS). */
  stage: number;
  /** When this phrase last came up, and the wait before that: each wait must be longer than the last. */
  lastAt: number;
  lastGap: number;
}

/** The earliest a recall can come so its wait is longer than the previous one. */
const minDue = (p: Pending) => p.lastAt + p.lastGap + 1;

export function buildLesson(newItems: LessonItem[], reviewItems: LessonItem[], minutes: number): Lesson {
  const target = minutes * 60;
  const byId = new Map([...newItems, ...reviewItems].map((i) => [i.id, i]));
  const steps: LessonStep[] = [];
  const pending: Pending[] = [];
  const fresh = [...newItems];
  const reviews = [...reviewItems];
  // Spread introductions over the first ~60% so even the last one gets its later recalls in.
  const introEvery = fresh.length ? Math.max(45, (target * 0.6) / fresh.length) : 0;
  let nextIntro = 0;
  let reviewCount = 0;
  let t = 0;
  // Phrases already heard in this lesson, for short listening checks while waiting for a recall.
  const heard: string[] = [];
  let recycled = 0;

  const add = (kind: StepKind, id: string) => {
    steps.push({ kind, id, at: Math.round(t), last: false });
    t += stepSeconds(kind, byId.get(id)!.seconds);
  };
  // Each recall schedules the next one, a longer gap later, if it still fits in the lesson.
  const recall = (p: Pending) => {
    const start = t;
    add('recall', p.id);
    const gap = RECALL_GAPS[p.stage + 1];
    const next: Pending = { id: p.id, due: t + (gap ?? 0), stage: p.stage + 1, lastAt: start, lastGap: start - p.lastAt };
    next.due = Math.max(next.due, minDue(next));
    if (gap !== undefined && next.due < target * 1.15) pending.push(next);
  };

  for (let guard = 0; guard < 2000; guard++) {
    pending.sort((a, b) => a.due - b.due);
    const due = pending[0] && pending[0].due <= t ? pending.shift()! : null;
    if (due) {
      recall(due);
      continue;
    }
    if (fresh.length && t >= nextIntro && t < target * 0.75) {
      const item = fresh.shift()!;
      const start = t;
      add('intro', item.id);
      pending.push({ id: item.id, due: t + RECALL_GAPS[0], stage: 0, lastAt: start, lastGap: 0 });
      heard.push(item.id);
      nextIntro = t + introEvery - stepSeconds('intro', item.seconds);
      continue;
    }
    if (reviews.length && t < target) {
      const item = reviews.shift()!;
      // Mostly "say it", sometimes "what does it mean?" for listening.
      add(reviewCount++ % 3 === 2 ? 'listen' : 'recall', item.id);
      heard.push(item.id);
      continue;
    }
    if (fresh.length && t < target * 0.75) {
      // Nothing else to do yet: introduce the next phrase a little early rather than sit in silence.
      nextIntro = t;
      continue;
    }
    if (pending.length) {
      // Nothing else to fill the time with: bring the next recall forward, but keep each wait longer
      // than the last by first playing a few quick listening checks of phrases already heard.
      pending.sort((a, b) => minDue(a) - minDue(b));
      const next = pending[0]!;
      const others = heard.filter((id) => id !== next.id);
      if (minDue(next) > t && others.length && recycled < 40) {
        add('listen', others[recycled++ % others.length]!);
        continue;
      }
      // With nothing at all to put in between, stop rather than rattle off the same phrase again.
      if (minDue(next) > t && next.stage > 0) break;
      recall(pending.shift()!);
      continue;
    }
    break;
  }

  const seen = new Set<string>();
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i]!;
    if (!seen.has(s.id)) {
      s.last = true;
      seen.add(s.id);
    }
  }
  const used = new Set(steps.map((s) => s.id));
  return {
    steps,
    seconds: Math.round(t),
    newIds: newItems.filter((i) => used.has(i.id)).map((i) => i.id),
    reviewIds: reviewItems.filter((i) => used.has(i.id)).map((i) => i.id),
  };
}

/** Default recording length before we've measured it. */
export const guessSeconds = (kind: 'word' | 'phrase' | 'sentence') => (kind === 'word' ? 1.5 : kind === 'phrase' ? 2.5 : 3.5);
