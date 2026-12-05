import { describe, expect, it } from 'vitest';
import { isBusyRoute, planUpdate, type LatestUpdate } from '../../src/domain/updates';

const latest = (over: Partial<LatestUpdate> = {}): LatestUpdate => ({
  version: '0.1.0+200',
  appVersion: '0.1.0',
  webBuild: 200,
  nativeHash: 'aaaa',
  buildNumber: 110,
  manifest: [{ file_name: 'index.html', file_hash: 'x', download_url: 'https://example.com/index.html' }],
  ...over,
});

describe('automatic updates', () => {
  it('updates the web code by itself when the Android side is the same', () => {
    expect(planUpdate(latest(), { webBuild: 100, nativeHash: 'aaaa' }).kind).toBe('live');
  });
  it('asks for the new APK when the Android side changed', () => {
    expect(planUpdate(latest({ nativeHash: 'bbbb' }), { webBuild: 100, nativeHash: 'aaaa' }).kind).toBe('native');
    expect(planUpdate(latest(), { webBuild: 100, nativeHash: 'none' }).kind).toBe('native');
  });
  it('never goes backwards or re-installs the same version', () => {
    expect(planUpdate(latest(), { webBuild: 200, nativeHash: 'aaaa' }).kind).toBe('none');
    expect(planUpdate(latest(), { webBuild: 300, nativeHash: 'aaaa' }).kind).toBe('none');
  });
  it('ignores broken update info and builds made on a computer', () => {
    expect(planUpdate(null, { webBuild: 0, nativeHash: 'aaaa' }).kind).toBe('none');
    expect(planUpdate(latest({ manifest: [] }), { webBuild: 0, nativeHash: 'aaaa' }).kind).toBe('none');
    expect(planUpdate(latest({ manifest: [{ file_name: 'a.js', file_hash: 'x', download_url: 'u' }] }), { webBuild: 0, nativeHash: 'aaaa' }).kind).toBe('none');
    expect(planUpdate(latest(), { webBuild: 0, nativeHash: 'dev' }).kind).toBe('none');
  });
  it('waits while someone is recording, practising, quizzing or editing', () => {
    for (const r of ['/s/abc/entry/new?prompt=greet.hello', '/s/abc/entry/123', '/s/abc/today', '/s/abc/quiz', '/s/abc/goal/edit', '/s/abc/goal/edit?id=1', '/s/abc/contribute', '/s/abc/lesson', '/s/abc/import', '/r/tok123', '/s/abc/ask/new', '/s/abc/ask/new?from=x', '/s/abc/ask/l1']) expect(isBusyRoute(r)).toBe(true);
    for (const r of ['/', '/s/abc', '/s/abc/library', '/s/abc/goal', '/s/abc/teach', '/s/abc/ask', '/settings', '/get']) expect(isBusyRoute(r)).toBe(false);
  });
});
