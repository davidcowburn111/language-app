/** People in the space: invites (private circles), roles, removing and leaving. */
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../api';
import type { Invite, Member, Role } from '../../api/types';
import { SITE_URL } from '../../config/backend';
import { formatDate } from '../../domain/dates';
import { formatCode, inviteLink } from '../../domain/invite';
import { ROLES_FOR, ROLE_HELP, ROLE_LABEL, can } from '../../domain/permissions';
import { shareText } from '../../platform';
import { go, showToast, user, errorText } from '../../state';
import { Badge, Card, ErrorNote, useAction, useLoad } from '../components/common';
import { QRCode } from '../components/QRCode';
import type { SectionProps } from './SpaceScreen';

type InviteRole = Invite['role'];

/** A code is shown again (rather than making a new one) while it has at least this many days left. */
const REUSE_DAYS_LEFT = 2;

/** The newest invite for a role that still works for a while, if there is one. */
function reusableInvite(list: Invite[], role: InviteRole): Invite | null {
  const until = Date.now() + REUSE_DAYS_LEFT * 86400_000;
  return list.filter((i) => i.role === role && !i.revoked && new Date(i.expires_at).getTime() > until).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

function InvitePanel({ data, autoInvite }: Pick<SectionProps, 'data'> & { autoInvite: InviteRole | null }) {
  const uid = user.value?.id ?? null;
  const isOwner = data.space.owner_id === uid;
  const invites = useLoad(() => api.listInvites(data.space.id), [data.space.id]);
  const loading = !invites.data && !invites.error;
  const [shown, setShown] = useState<Invite | null>(null);
  const [autoDone, setAutoDone] = useState(false);
  const { busy, error, run } = useAction();

  /** Show the newest code for that role that still works; only make a new one when there's none. */
  const show = (role: InviteRole) =>
    void run(async () => {
      const list = invites.data ?? [];
      const reuse = reusableInvite(list, role);
      if (reuse) return setShown(reuse);
      const inv = await api.createInvite(data.space.id, role);
      setShown(inv);
      invites.setData([inv, ...list]);
    });

  // Arriving with ?invite=student (e.g. from the home screen): show the code straight away, once the codes have loaded.
  useEffect(() => {
    if (autoDone || loading || !autoInvite || (autoInvite === 'teacher' && !isOwner)) return;
    setAutoDone(true);
    show(autoInvite);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, autoInvite]);

  const active = (invites.data ?? []).filter((i) => !i.revoked && new Date(i.expires_at) > new Date());

  return (
    <Card class="stack">
      <h2 class="card-title">Invite someone you know</h2>
      <p class="small muted">Only people with an invite can see this circle. Codes work for 14 days; revoke one any time.</p>
      <div class="row">
        <button class="btn btn-primary" disabled={busy || loading} onClick={() => show('student')} data-testid="invite-student">
          Invite a student
        </button>
        {isOwner && (
          <button class="btn" disabled={busy || loading} onClick={() => show('teacher')} data-testid="invite-teacher">
            Invite a co-teacher
          </button>
        )}
      </div>
      <ErrorNote error={error} />
      {shown && <InviteCard inv={shown} name={data.space.name} />}
      {active.length > 0 && (
        <details>
          <summary class="small">Active invite codes ({active.length})</summary>
          <ul class="plain">
            {active.map((i) => (
              <li key={i.code} class="row-between">
                <span>
                  <code>{formatCode(i.code)}</code> · {ROLE_LABEL[i.role]} · until {formatDate(i.expires_at.slice(0, 10))} · used {i.uses}×
                </span>
                <span class="row">
                  <button class="btn btn-small btn-ghost" onClick={() => setShown(i)}>
                    Show
                  </button>
                  <button
                    class="btn btn-small btn-ghost"
                    onClick={() =>
                      void run(async () => {
                        await api.revokeInvite(i.code);
                        invites.setData((invites.data ?? []).map((x) => (x.code === i.code ? { ...x, revoked: true } : x)));
                        if (shown?.code === i.code) setShown(null);
                        showToast('Invite revoked');
                      })
                    }
                  >
                    Revoke
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

function InviteCard({ inv, name }: { inv: Invite; name: string }) {
  const link = inviteLink(SITE_URL, inv.code);
  return (
    <div class="invite-card" data-testid="invite-card">
      <p class="small">
        Ask your {inv.role === 'student' ? 'student' : 'co-teacher'} to scan this with their phone’s camera, open the link, or type the code in the app under <em>Join with a code</em>.
      </p>
      <QRCode text={link} size={200} />
      <p class="invite-code" data-testid="invite-code">
        {formatCode(inv.code)}
      </p>
      <p class="small muted">Works until {formatDate(inv.expires_at.slice(0, 10))}</p>
      <button
        class="btn"
        onClick={async () => {
          const shared = await shareText({ title: `Learn ${name} with me`, text: `Join my ${name} circle in Language App. Code: ${formatCode(inv.code)}`, url: link });
          if (!shared) showToast('Invite copied');
        }}
      >
        Share invite
      </button>
    </div>
  );
}

export function MembersScreen({ data, setData, reload, invite }: SectionProps & { invite?: string | null }) {
  const uid = user.value?.id ?? null;
  const role = data.space.my_role;
  const isPrivate = data.space.visibility === 'private';
  const manage = can(role, 'manageMembers');
  const isOwner = data.space.owner_id === uid;
  const { busy, error, run } = useAction();

  const autoInvite: InviteRole | null = invite === 'student' || invite === 'teacher' ? invite : null;
  const kind = isPrivate ? 'circle' : 'project';

  const setRole = (m: Member, select: HTMLSelectElement) => {
    const r = select.value as Role;
    if (r === m.role) return;
    const name = m.display_name || 'this person';
    // Teachers and maintainers can change everything: check before handing that over.
    if ((r === 'teacher' || r === 'maintainer') && !confirm(`Make ${name} a ${ROLE_LABEL[r].toLowerCase()}?\n\n${ROLE_LABEL[r]}: ${ROLE_HELP[r]}`)) {
      select.value = m.role;
      return;
    }
    void run(async () => {
      try {
        await api.setMemberRole(data.space.id, m.user_id, r);
      } catch (e) {
        select.value = m.role;
        throw e;
      }
      setData({ ...data, members: data.members.map((x) => (x.user_id === m.user_id ? { ...x, role: r } : x)) });
      showToast(`${m.display_name || 'This person'} is now a ${ROLE_LABEL[r].toLowerCase()}`);
    });
  };
  const remove = (userId: string, name: string) =>
    void run(async () => {
      if (!confirm(`Remove ${name || 'this person'} from ${data.space.name}?`)) return;
      await api.removeMember(data.space.id, userId);
      setData({ ...data, members: data.members.filter((m) => m.user_id !== userId) });
    });
  const leave = async () => {
    if (!confirm(`Leave ${data.space.name}? ${isPrivate ? 'You’ll need a new invite to come back.' : ''}`)) return;
    try {
      await api.leaveSpace(data.space.id);
      showToast(`You left ${data.space.name}`);
      go('/', true);
    } catch (e) {
      showToast(errorText(e));
    }
  };

  return (
    <div class="stack">
      {isPrivate && can(role, 'invite') && <InvitePanel data={data} autoInvite={autoInvite} />}
      <Card class="list">
        {data.members.map((m) => {
          const owner = m.user_id === data.space.owner_id;
          const editable = manage && !owner && m.user_id !== uid && (isOwner || m.role !== 'teacher');
          const name = m.display_name || 'Someone';
          return (
            <div key={m.user_id} class="member-row" data-testid="member-row">
              {/* Controls go on their own line, so the name isn't squeezed on a narrow phone. */}
              <div class="grow stack-sm">
                <div>
                  <strong>{name}</strong>
                  {m.user_id === uid && <span class="muted"> (you)</span>}
                  <div class="small muted">
                    {owner ? `Started this ${kind} · ` : ''}joined {formatDate(m.joined_at.slice(0, 10))}
                  </div>
                </div>
                {editable && (
                  <div class="row">
                    <label class="row">
                      <span class="small muted">Role</span>
                      <select aria-label={`Role for ${name}`} value={m.role} disabled={busy} onChange={(e) => setRole(m, e.currentTarget)}>
                        {ROLES_FOR[data.space.visibility]
                          .filter((r) => isOwner || (r !== 'teacher' && r !== 'maintainer'))
                          .map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABEL[r]}
                            </option>
                          ))}
                      </select>
                    </label>
                    <button class="btn btn-small" aria-label={`Remove ${name}`} disabled={busy} onClick={() => remove(m.user_id, m.display_name)}>
                      Remove
                    </button>
                  </div>
                )}
              </div>
              {!editable && <Badge tone={m.role === 'teacher' || m.role === 'maintainer' ? 'accent' : 'neutral'}>{ROLE_LABEL[m.role]}</Badge>}
            </div>
          );
        })}
      </Card>
      <ErrorNote error={error} />
      <details class="small muted">
        <summary>What can each role do?</summary>
        <ul class="plain">
          {ROLES_FOR[data.space.visibility].map((r) => (
            <li key={r}>
              <strong>{ROLE_LABEL[r]}:</strong> {ROLE_HELP[r]}
            </li>
          ))}
        </ul>
      </details>
      {!isOwner && (
        <button class="btn btn-ghost" onClick={() => void leave()} data-testid="leave-space">
          Leave {data.space.name}
        </button>
      )}
      {!data.members.length && (
        <button class="btn" onClick={reload}>
          Refresh
        </button>
      )}
    </div>
  );
}
