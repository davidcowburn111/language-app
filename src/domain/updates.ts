/** Decisions about automatic updates (pure, unit tested). */

/** What the website publishes about the newest Android web code (dist/app-update/latest.json). */
export interface LatestUpdate {
  version: string;
  appVersion: string;
  /** Commit time (seconds) of the web code: always goes up. */
  webBuild: number;
  /** Fingerprint of the Android side (see scripts/native-hash.mjs). */
  nativeHash: string;
  buildNumber: number;
  manifest: { file_name: string; file_hash: string; download_url: string }[];
}

export type UpdatePlan = { kind: 'none' } | { kind: 'live'; latest: LatestUpdate } | { kind: 'native'; latest: LatestUpdate };

/**
 * live: only the web code changed, so the app downloads it and switches by itself.
 * native: the Android side changed too, so a new APK must be installed (Android needs a tap for that).
 */
export function planUpdate(latest: LatestUpdate | null | undefined, current: { webBuild: number; nativeHash: string }): UpdatePlan {
  if (!latest || !Array.isArray(latest.manifest) || !latest.manifest.length || typeof latest.webBuild !== 'number') return { kind: 'none' };
  if (!latest.manifest.some((m) => m.file_name === 'index.html')) return { kind: 'none' };
  if (!(latest.webBuild > current.webBuild)) return { kind: 'none' };
  // Builds made on a computer (not by GitHub Actions) never update themselves.
  if (!current.nativeHash || current.nativeHash === 'dev') return { kind: 'none' };
  if (latest.nativeHash !== current.nativeHash) return { kind: 'native', latest };
  return { kind: 'live', latest };
}

/**
 * Screens where reloading for an update would lose something: writing or recording an entry, a practice
 * session, a quiz, the goal editor, choosing words to share, a speaker link (asking, answering, adding).
 */
export function isBusyRoute(route: string): boolean {
  const path = route.split('?')[0] ?? '';
  return (
    /\/s\/[^/]+\/(entry|today|quiz|contribute|lesson|import)(\/|$)/.test(path) ||
    /\/s\/[^/]+\/(goal\/edit|ask\/new)$/.test(path) ||
    // A speaker answering a link, and a teacher adding their answers.
    /^\/r\//.test(path) ||
    /\/s\/[^/]+\/ask\/[^/]+$/.test(path)
  );
}
