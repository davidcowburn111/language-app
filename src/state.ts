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

/**
 * A screen with unsaved work (a new recording, typed words) sets a guard: leaving asks first. Returns
 * a message to confirm, or null when there's nothing to lose.
 */
let leaveGuard: (() => string | null) | null = null;
export function setLeaveGuard(guard: (() => string | null) | null) {
  leaveGuard = guard;
}
/** True if it's fine to leave the current screen (nothing to lose, or the person agreed). */
export function mayLeave(): boolean {
  const msg = leaveGuard?.();
  if (!msg) return true;
  if (!confirm(msg)) return false;
  leaveGuard = null;
  return true;
}
window.addEventListener('beforeunload', (e) => {
  if (leaveGuard?.()) e.preventDefault();
});

window.addEventListener('hashchange', () => {
  const next = currentHash();
  if (next === route.value) return;
  // A tab or link was tapped (or Back): stay put if the person wants to keep their work.
  if (!mayLeave()) {
    history.replaceState(null, '', `#${route.value}`);
    return;
  }
  route.value = next;
  window.scrollTo(0, 0);
});

export function go(path: string, replace = false) {
  if (path !== route.value && !mayLeave()) return;
  if (replace) history.replaceState(null, '', `#${path}`);
  else history.pushState(null, '', `#${path}`);
  route.value = path;
  // replaceState/pushState don't fire hashchange, so start the new screen at the top here.
  window.scrollTo(0, 0);
}


// ---------------- toasts
export interface ToastAction {
  label: string;
  run: () => void;
}
export const toast = signal<{ text: string; id: number; action?: ToastAction } | null>(null);
let toastTimer: ReturnType<typeof setTimeout> | null = null;
/** A short message. With an action (e.g. Undo) it stays a little longer. */
export function showToast(text: string, ms = 3200, action?: ToastAction) {
  toast.value = { text, id: Date.now(), action };
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = null), action ? Math.max(ms, 6000) : ms);
}
export function dismissToast() {
  toast.value = null;
}

export function errorText(e: unknown): string {
  return (e as Error)?.message ?? String(e);
}
