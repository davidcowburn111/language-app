/** Settings → Updates, and the banner shown when a new Android app version needs a tap to install. */
import { useState } from 'preact/hooks';
import { formatDate } from '../../domain/dates';
import { isNative } from '../../platform';
import { showToast } from '../../state';
import { builtOn, checkForUpdates, nativeUpdate, versionLabel } from '../../updates';
import { Card } from './common';

const installApk = () => void import('../../native/updater').then((m) => m.downloadApk());

export function UpdatesCard() {
  const [checking, setChecking] = useState(false);
  const built = builtOn();
  return (
    <Card class="stack-sm" data-testid="updates-card">
      <h2 class="card-title">Updates</h2>
      <p class="small muted">
        Version {versionLabel()}
        {built && ` · from ${formatDate(built)}`} · {isNative ? 'Android app' : 'website'}
      </p>
      <p class="small">Updates install by themselves, at a moment when they won’t interrupt a recording or a lesson.</p>
      {nativeUpdate.value ? (
        <>
          <p class="small">A new version of the app ({nativeUpdate.value.version}) is ready. Android asks you to confirm installing it; your data stays.</p>
          <button class="btn btn-primary" onClick={installApk} data-testid="install-update">
            Install the new version
          </button>
        </>
      ) : (
        <button
          class="btn"
          disabled={checking}
          data-testid="check-updates"
          onClick={async () => {
            setChecking(true);
            const r = await checkForUpdates(true);
            setChecking(false);
            if (r === 'none') showToast('You’re on the latest version ✓');
            else if (r === 'error') showToast('Couldn’t check for updates. Are you online?');
            else if (r === 'updating') showToast('Updating to the latest version…');
          }}
        >
          {checking ? 'Checking…' : 'Check for updates'}
        </button>
      )}
    </Card>
  );
}

export function UpdateBanner() {
  const [hidden, setHidden] = useState(false);
  if (!nativeUpdate.value || hidden) return null;
  return (
    <div class="update-banner" role="status" data-testid="update-banner">
      <span>A new version of the app is ready.</span>
      <button class="btn btn-small btn-primary" onClick={installApk}>
        Install
      </button>
      <button class="icon-btn" aria-label="Later" onClick={() => setHidden(true)}>
        ✕
      </button>
    </div>
  );
}
