/** Account settings and about. */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import { APP_NAME, SITE_URL } from '../../config/backend';
import { isNative, shareText } from '../../platform';
import { errorText, go, showToast, user } from '../../state';
import { Card, ErrorNote, Field, Header, Page, useAction } from '../components/common';
import { UpdatesCard } from '../components/Updates';
import { ConnectClaudeCard } from '../components/ConnectClaude';
import { claudeKey, forgetClaudeKey } from '../../claude/key';

export function SettingsScreen() {
  const u = user.value;
  const [name, setName] = useState(u?.displayName ?? '');
  const { busy, error, run } = useAction();

  const signOut = async () => {
    const hasKey = !!claudeKey.value;
    const ok = confirm(
      hasKey
        ? 'Sign out? Your Claude key will be removed from this device, so you’ll need to paste it again next time you sign in.'
        : `Sign out of ${APP_NAME} on this device?`,
    );
    if (!ok) return;
    try {
      await api.signOut();
    } catch (e) {
      showToast(errorText(e));
      return;
    }
    forgetClaudeKey(); // a Claude key belongs to the person, not the device
    go('/', true);
  };

  return (
    <>
      <Header title="Settings" backTo="/" />
      <Page>
        <div class="stack">
          {u && (
            <form
              class="card stack"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  if (!name.trim()) throw new Error('Your name can’t be empty.');
                  await api.setDisplayName(name.trim());
                  user.value = { ...u, displayName: name.trim() };
                  showToast('Saved ✓');
                });
              }}
            >
              <h2 class="card-title">Account</h2>
              <p class="small muted">Signed in as {u.email}</p>
              <Field label="Your name" hint="Shown to the people in your circles and on words you add to open projects.">
                <input value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={60} data-testid="display-name" />
              </Field>
              <ErrorNote error={error} />
              <div class="row">
                <button class="btn btn-primary" disabled={busy || name.trim() === u.displayName} type="submit">
                  Save
                </button>
              </div>
            </form>
          )}
          <UpdatesCard />
          <ConnectClaudeCard />
          <Card class="stack-sm">
            <h2 class="card-title">About</h2>
            <p>
              {APP_NAME} helps people who speak a small language or dialect pass it on: teach someone you know with a shared goal and a study plan, or build an open library for your language with others.
            </p>
            <ul class="plain small">
              <li>
                <strong>Private circles</strong> are visible only to the people you invite.
              </li>
              <li>
                <strong>Open projects</strong> are public: anyone can listen and learn. Words added there are shared under CC BY-SA 4.0.
              </li>
              <li>Each circle or project belongs to the person who started it, so two people teaching different dialects of the same language each have their own.</li>
            </ul>
            <div class="row">
              <button
                class="btn btn-small"
                onClick={async () => {
                  const shared = await shareText({ title: APP_NAME, text: `${APP_NAME}: learn a language from someone you know.`, url: SITE_URL });
                  if (!shared) showToast('Link copied');
                }}
              >
                Share the app
              </button>
              {!isNative && (
                <a class="btn btn-small" href="#/get">
                  Get the app
                </a>
              )}
            </div>
          </Card>
          {u && (
            <Card class="stack-sm">
              {claudeKey.value && <p class="small muted">Signing out also removes your Claude key from this device.</p>}
              <button class="btn btn-block" type="button" onClick={() => void signOut()} data-testid="sign-out">
                Sign out
              </button>
            </Card>
          )}
        </div>
      </Page>
    </>
  );
}
