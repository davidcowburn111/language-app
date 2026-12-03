import { describe, expect, it } from 'vitest';
import { RECALL_GAPS, buildLesson, newPerLesson, type LessonItem } from '../../src/domain/audioLesson';

const items = (n: number, isNew: boolean, prefix = isNew ? 'n' : 'r'): LessonItem[] => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i}`, isNew, seconds: 2 }));

describe('audio lessons', () => {
  it('introduces each new phrase once, then recalls it at growing intervals', () => {
    const lesson = buildLesson(items(5, true), items(20, false), 20);
    for (const id of lesson.newIds) {
      const mine = lesson.steps.filter((s) => s.id === id);
      expect(mine[0]!.kind).toBe('intro');
      expect(mine.filter((s) => s.kind === 'intro')).toHaveLength(1);
      const recalls = mine.filter((s) => s.kind === 'recall');
      expect(recalls.length).toBeGreaterThanOrEqual(3);
      const gaps = recalls.map((s, i) => s.at - (i === 0 ? mine[0]!.at : recalls[i - 1]!.at));
      // Each wait is longer than the one before (graduated interval recall).
      for (let i = 1; i < gaps.length; i++) expect(gaps[i]!).toBeGreaterThan(gaps[i - 1]!);
      // The first recall comes soon after hearing it.
      expect(recalls[0]!.at - mine[0]!.at).toBeLessThan(RECALL_GAPS[1] + 30);
    }
  });

  it('fills the time with phrases already learned and ends near the chosen length', () => {
    const lesson = buildLesson(items(5, true), items(80, false), 20);
    expect(lesson.reviewIds.length).toBeGreaterThan(5);
    expect(lesson.steps.some((s) => s.kind === 'listen')).toBe(true);
    expect(lesson.seconds).toBeGreaterThan(15 * 60);
    expect(lesson.seconds).toBeLessThan(25 * 60);
  });

  it('marks the last time each phrase comes up (when progress is saved)', () => {
    const lesson = buildLesson(items(3, true), items(6, false), 10);
    const ids = new Set(lesson.steps.map((s) => s.id));
    for (const id of ids) {
      const mine = lesson.steps.filter((s) => s.id === id);
      expect(mine.filter((s) => s.last)).toHaveLength(1);
      expect(mine[mine.length - 1]!.last).toBe(true);
    }
  });

  it('ends early rather than padding when there is little material', () => {
    expect(buildLesson(items(2, true), items(3, false), 30).seconds).toBeLessThan(20 * 60);
  });

  it('still works with only a couple of recorded phrases', () => {
    const lesson = buildLesson(items(2, true), [], 20);
    expect(lesson.newIds).toEqual(['n0', 'n1']);
    expect(lesson.steps.filter((s) => s.kind === 'intro')).toHaveLength(2);
    expect(lesson.steps.length).toBeGreaterThan(4);
    expect(buildLesson([], [], 20).steps).toEqual([]);
  });

  it('keeps new phrases to a handful per lesson', () => {
    expect(newPerLesson(10)).toBe(3);
    expect(newPerLesson(20)).toBe(5);
    expect(newPerLesson(30)).toBe(8);
  });
});
