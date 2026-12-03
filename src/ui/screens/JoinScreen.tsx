/** Join a private circle with a code, link or QR code from the teacher. */
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../api';
import type { InviteInfo } from '../../api/types';
import { formatCode, normalizeCode } from '../../domain/invite';
import { go, showToast, user } from '../../state';
import { Card, ErrorNote, Field, Header, Page, useAction } from '../components/common';
import { AuthScreen } from './AuthScreen';

const PENDING = 'langapp.pendingInvite';

/** After signing up via an invite link, come back to it. */
export function pendingInvite(): string | null {
  return sessionStorage.getItem(PENDING);
}

export function JoinScreen({ code: fromRoute }: { code?: string }) {
  const [input, setInput] = useState(fromRoute ? formatCode(fromRoute.toUpperCase()) : '');
  const [info, setInfo] = useState<InviteInfo | null>(null);
  const { busy, error, setError, run } = useAction();
  const code = normalizeCode(input);

  useEffect(() => {
    if (fromRoute) sessionStorage.setItem(PENDING, fromRoute);
  }, [fromRoute]);

  useEffect(() => {
    setInfo(null);
    if (!code) return;
    let alive = true;
    api
      .inviteInfo(code)
      .then((i) => alive && (setInfo(i), setError(i ? null : 'That code doesn’t exist. Check it with the person who invited you.')))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  if (!user.value) {
    return <AuthScreen intro="Sign in or create an account to join the circle you were invited to." inviteCode={code ?? undefined} />;
  }

  const join = () =>
    void run(async () => {
      if (!code) throw new Error('Codes have 8 letters and numbers, like ABCD-EFGH.');
      const id = await api.redeemInvite(code);
      sessionStorage.removeItem(PENDING);
      showToast('You’re in ✓');
      go(`/s/${id}`, true);
    });

  return (
    <>
      <Header title="Join a circle" backTo="/" />
      <Page>
        <Card class="stack">
          <p>Ask your teacher to show you the circle’s QR code, or to send you its code.</p>
          <Field label="Invite code">
            <input name="code" class="code-input" placeholder="ABCD-EFGH" value={input} onInput={(e) => setInput(e.currentTarget.value)} autocapitalize="characters" autocomplete="off" data-testid="join-code" />
          </Field>
          {info && (
            <div class={`invite-info ${info.valid ? '' : 'invalid'}`} data-testid="invite-info">
              {info.valid ? (
                <>
                  <strong>{info.invited_by || 'Someone'}</strong> invited you to <strong>{info.name}</strong>
                  {info.variant && ` (${info.variant})`} as a <strong>{info.role}</strong>.
                </>
              ) : (
                <>This invite has expired. Ask for a new one.</>
              )}
            </div>
          )}
          <ErrorNote error={error} />
          <button class="btn btn-primary" disabled={busy || !code || (info !== null && !info.valid)} onClick={join} data-testid="join-submit">
            {busy ? 'Joining…' : 'Join'}
          </button>
        </Card>
      </Page>
    </>
  );
}
