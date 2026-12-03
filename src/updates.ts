/**
 * Automatic updates, for both the website (service worker, src/pwa.ts) and the Android app (live
 * updates, src/native/updater.ts). Updates switch over by themselves, but only at a moment that can't
 * interrupt anything. Settings has a "Check for updates" button.
 */
import { signal } from '@preact/signals';
import { isRecording } from './audio/recorder';
import { isBusyRoute } from './domain/updates';
import { route, showToast } from './state';

const startedAt = Date.now();
const KEY = 'langapp.justUpdated';

export type UpdateResult = 'updating' | 'native' | 'none' | 'error';

/** The Android side changed: a new APK is ready on the website (Android needs a tap to install it). */
export const nativeUpdate = signal<{ version: string } | null>(null);

let checker: ((manual: boolean) => Promise<UpdateResult>) | null = null;
export function setUpdateChecker(fn: (manual: boolean) => Promise<UpdateResult>) {
  checker = fn;
}

/** Look for a newer version now. `manual`: someone pressed the button, so switch straight away if it's safe. */
export function checkForUpdates(manual = true): Promise<UpdateResult> {
  return checker ? checker(manual) : Promise.resolve('none');
}

/** Nothing would be lost by reloading now. */
export const safeToReload = () => !isRecording() && !isBusyRoute(route.value);

/** The app was opened moments ago, so a reload is barely noticeable. */
export const justOpened = () => Date.now() - startedAt < 20_000;

/** Run `apply` now if that's unnoticeable (or asked for), otherwise the next time the app is in the background. */
export function applyWhenQuiet(apply: () => void, now = false) {
  const tryNow = () => {
    if (!safeToReload()) return false;
    markUpdated();
    apply();
    return true;
  };
  if ((now || justOpened()) && tryNow()) return;
  const onHide = () => {
    if (document.visibilityState === 'hidden' && tryNow()) document.removeEventListener('visibilitychange', onHide);
  };
  document.addEventListener('visibilitychange', onHide);
}

export function markUpdated() {
  try {
    localStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* ignore */
  }
}

/** After an automatic update, say so once. */
export function announceUpdate() {
  try {
    const t = Number(localStorage.getItem(KEY) ?? 0);
    if (!t) return;
    localStorage.removeItem(KEY);
    if (Date.now() - t < 24 * 3600_000) setTimeout(() => showToast(`Updated to the latest version (${versionLabel()}) ✓`, 4500), 1500);
  } catch {
    /* ignore */
  }
}

export const versionLabel = () => `${__APP_VERSION__}${__BUILD_NUMBER__ ? ` build ${__BUILD_NUMBER__}` : ''}`;
/** When this version's code was made (YYYY-MM-DD), if known. */
export const builtOn = () => (__WEB_BUILD__ ? new Date(__WEB_BUILD__ * 1000).toISOString().slice(0, 10) : null);
