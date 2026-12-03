/** Sign in, create an account, reset a password. */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import { APP_NAME } from '../../config/backend';
import { isNative } from '../../platform';
import { passwordRecovery, showToast } from '../../state';
import { Card, ErrorNote, Field, Page, useAction } from '../components/common';
import { InstallCard, offerInstall } from '../components/Install';

type Mode = 'signin' | 'signup' | 'reset';

export function AuthScreen({ intro, inviteCode }: { intro?: string; inviteCode?: string }) {
  const [mode, setMode] = useState<Mode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();

  const submit = (e: Event) => {
    e.preventDefault();
    void run(async () => {
      if (mode === 'signin') await api.signIn(email, password);
      else if (mode === 'signup') {
        if (!name.trim()) throw new Error('Tell us your name, so your teacher or students know it’s you.');
        const { needsConfirm } = await api.signUp(email, password, name.trim());
        if (needsConfirm)
          setSent(
            `We sent a link to ${email}. Open it to confirm your account. ${isNative ? 'On this phone the link brings you straight back here, signed in; if you open it somewhere else, come back and sign in.' : 'Then sign in.'}`,
          );
      } else {
        await api.sendPasswordReset(email);
        setSent(`If there’s an account for ${email}, a link to choose a new password is on its way.`);
      }
    });
  };

  return (
    <Page>
      <div class="auth-hero">
        <img class="logo" src={`${import.meta.env.BASE_URL}icons/icon.svg`} width={72} height={72} alt="" />
        <h1>{APP_NAME}</h1>
        <p>{intro ?? 'Learn a niche language or dialect from someone you know, or build an open library for it together.'}</p>
      </div>
      {offerInstall() && (
        <>
          <InstallCard code={inviteCode} title={inviteCode ? 'Join in the app' : undefined} />
          <h2 class="section-title center">Or use it here in your browser</h2>
        </>
      )}
      <Card>
        <div class="seg" role="tablist">
          <button role="tab" aria-selected={mode === 'signin'} class={mode === 'signin' ? 'on' : ''} onClick={() => (setMode('signin'), setError(null), setSent(null))}>
            Sign in
          </button>
          <button role="tab" aria-selected={mode === 'signup'} class={mode === 'signup' ? 'on' : ''} onClick={() => (setMode('signup'), setError(null), setSent(null))}>
            Create account
          </button>
        </div>
        {sent ? (
          <p class="note">{sent}</p>
        ) : (
          <form onSubmit={submit} class="stack">
            {mode === 'signup' && (
              <Field label="Your name" hint="What your teacher or students call you">
                <input name="name" value={name} onInput={(e) => setName(e.currentTarget.value)} autocomplete="name" />
              </Field>
            )}
            <Field label="Email">
              <input name="email" type="email" required value={email} onInput={(e) => setEmail(e.currentTarget.value)} autocomplete="email" />
            </Field>
            {mode !== 'reset' && (
              <Field label="Password" hint={mode === 'signup' ? 'At least 6 characters' : undefined}>
                <input name="password" type="password" required minLength={6} value={password} onInput={(e) => setPassword(e.currentTarget.value)} autocomplete={mode === 'signup' ? 'new-password' : 'current-password'} />
              </Field>
            )}
            <ErrorNote error={error} />
            <button class="btn btn-primary" disabled={busy} type="submit">
              {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}
            </button>
            {mode === 'signin' && (
              <button type="button" class="link" onClick={() => (setMode('reset'), setError(null))}>
                Forgot your password?
              </button>
            )}
            {mode === 'reset' && (
              <button type="button" class="link" onClick={() => setMode('signin')}>
                Back to sign in
              </button>
            )}
          </form>
        )}
      </Card>
      <p class="center muted small">
        <a href="#/explore">Browse open language projects</a> without an account.
      </p>
    </Page>
  );
}

export function NewPasswordScreen() {
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Page>
      <Card>
        <h2>Choose a new password</h2>
        <form
          class="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api.setNewPassword(password);
              passwordRecovery.value = false;
              showToast('Password changed ✓');
            });
          }}
        >
          <Field label="New password">
            <input type="password" minLength={6} required value={password} onInput={(e) => setPassword(e.currentTarget.value)} autocomplete="new-password" />
          </Field>
          <ErrorNote error={error} />
          <button class="btn btn-primary" disabled={busy}>
            Save password
          </button>
        </form>
      </Card>
    </Page>
  );
}
