/** Website only: offline app shell and automatic updates through a service worker. */
import { registerSW } from 'virtual:pwa-register';

export function setupPwa() {
  if (!('serviceWorker' in navigator)) return;
  let reg: ServiceWorkerRegistration | undefined;
  const updateSW = registerSW({
    immediate: true,
    // A new version is ready: switch when the page is hidden, so it never interrupts a recording or a lesson.
    onNeedRefresh() {
      const apply = () => document.visibilityState === 'hidden' && void updateSW(true);
      document.addEventListener('visibilitychange', apply);
    },
    onRegisteredSW(_url, r) {
      reg = r;
    },
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) void reg?.update().catch(() => undefined);
  });
}
