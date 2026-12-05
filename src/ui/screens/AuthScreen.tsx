/** Sign in, create an account, reset a password. */
import { useRef, useState } from 'preact/hooks';
import { api } from '../../api';
import type { InviteInfo } from '../../api/types';
import { APP_NAME } from '../../config/backend';
import { formatCode } from '../../domain/invite';
import { isNative } from '../../platform';
import { passwordRecovery, showToast } from '../../state';
import { Card, ErrorNote, Field, Page, useAction } from '../components/common';
import { InstallCard, offerInstall } from '../components/Install';

type Mode = 'signin' | 'signup' | 'reset';
type FieldName = 'name' | 'email' | 'password';

/** Errors that are about one field are shown under that field. */
function fieldFor(message: string): FieldName | null {
  if (/already an account/i.test(message)) return 'email';
  if (/password should|at least 6/i.test(message)) return 'password';
  return null;
}

/** Who sent the invite link, and to what: shown above the form so people know they're in the right place. */
function InviteNote({ code, invite }: { code: string; invite: InviteInfo | null }) {
  if (!invite)
    return (
      <p class="invite-info invalid" data-testid="invite-welcome">
        We couldn’t find the invite code <strong class="nowrap">{formatCode(code)}</strong>. Check it with the person who invited you. You can still create an account and enter the code later.
      </p>
    );
  if (!invite.valid)
    return (
      <p class="invite-info invalid" data-testid="invite-welcome">
        This invite to <strong>{invite.name}</strong> has expired. Ask {invite.invited_by || 'the person who invited you'} for a new one.
      </p>
    );
  return (
    <p class="invite-info" data-testid="invite-welcome">
      <strong>{invite.invited_by || 'Someone'}</strong> invited you to {invite.role === 'teacher' ? 'help teach' : 'learn'} <strong>{invite.name}</strong>
      {invite.variant && ` (${invite.variant})`}. Create an account to join, or sign in if you have one.
    </p>
  );
}

export function AuthScreen({ intro, inviteCode, invite }: { intro?: string; inviteCode?: string; /** undefined while it's being looked up; null if the code wasn't found. */ invite?: InviteInfo | null }) {
  // Someone arriving from an invite link almost always needs a new account.
  const [mode, setMode] = useState<Mode>(inviteCode ? 'signup' : 'signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: FieldName; text: string } | null>(null);
  const refs = { name: useRef<HTMLInputElement>(null), email: useRef<HTMLInputElement>(null), password: useRef<HTMLInputElement>(null) };
  const { busy, error, setError, run } = useAction();

  const showFieldError = (field: FieldName, text: string) => {
    setFieldError({ field, text });
    refs[field].current?.focus();
  };
  /** Typing in a field clears its error. */
  const edited = (field: FieldName) => fieldError?.field === field && setFieldError(null);
  const switchTo = (m: Mode) => {
    setMode(m);
    setError(null);
    setFieldError(null);
    setSent(null);
  };

  const submit = (e: Event) => {
    e.preventDefault();
    setFieldError(null);
    if (mode === 'signup' && !name.trim()) return showFieldError('name', 'Tell us your name, so your teacher or students know it’s you.');
    void run(async () => {
      try {
        if (mode === 'signin') await api.signIn(email, password);
        else if (mode === 'signup') {
          const { needsConfirm } = await api.signUp(email, password, name.trim());
          if (needsConfirm)
            setSent(
              `We sent a link to ${email}. Open it to confirm your account. ${isNative ? 'On this phone the link brings you straight back here, signed in; if you open it somewhere else, come back and sign in.' : 'Then sign in.'}`,
            );
        } else {
          await api.sendPasswordReset(email);
          setSent(`If there’s an account for ${email}, a link to choose a new password is on its way.`);
        }
      } catch (err) {
        const text = (err as Error)?.message ?? String(err);
        const field = fieldFor(text);
        if (!field || (field === 'password' && mode === 'reset')) throw err;
        showFieldError(field, text);
      }
    });
  };

  /** Marks a field as wrong and links it to its message. */
  const invalid = (field: FieldName) => (fieldError?.field === field ? { 'aria-invalid': true, 'aria-describedby': `auth-error-${field}` } : {});
  const errorFor = (field: FieldName) =>
    fieldError?.field === field ? (
      <p class="error" id={`auth-error-${field}`} role="alert">
        {fieldError.text}
      </p>
    ) : null;

  const install = offerInstall() && <InstallCard code={inviteCode} title={inviteCode ? 'Join in the app' : undefined} />;

  return (
    <Page>
      <div class="auth-hero">
        <img class="logo" src={`${import.meta.env.BASE_URL}icons/icon.svg`} width={72} height={72} alt="" />
        <h1>{APP_NAME}</h1>
        <p>{intro ?? 'Learn a niche language or dialect from someone you know, or build an open library for it together.'}</p>
      </div>
      {/* From an invite link, the form comes first: installing the app is the second choice. */}
      {install && !inviteCode && (
        <>
          {install}
          <h2 class="section-title center">Or use it here in your browser</h2>
        </>
      )}
      <div class="stack">
        {inviteCode && invite !== undefined && <InviteNote code={inviteCode} invite={invite} />}
        <Card>
          <div class="seg" role="tablist">
            <button role="tab" aria-selected={mode === 'signin'} class={mode === 'signin' ? 'on' : ''} onClick={() => switchTo('signin')}>
              Sign in
            </button>
            <button role="tab" aria-selected={mode === 'signup'} class={mode === 'signup' ? 'on' : ''} onClick={() => switchTo('signup')}>
              Create account
            </button>
          </div>
          {sent ? (
            <p class="note">{sent}</p>
          ) : (
            <form onSubmit={submit} class="stack">
              {mode === 'signup' && (
                <>
                  <Field label="Your name" hint="What your teacher or students call you">
                    <input ref={refs.name} name="name" required value={name} onInput={(e) => (setName(e.currentTarget.value), edited('name'))} autocomplete="name" {...invalid('name')} />
                  </Field>
                  {errorFor('name')}
                </>
              )}
              <Field label="Email">
                <input ref={refs.email} name="email" type="email" required value={email} onInput={(e) => (setEmail(e.currentTarget.value), edited('email'))} autocomplete="email" {...invalid('email')} />
              </Field>
              {errorFor('email')}
              {mode !== 'reset' && (
                <>
                  <Field label="Password" hint={mode === 'signup' ? 'At least 6 characters' : undefined}>
                    <input
                      ref={refs.password}
                      name="password"
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onInput={(e) => (setPassword(e.currentTarget.value), edited('password'))}
                      autocomplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      {...invalid('password')}
                    />
                  </Field>
                  {errorFor('password')}
                </>
              )}
              <ErrorNote error={error} />
              <button class="btn btn-primary" disabled={busy} type="submit">
                {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link'}
              </button>
              {mode === 'signin' && (
                <button type="button" class="link" onClick={() => switchTo('reset')}>
                  Forgot your password?
                </button>
              )}
              {mode === 'reset' && (
                <button type="button" class="link" onClick={() => switchTo('signin')}>
                  Back to sign in
                </button>
              )}
            </form>
          )}
        </Card>
        {install && inviteCode && (
          <>
            <h2 class="section-title center">Prefer the app?</h2>
            {install}
          </>
        )}
        <p class="center muted small">
          <a href="#/explore">Browse open language projects</a> without an account.
        </p>
      </div>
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
