/** Website only: works offline and updates itself through a service worker. */
import { registerSW } from 'virtual:pwa-register';
import { announceUpdate, applyWhenQuiet, markUpdated, setUpdateChecker, type UpdateResult } from './updates';

export function setupPwa() {
  if (!('serviceWorker' in navigator)) return;
  announceUpdate();
  let reg: ServiceWorkerRegistration | undefined;
  let waiting = false;
  let lastCheck = Date.now();
  const updateSW = registerSW({
    immediate: true,
    // A new version is downloaded: switch to it by itself when that can't interrupt anything.
    onNeedRefresh() {
      waiting = true;
      applyWhenQuiet(() => void updateSW(true));
    },
    onRegisteredSW(_url, r) {
      reg = r;
    },
  });

  const check = async (manual: boolean): Promise<UpdateResult> => {
    if (!reg) return 'none';
    if (!navigator.onLine) return 'error';
    lastCheck = Date.now();
    const apply = () => {
      markUpdated();
      void updateSW(true);
    };
    if (waiting) {
      if (manual) apply();
      return 'updating';
    }
    try {
      await reg.update();
    } catch {
      return 'error';
    }
    const sw = reg.installing ?? reg.waiting;
    if (!sw) return 'none';
    // Wait for the new version to finish downloading.
    await new Promise<void>((resolve) => {
      if (sw.state === 'installed' || sw.state === 'activated') return resolve();
      sw.addEventListener('statechange', () => (sw.state === 'installed' || sw.state === 'redundant') && resolve());
      setTimeout(resolve, 20_000);
    });
    if (!reg.waiting) return 'none';
    waiting = true;
    if (manual) apply();
    else applyWhenQuiet(apply);
    return 'updating';
  };
  setUpdateChecker(check);

  // Phones keep web apps open for days: look for a new version when it comes back to the screen and every hour.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > 15 * 60_000) void check(false);
  });
  setInterval(() => document.visibilityState === 'visible' && void check(false), 60 * 60_000);
}
