/** #/get: a page to send people to for installing the app. */
import { APP_NAME, SITE_URL } from '../../config/backend';
import { shareText } from '../../platform';
import { showToast, user } from '../../state';
import { Header, Page } from '../components/common';
import { InstallCard } from '../components/Install';

export function InstallScreen() {
  return (
    <>
      <Header title={`Get ${APP_NAME}`} backTo="/" />
      <Page>
        <div class="stack">
          <InstallCard />
          <p class="small muted">Works on Android phones as an app, and on any phone or computer in the browser. One account works everywhere.</p>
          <button
            class="btn"
            onClick={async () => {
              const shared = await shareText({ title: APP_NAME, text: `${APP_NAME}: learn a language from someone you know.`, url: SITE_URL });
              if (!shared) showToast('Link copied');
            }}
          >
            Share this link
          </button>
          <a class="btn btn-ghost" href="#/">
            {user.value ? 'Back to my languages' : 'Use it in the browser'}
          </a>
        </div>
      </Page>
    </>
  );
}
