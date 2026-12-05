/** Find open language projects (works without an account). */
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../api';
import { user } from '../../state';
import { Badge, Card, Empty, ErrorNote, Header, Page, Spinner, useLoad } from '../components/common';
import { ROLE_LABEL } from '../../domain/permissions';

const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;

export function ExploreScreen() {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const { data, error } = useLoad(() => api.exploreOpen(query), [query, user.value?.id]);
  // Search as you type, after a short pause.
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <>
      <Header title="Open projects" sub="Libraries anyone can learn from and add to" backTo={user.value ? '/' : '/signin'} />
      <Page>
        <form
          class="search"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
            // Close the phone keyboard so the results can be seen.
            (document.activeElement as HTMLElement | null)?.blur();
          }}
        >
          <input type="search" placeholder="Search by language, dialect or region" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Search open projects" />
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
                <div class="space-icon" aria-hidden="true">
                  🌍
                </div>
                <div class="space-main">
                  <strong>{s.name}</strong>
                  {s.variant && <span class="muted"> · {s.variant}</span>}
                  <div class="small muted">
                    {[s.region, plural(s.entry_count, 'word'), plural(s.member_count, 'contributor')].filter(Boolean).join(' · ')}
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
