import { describe, expect, it } from 'vitest';
import { buildQuiz, seeded } from '../../src/domain/quiz';
import { entry } from './helpers';

describe('quiz', () => {
  const pool = [
    entry({ id: 'a', meaning: 'Hello', category: 'greet', audio_path: 'L/a/1.webm' }),
    entry({ id: 'b', meaning: 'Goodbye', category: 'greet' }),
    entry({ id: 'c', meaning: 'Thank you', category: 'greet' }),
    entry({ id: 'd', meaning: 'Water', category: 'food' }),
    entry({ id: 'e', meaning: 'Rice', category: 'food' }),
    entry({ id: 'f', meaning: 'Hello', category: 'greet', status: 'pending' }),
  ];

  it('makes four distinct options including the answer', () => {
    const qs = buildQuiz(pool, 5, seeded(42));
    expect(qs).toHaveLength(5);
    for (const q of qs) {
      expect(q.options).toHaveLength(4);
      expect(new Set(q.options.map((o) => o.toLowerCase())).size).toBe(4);
      expect(q.options[q.answer]).toBe(q.entry.meaning);
      expect(q.entry.status).toBe('published');
    }
  });

  it('prefers distractors from the same category', () => {
    const q = buildQuiz(pool, 5, seeded(7), [pool[1]!])[0]!;
    expect(q.entry.id).toBe('b');
    const sameCat = q.options.filter((o) => ['Hello', 'Thank you'].includes(o));
    expect(sameCat).toHaveLength(2);
  });

  it('only uses "listen" for entries with a recording', () => {
    const qs = buildQuiz(pool, 5, seeded(3));
    for (const q of qs) if (q.mode === 'listen') expect(q.entry.audio_path).toBeTruthy();
  });

  it('needs at least two usable entries', () => {
    expect(buildQuiz([pool[0]!], 5)).toEqual([]);
  });
});
