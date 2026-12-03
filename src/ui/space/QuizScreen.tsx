/** A short quiz: hear or read something, pick what it means. */
import { useMemo, useState } from 'preact/hooks';
import { buildQuiz } from '../../domain/quiz';
import { user } from '../../state';
import { Card, Empty, Progress } from '../components/common';
import { PlayButton } from '../components/Audio';
import type { SectionProps } from './SpaceScreen';

const QUIZ_LENGTH = 10;

export function QuizScreen({ data }: SectionProps) {
  const uid = user.value?.id ?? null;
  const [round, setRound] = useState(0);
  const questions = useMemo(() => {
    const published = data.entries.filter((e) => e.status === 'published');
    const started = new Set(data.reviews.filter((r) => r.user_id === uid).map((r) => r.entry_id));
    return buildQuiz(published, QUIZ_LENGTH, Math.random, published.filter((e) => started.has(e.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.entries, round]);
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [score, setScore] = useState(0);

  if (questions.length === 0)
    return (
      <Empty icon="🧩" title="Not enough words yet">
        <p>Quizzes need a few recorded words. Check back once there are more in the library.</p>
      </Empty>
    );

  if (i >= questions.length)
    return (
      <Card class="center stack" data-testid="quiz-done">
        <div class="big-emoji">{score === questions.length ? '🏆' : score >= questions.length / 2 ? '👏' : '💪'}</div>
        <h2>
          {score} / {questions.length}
        </h2>
        <p class="muted">{score === questions.length ? 'Perfect!' : 'Practice makes perfect: missed words come back in your daily practice.'}</p>
        <button
          class="btn btn-primary"
          onClick={() => {
            setRound((r) => r + 1);
            setI(0);
            setScore(0);
            setPicked(null);
          }}
        >
          Another quiz
        </button>
        <a class="btn btn-ghost" href={`#/s/${data.space.id}${data.space.my_role ? '' : '/library'}`}>
          Done
        </a>
      </Card>
    );

  const q = questions[i]!;
  const listen = q.mode === 'listen';
  return (
    <div class="stack">
      <Progress value={(i / questions.length) * 100} label="Quiz progress" />
      <Card class="flash" data-testid="quiz-card">
        <span class="small muted">
          {i + 1} of {questions.length} · {listen ? 'Listen. What does it mean?' : 'What does this mean?'}
        </span>
        {listen ? <PlayButton key={q.entry.id} path={q.entry.audio_path} big autoPlay label="Play again" /> : <p class="flash-text">{q.entry.text}</p>}
        {!listen && q.entry.romanization && <p class="flash-roman">{q.entry.romanization}</p>}
        <div class="options">
          {q.options.map((o, n) => (
            <button
              key={n}
              class={`option ${picked !== null && n === q.answer ? 'is-right' : ''} ${picked === n && n !== q.answer ? 'is-wrong' : ''}`}
              disabled={picked !== null}
              onClick={() => {
                setPicked(n);
                if (n === q.answer) setScore((s) => s + 1);
              }}
              data-testid="quiz-option"
            >
              {o}
            </button>
          ))}
        </div>
        {picked !== null && (
          <>
            {listen && q.entry.text && (
              <p class="small">
                {q.entry.text}
                {q.entry.romanization && ` · ${q.entry.romanization}`}
              </p>
            )}
            <button
              class="btn btn-primary btn-block"
              onClick={() => {
                setPicked(null);
                setI((x) => x + 1);
              }}
              data-testid="quiz-next"
            >
              {i + 1 < questions.length ? 'Next →' : 'See score'}
            </button>
          </>
        )}
      </Card>
    </div>
  );
}
