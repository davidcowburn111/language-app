import { describe, expect, it } from 'vitest';
import { LEARN_LEAD_DAYS, firstReview, isLearned, schedule } from '../../src/domain/srs';

describe('spaced repetition', () => {
  it('moves up a box on each right answer, with growing gaps', () => {
    let r = firstReview('S', 'e1', 'L', '2026-03-01', 'good');
    expect(r).toMatchObject({ box: 1, due_on: '2026-03-02', first_seen: '2026-03-01' });
    r = schedule(r, 'good', '2026-03-02');
    expect(r).toMatchObject({ box: 2, due_on: '2026-03-05' });
    expect(isLearned(r)).toBe(false);
    r = schedule(r, 'good', '2026-03-05');
    expect(r.box).toBe(3);
    expect(isLearned(r)).toBe(true);
    // first practice on day 0, learned on day 4 = LEARN_LEAD_DAYS
    expect(LEARN_LEAD_DAYS).toBe(4);
  });

  it('a miss goes back to box 1 and counts a lapse', () => {
    const r = schedule({ user_id: 'S', entry_id: 'e', language_id: 'L', box: 3, due_on: '2026-03-08', first_seen: '2026-03-01', reps: 3, lapses: 0 }, 'again', '2026-03-08');
    expect(r).toMatchObject({ box: 1, due_on: '2026-03-08', lapses: 1, reps: 4 });
  });

  it('"again" on a brand-new word keeps it in today’s session', () => {
    const r = firstReview('S', 'e1', 'L', '2026-03-01', 'again');
    expect(r).toMatchObject({ box: 0, due_on: '2026-03-01' });
  });

  it('easy skips a box', () => {
    const r = firstReview('S', 'e1', 'L', '2026-03-01', 'easy');
    expect(r).toMatchObject({ box: 2, due_on: '2026-03-04' });
  });
});
