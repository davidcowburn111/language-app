/**
 * Quizzes: hear (or read) something in the language and pick what it means from four choices.
 * Wrong choices come from the same category and kind where possible, so they're plausible.
 */
import type { Entry } from '../api/types';

export interface QuizQuestion {
  entry: Entry;
  /** "listen" plays the recording; "read" shows the written form. */
  mode: 'listen' | 'read';
  options: string[];
  answer: number;
}

/** Small seeded random generator so quizzes are reproducible in tests. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

function shuffle<T>(arr: T[], rnd: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const usable = (e: Entry) => e.status === 'published' && !!e.meaning.trim() && (!!e.audio_path || !!e.text.trim());

export function buildQuiz(pool: Entry[], count: number, rnd: () => number = Math.random, prefer: Entry[] = []): QuizQuestion[] {
  const all = pool.filter(usable);
  if (all.length < 2) return [];
  const preferred = prefer.filter(usable);
  const rest = shuffle(
    all.filter((e) => !preferred.some((p) => p.id === e.id)),
    rnd,
  );
  const picked = [...shuffle(preferred, rnd), ...rest].slice(0, count);
  return picked.map((entry) => {
    const meaning = entry.meaning.trim();
    const others = all.filter((e) => e.id !== entry.id && e.meaning.trim().toLowerCase() !== meaning.toLowerCase());
    const close = shuffle(
      others.filter((e) => e.category === entry.category && e.kind === entry.kind),
      rnd,
    );
    const far = shuffle(
      others.filter((e) => !close.includes(e)),
      rnd,
    );
    const distractors: string[] = [];
    for (const e of [...close, ...far]) {
      const m = e.meaning.trim();
      if (!distractors.some((d) => d.toLowerCase() === m.toLowerCase())) distractors.push(m);
      if (distractors.length === 3) break;
    }
    const options = shuffle([meaning, ...distractors], rnd);
    const mode: QuizQuestion['mode'] = entry.audio_path && (!entry.text.trim() || rnd() < 0.6) ? 'listen' : 'read';
    return { entry, mode, options, answer: options.indexOf(meaning) };
  });
}
