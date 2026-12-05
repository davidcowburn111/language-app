/** "Get the app": the right steps for Android, iPhone or a computer. Website only. */
import { SITE_URL } from '../../config/backend';
import { formatCode } from '../../domain/invite';
import { APK_URL, installPrompt, isAndroid, isIOS, isNative, isStandalone, promptInstall } from '../../platform';
import { Card } from './common';
import { QRCode } from './QRCode';

/** Show install help? Not inside the Android app or an installed home-screen app. */
export const offerInstall = () => !isNative && !isStandalone;

export function InstallCard({ code, title }: { code?: string; title?: string }) {
  const last = code ? `and enter the code ${formatCode(code)}` : 'and sign in';
  if (isAndroid)
    return (
      <Card class="install-card stack-sm" data-testid="install-card">
        <h2 class="card-title">{title ?? 'Get the Android app'}</h2>
        {code && (
          <p class="small">
            Install the app, create your account, then enter your invite code <strong class="nowrap">{formatCode(code)}</strong>.
          </p>
        )}
        <a class="btn btn-primary btn-block btn-big" href={APK_URL} download="language-app.apk" data-testid="install-apk">
          ⬇ Install on Android
        </a>
        {/* Open from the start: people who hit Android's "unknown source" warning need these steps. */}
        <details class="small" open>
          <summary>How to install</summary>
          <ol class="steps">
            <li>Tap the button. The app is small (about 3 MB).</li>
            <li>Open the downloaded file from the notification or your Downloads.</li>
            <li>If Android asks, allow your browser to install apps, then tap Install. It may say the app is from an unknown source: that’s normal for apps that aren’t from the Play Store.</li>
            <li>Open Language App {last}.</li>
          </ol>
        </details>
        {installPrompt.value && (
          <button class="btn btn-ghost btn-small" onClick={() => void promptInstall()}>
            Or add it to your home screen without downloading
          </button>
        )}
      </Card>
    );
  if (isIOS)
    return (
      <Card class="install-card stack-sm" data-testid="install-card">
        <h2 class="card-title">{title ?? 'Add it to your iPhone'}</h2>
        <ol class="steps">
          <li>
            In Safari, tap the <strong>Share</strong> button <span aria-hidden="true">⬆︎</span>.
          </li>
          <li>
            Choose <strong>Add to Home Screen</strong>.
          </li>
          <li>Open Language App from your home screen {last}.</li>
        </ol>
      </Card>
    );
  return (
    <Card class="install-card install-desktop" data-testid="install-card">
      <div class="stack-sm">
        <h2 class="card-title">{title ?? 'Get it on your phone'}</h2>
        <p class="small">Scan this with your phone’s camera to install it, or use it right here in your browser.</p>
        <p class="small">
          <a href={APK_URL} download="language-app.apk">
            Download the Android app (.apk)
          </a>
          {installPrompt.value && (
            <>
              {' · '}
              <button class="link" onClick={() => void promptInstall()}>
                Install on this computer
              </button>
            </>
          )}
        </p>
      </div>
      <QRCode text={code ? `${SITE_URL}#/join/${code}` : SITE_URL} size={132} />
    </Card>
  );
}
