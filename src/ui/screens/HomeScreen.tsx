/** My spaces: circles I teach or learn in, and open projects I'm part of. */
import { api } from '../../api';
import type { SpaceSummary } from '../../api/types';
import { ROLE_LABEL } from '../../domain/permissions';
import { go, user } from '../../state';
import { Badge, Card, Empty, ErrorNote, Header, Page, Spinner, useLoad } from '../components/common';

function SpaceRow({ s }: { s: SpaceSummary }) {
  return (
    <a class="space-row" href={`#/s/${s.id}`} data-testid="space-row">
      <div class="space-icon" aria-hidden="true">
        {s.visibility === 'private' ? '🏡' : '🌍'}
      </div>
      <div class="space-main">
        <strong>{s.name}</strong>
        {s.variant && <span class="muted"> · {s.variant}</span>}
        <div class="small muted">
          {s.entry_count} {s.entry_count === 1 ? 'word' : 'words'} · {s.member_count} {s.member_count === 1 ? 'person' : 'people'}
        </div>
      </div>
      {s.my_role && <Badge tone={s.my_role === 'student' || s.my_role === 'contributor' ? 'neutral' : 'accent'}>{ROLE_LABEL[s.my_role]}</Badge>}
    </a>
  );
}

export function HomeScreen() {
  const { data, error } = useLoad(() => api.mySpaces(), [user.value?.id]);
  const teaching = data?.filter((s) => s.visibility === 'private' && s.my_role === 'teacher') ?? [];
  const learning = data?.filter((s) => s.visibility === 'private' && s.my_role === 'student') ?? [];
  const open = data?.filter((s) => s.visibility === 'open') ?? [];
  // Someone who only learns doesn't need "Start a language" as the main button: their languages come first.
  const onlyLearning = learning.length > 0 && teaching.length === 0 && open.length === 0;
  const actions = (
    <div class="actions-row">
      <button class={onlyLearning ? 'btn' : 'btn btn-primary'} onClick={() => go('/new')} data-testid="create-space">
        ＋ Start a language
      </button>
      <button class="btn" onClick={() => go('/join')} data-testid="join-space">
        Join with a code
      </button>
    </div>
  );
  return (
    <>
      <Header
        title="My languages"
        sub={user.value ? `Hi ${user.value.displayName || user.value.email}` : undefined}
        right={
          <a class="icon-btn" href="#/settings" aria-label="Settings">
            ⚙︎
          </a>
        }
      />
      <Page>
        {!onlyLearning && actions}
        <ErrorNote error={error} />
        {!data && !error && <Spinner />}
        {data && data.length === 0 && (
          <Empty icon="🌱" title="Nothing here yet">
            <p>
              <strong>Teaching someone you know?</strong> Start a private circle, then invite them with a code or a QR code.
            </p>
            <p>
              <strong>Learning?</strong> Ask your teacher for their code, or <a href="#/explore">explore open projects</a>.
            </p>
          </Empty>
        )}
        <div class="stack">
          {teaching.length > 0 && (
            <section>
              <h2 class="section-title">Teaching</h2>
              <Card class="list">{teaching.map((s) => <SpaceRow key={s.id} s={s} />)}</Card>
            </section>
          )}
          {learning.length > 0 && (
            <section>
              <h2 class="section-title">Learning</h2>
              <Card class="list">{learning.map((s) => <SpaceRow key={s.id} s={s} />)}</Card>
            </section>
          )}
          {open.length > 0 && (
            <section>
              <h2 class="section-title">Open projects</h2>
              <Card class="list">{open.map((s) => <SpaceRow key={s.id} s={s} />)}</Card>
            </section>
          )}
          {onlyLearning && actions}
          {/* The empty state above already links to Explore. */}
          {data?.length !== 0 && (
            <p class="center">
              <a href="#/explore">🌍 Explore open language projects</a>
            </p>
          )}
        </div>
      </Page>
    </>
  );
}
