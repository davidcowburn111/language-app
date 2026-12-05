/** Other speakers' recordings of a word: learners hear the many ways a language is really spoken. */
import { useState } from 'preact/hooks';
import type { Voice } from '../../api/types';
import { PlayButton } from './Audio';

export function VoiceList({ voices, onRemove }: { voices: Voice[]; onRemove?: (v: Voice) => void }) {
  const [open, setOpen] = useState(false);
  if (!voices.length) return null;
  return (
    <div class="voices">
      <button type="button" class="voices-toggle" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="voices-toggle">
        🗣 {voices.length === 1 ? '1 more voice' : `${voices.length} more voices`} {open ? '▴' : '▾'}
      </button>
      {open && (
        <ul class="voices-list">
          {voices.map((v) => (
            <li key={v.id} data-testid="voice-row">
              <PlayButton path={v.audio_path} label={`Play ${v.speaker_name || 'this voice'}`} />
              <span class="grow">
                <strong>{v.speaker_name || 'A native speaker'}</strong>
                {v.speaker_place && <span class="muted"> · {v.speaker_place}</span>}
                {(v.text || v.romanization) && (
                  <span class="small">
                    {' '}
                    · {[v.text, v.romanization && `(${v.romanization})`].filter(Boolean).join(' ')}
                  </span>
                )}
              </span>
              {onRemove && (
                <button type="button" class="hide-btn" onClick={() => onRemove(v)} aria-label={`Remove ${v.speaker_name || 'this'} voice`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
