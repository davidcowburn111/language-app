/**
 * Someone's own Claude API key ("Connect Claude" in Settings). It's kept on this device only, never
 * sent to the app's server or saved to the account, and only ever sent to Anthropic's API.
 */
import { signal } from '@preact/signals';
import { DEFAULT_MODEL, MODELS, type ModelId } from './models';

const KEY = 'langapp.claudeKey';
const MODEL = 'langapp.claudeModel';

function read(name: string): string {
  try {
    return localStorage.getItem(name) ?? '';
  } catch {
    return '';
  }
}

export const claudeKey = signal<string>(read(KEY));
export const claudeModel = signal<ModelId>((MODELS.find((m) => m.id === read(MODEL))?.id ?? DEFAULT_MODEL) as ModelId);

/** Anthropic API keys look like sk-ant-api03-…; this only catches obvious paste mistakes. */
export function looksLikeKey(k: string): boolean {
  return /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(k.trim());
}

export function saveClaudeKey(k: string) {
  const v = k.trim();
  localStorage.setItem(KEY, v);
  claudeKey.value = v;
}

export function forgetClaudeKey() {
  localStorage.removeItem(KEY);
  claudeKey.value = '';
}

export function saveClaudeModel(id: ModelId) {
  localStorage.setItem(MODEL, id);
  claudeModel.value = id;
}

/** "sk-ant-…3f9Q" for showing which key is saved. */
export const maskedKey = (k: string) => (k.length > 12 ? `${k.slice(0, 7)}…${k.slice(-4)}` : '…');
