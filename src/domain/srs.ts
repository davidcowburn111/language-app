/**
 * Spaced repetition with Leitner boxes. Each correct answer moves a word to the next box, which comes
 * back after a longer gap; a miss sends it back to box 1. A word counts as *learned* once it reaches
 * LEARNED_BOX (remembered correctly three times, spread over several days).
 */
import type { Review } from '../api/types';
import { addDays } from './dates';

/** Days until the next review after landing in each box (index = box). */
export const INTERVALS = [0, 1, 3, 7, 16, 35] as const;
export const MAX_BOX = INTERVALS.length - 1;
export const LEARNED_BOX = 3;

/** Days from first practice until a word can count as learned if every answer is right (1 + 3). */
export const LEARN_LEAD_DAYS = INTERVALS[1] + INTERVALS[2];

export type Grade = 'again' | 'good' | 'easy';

export function isLearned(r: Pick<Review, 'box'> | undefined): boolean {
  return !!r && r.box >= LEARNED_BOX;
}

export function isDue(r: Pick<Review, 'due_on'>, today: string): boolean {
  return r.due_on <= today;
}

/** A word practised for the first time today. */
export function firstReview(userId: string, entryId: string, languageId: string, today: string, grade: Grade): Review {
  const base: Review = { user_id: userId, entry_id: entryId, language_id: languageId, box: 0, due_on: today, first_seen: today, reps: 0, lapses: 0 };
  return grade === 'again' ? { ...base, box: 0, due_on: today, reps: 1 } : schedule(base, grade, today);
}

/** The next state after answering. "Again" keeps the word in today's session until it's right. */
export function schedule(prev: Review, grade: Grade, today: string): Review {
  if (grade === 'again') {
    return { ...prev, box: prev.box > 0 ? 1 : 0, due_on: today, reps: prev.reps + 1, lapses: prev.lapses + (prev.box >= 1 ? 1 : 0) };
  }
  // Answering a word that isn't due yet (extra practice) never pushes it further than a normal step.
  const step = grade === 'easy' ? 2 : 1;
  const box = Math.min(MAX_BOX, Math.max(1, prev.box + step));
  return { ...prev, box, due_on: addDays(today, INTERVALS[box]!), reps: prev.reps + 1 };
}
