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
    current.pause();
    current = null;
  }
  playing.value = null;
}
