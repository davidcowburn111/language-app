/** Plays recordings (one at a time). */
import { signal } from '@preact/signals';
import { api } from '../api';

export const playing = signal<string | null>(null);
let current: HTMLAudioElement | null = null;

export async function play(pathOrUrl: string, isUrl = false): Promise<void> {
  stop();
  const url = isUrl ? pathOrUrl : await api.audioUrl(pathOrUrl);
  if (!url) return;
  const a = new Audio(url);
  current = a;
  playing.value = pathOrUrl;
  a.onended = a.onerror = () => {
    if (current === a) {
      current = null;
      playing.value = null;
    }
  };
  try {
    await a.play();
  } catch {
    playing.value = null;
  }
}

export function stop() {
  if (current) {
    const a = current;
    current = null;
    a.pause();
    a.dispatchEvent(new Event('stopped'));
  }
  playing.value = null;
}

/**
 * Play a recording and wait until it has finished (or was stopped, failed or ran far too long).
 * Resolves with how long it took, in seconds, so lessons can time their pauses to the real recording.
 */
export async function playToEnd(path: string): Promise<number> {
  stop();
  const url = await api.audioUrl(path);
  if (!url) return 0;
  const a = new Audio(url);
  current = a;
  playing.value = path;
  const started = performance.now();
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(guard);
      resolve();
    };
    // Recordings are at most 30 seconds.
    const guard = setTimeout(done, 35_000);
    a.onended = a.onerror = done;
    a.addEventListener('stopped', done);
    a.play().catch(done);
  });
  if (current === a) {
    current = null;
    playing.value = null;
  }
  const measured = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : (performance.now() - started) / 1000;
  return Math.min(30, measured);
}
