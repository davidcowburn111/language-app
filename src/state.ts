/** App-wide state: the signed-in person, the current route and toasts. */
import { signal } from '@preact/signals';
import { api } from './api';
import type { User } from './api/types';

export const user = signal<User | null>(null);
export const authReady = signal(false);
/** True after following a password-reset email link: show "choose a new password". */
export const passwordRecovery = signal(false);

export function startAuth() {
  api.onAuthChange((u, event) => {
    if (event === 'PASSWORD_RECOVERY') passwordRecovery.value = true;
    if (event === 'LINK_ERROR') showToast('That email link has expired or was already used. Sign in with your password, or ask for a new link.', 7000);
    // Don't carry one person's messages over to the next person on a shared phone.
    if (!u) toast.value = null;
    user.value = u;
    authReady.value = true;
  });
  // If the auth service can't be reached, still show the app after a moment.
  setTimeout(() => (authReady.value = true), 4000);
}

// ---------------- routing (hash based: works on GitHub Pages and inside the Android app)
export const route = signal<string>(currentHash());

function currentHash(): string {
  const h = location.hash.replace(/^#/, '');
  return h.startsWith('/') ? h : '/';
}

window.addEventListener('hashchange', () => {
  route.value = currentHash();
  window.scrollTo(0, 0);
});

export function go(path: string, replace = false) {
  if (replace) history.replaceState(null, '', `#${path}`);
  else location.hash = path;
  route.value = path;
}


// ---------------- toasts
export const toast = signal<{ text: string; id: number } | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function showToast(text: string, ms = 3200) {
  toast.value = { text, id: Date.now() };
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = null), ms);
}

export function errorText(e: unknown): string {
  return (e as Error)?.message ?? String(e);
}
