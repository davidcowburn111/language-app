/** Find open language projects (works without an account). */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import { user } from '../../state';
import { Badge, Card, Empty, ErrorNote, Header, Page, Spinner, useLoad } from '../components/common';
import { ROLE_LABEL } from '../../domain/permissions';

export function ExploreScreen() {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const { data, error } = useLoad(() => api.exploreOpen(query), [query, user.value?.id]);
  return (
    <>
      <Header title="Open projects" sub="Libraries anyone can learn from and add to" backTo={user.value ? '/' : '/signin'} />
      <Page>
        <form
          class="search"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q);
          }}
        >
          <input type="search" placeholder="Search by language, dialect or region" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Search" />
          <button class="btn">Search</button>
        </form>
        <ErrorNote error={error} />
        {!data && !error && <Spinner />}
        {data && data.length === 0 && (
          <Empty icon="🔍" title={query ? 'No open projects match' : 'No open projects yet'}>
            <p>{user.value ? <a href="#/new">Start one</a> : 'Sign in to start one'}: an open project lets anyone add words, and maintainers review them.</p>
          </Empty>
        )}
        {data && data.length > 0 && (
          <Card class="list">
            {data.map((s) => (
              <a key={s.id} class="space-row" href={`#/s/${s.id}`}>
                <div class="space-icon">🌍</div>
                <div class="space-main">
                  <strong>{s.name}</strong>
                  {s.variant && <span class="muted"> · {s.variant}</span>}
                  <div class="small muted">
                    {[s.region, `${s.entry_count} entries`, `${s.member_count} contributors`].filter(Boolean).join(' · ')}
                  </div>
                </div>
                {s.my_role && <Badge>{ROLE_LABEL[s.my_role]}</Badge>}
              </a>
            ))}
          </Card>
        )}
      </Page>
    </>
  );
}
