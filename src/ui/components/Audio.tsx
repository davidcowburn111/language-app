/** Play button for a recording, and the recorder used by teachers and contributors. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { play, playing, stop } from '../../audio/player';
import { canRecord, MAX_RECORDING_MS, micErrorText, startRecording, type Recording } from '../../audio/recorder';

export function PlayButton({ path, label = 'Play', big, autoPlay }: { path: string | null; label?: string; big?: boolean; autoPlay?: boolean }) {
  useEffect(() => {
    if (autoPlay && path) void play(path);
  }, [autoPlay, path]);
  if (!path) return null;
  const on = playing.value === path;
  return (
    <button type="button" class={`play-btn ${big ? 'play-btn-big' : ''} ${on ? 'is-playing' : ''}`} aria-label={on ? 'Stop' : label} onClick={() => (on ? stop() : void play(path))}>
      {on ? '■' : '▶'}
      {big && <span>{on ? 'Playing…' : label}</span>}
    </button>
  );
}

export interface Clip {
  blob: Blob;
  mime: string;
  url: string;
}

/** Record → listen back → keep or redo. `existing` is the saved recording's path, if any. */
export function Recorder({ clip, onClip, existing, onRemoveExisting }: { clip: Clip | null; onClip: (c: Clip | null) => void; existing?: string | null; onRemoveExisting?: () => void }) {
  const [rec, setRec] = useState<Recording | null>(null);
  const [ms, setMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(0);

  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setMs(Date.now() - started.current), 200);
    return () => clearInterval(t);
  }, [rec]);
  useEffect(() => () => rec?.cancel(), [rec]);

  if (!canRecord()) return <p class="muted">Recording isn’t available in this browser. You can still type the words.</p>;

  const begin = async () => {
    setError(null);
    stop();
    try {
      let r: Recording | null = null;
      r = await startRecording(() => void finish(r));
      started.current = Date.now();
      setMs(0);
      setRec(r);
    } catch (e) {
      setError(micErrorText(e));
    }
  };
  const finish = async (r: Recording | null = rec) => {
    if (!r) return;
    const { blob, mime } = await r.stop();
    setRec(null);
    if (clip) URL.revokeObjectURL(clip.url);
    onClip({ blob, mime, url: URL.createObjectURL(blob) });
  };

  return (
    <div class="recorder" data-testid="recorder">
      {rec ? (
        <button type="button" class="rec-btn is-recording" onClick={() => void finish()} data-testid="rec-stop">
          <span class="rec-dot" /> Stop · {Math.floor(ms / 1000)}s / {MAX_RECORDING_MS / 1000}s
        </button>
      ) : clip ? (
        <div class="rec-row">
          <button type="button" class="play-btn" aria-label="Listen" onClick={() => (playing.value === clip.url ? stop() : void play(clip.url, true))}>
            {playing.value === clip.url ? '■' : '▶'}
          </button>
          <span class="rec-label">New recording</span>
          <button type="button" class="btn btn-small" onClick={() => void begin()}>
            Record again
          </button>
          <button
            type="button"
            class="btn btn-small btn-ghost"
            onClick={() => {
              URL.revokeObjectURL(clip.url);
              onClip(null);
            }}
          >
            Discard
          </button>
        </div>
      ) : (
        <div class="rec-row">
          {existing && <PlayButton path={existing} label="Listen" />}
          <button type="button" class="rec-btn" onClick={() => void begin()} data-testid="rec-start">
            <span class="rec-dot" /> {existing ? 'Record again' : 'Record'}
          </button>
          {existing && onRemoveExisting && (
            <button type="button" class="btn btn-small btn-ghost" onClick={onRemoveExisting}>
              Remove recording
            </button>
          )}
        </div>
      )}
      {error && <p class="error">{error}</p>}
    </div>
  );
}
