/**
 * Android app only: automatic updates.
 * - Web code (almost every change) updates by itself: the app downloads only the files that changed from
 *   the website and switches to them when it was just opened, when asked, or next time it's in the background.
 * - When the Android side changed (rare), a banner offers the new APK: Android requires a tap to install it.
 */
import { registerPlugin } from '@capacitor/core';
import { signal } from '@preact/signals';
import { SITE_URL } from '../config/backend';
import { planUpdate, type LatestUpdate } from '../domain/updates';
import { APK_URL } from '../platform';
import { announceUpdate, applyWhenQuiet, justOpened, markUpdated, nativeUpdate, safeToReload, setUpdateChecker, type UpdateResult } from '../updates';

interface AppInfo {
  versionName: string;
  versionCode: number;
  nativeHash: string;
}
const LanguageApp = registerPlugin<{ info(): Promise<AppInfo> }>('LanguageApp');
export const appInfo = signal<AppInfo | null>(null);

async function info(): Promise<AppInfo> {
  if (appInfo.value) return appInfo.value;
  // APKs from before automatic updates don't have this: treat them as needing the new APK.
  appInfo.value = await LanguageApp.info().catch(() => ({ versionName: '', versionCode: Number(__BUILD_NUMBER__ || 0), nativeHash: 'none' }));
  return appInfo.value;
}

const updater = () => import('@capgo/capacitor-updater').then((m) => m.CapacitorUpdater);

let running = false;
let lastCheck = 0;

async function check(manual: boolean): Promise<UpdateResult> {
  if (running) return 'none';
  if (!navigator.onLine) return 'error';
  running = true;
  lastCheck = Date.now();
  try {
    const res = await fetch(`${SITE_URL}app-update/latest.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(String(res.status));
    const latest = (await res.json()) as LatestUpdate;
    const plan = planUpdate(latest, { webBuild: __WEB_BUILD__, nativeHash: (await info()).nativeHash });
    if (plan.kind === 'none') return 'none';
    if (plan.kind === 'native') {
      nativeUpdate.value = { version: `${latest.appVersion} build ${latest.buildNumber}` };
      return 'native';
    }
    const cu = await updater();
    const { bundles } = await cu.list();
    let bundle = bundles.find((b) => b.version === latest.version && (b.status === 'success' || b.status === 'pending'));
    if (!bundle) {
      const index = latest.manifest.find((m) => m.file_name === 'index.html')!;
      bundle = await cu.download({ url: index.download_url, version: latest.version, manifest: latest.manifest });
    }
    const id = bundle.id;
    // Use it from the next start in any case; switch now if that can't interrupt anything.
    await cu.next({ id });
    if ((manual || justOpened()) && safeToReload()) {
      markUpdated();
      await cu.set({ id });
    } else applyWhenQuiet(() => void cu.set({ id }));
    return 'updating';
  } catch (e) {
    console.warn('update check failed', e);
    return 'error';
  } finally {
    running = false;
  }
}

/** Opens the new APK download in the browser; Android then offers to install it over this version. */
export function downloadApk() {
  location.href = APK_URL;
}

export function setupNative() {
  // Tell the updater this version started fine (otherwise it goes back to the previous one).
  void updater()
    .then((cu) => cu.notifyAppReady())
    .catch(() => undefined);
  announceUpdate();
  setUpdateChecker(check);
  void info();
  setTimeout(() => void check(false), 2500);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > 15 * 60_000) void check(false);
  });
  setInterval(() => document.visibilityState === 'visible' && void check(false), 60 * 60_000);
}
