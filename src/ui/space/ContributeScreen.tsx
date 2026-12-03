/** Teachers: share chosen words from a private circle with an open project for the same language. */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import type { ContributeResult, SpaceSummary } from '../../api/types';
import { categoryTitle } from '../../content/prompts';
import { can } from '../../domain/permissions';
import { showToast, errorText } from '../../state';
import { Card, Empty, ErrorNote, Spinner, useAction, useLoad } from '../components/common';
import { EntryRow } from './LibraryScreen';
import type { SectionProps } from './SpaceScreen';

export function ContributeScreen({ data }: SectionProps) {
  const published = data.entries.filter((e) => e.status === 'published');
  const projects = useLoad(async () => {
    const [mine, found] = await Promise.all([api.mySpaces(), api.exploreOpen(data.space.name)]);
    const byId = new Map<string, SpaceSummary>();
    for (const s of [...mine, ...found]) if (s.visibility === 'open') byId.set(s.id, mine.find((m) => m.id === s.id) ?? s);
    return [...byId.values()];
  }, [data.space.id]);
  const [target, setTarget] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [consent, setConsent] = useState(false);
  const [result, setResult] = useState<ContributeResult | null>(null);
  const { busy, error, run } = useAction();

  if (!can(data.space.my_role, 'contributeOut')) return <p class="muted">Only teachers of this circle can share its words.</p>;
  if (!published.length)
    return (
      <Empty icon="🌱" title="Nothing to share yet">
        <p>Once you’ve recorded some words you can share chosen ones with an open project for {data.space.name}.</p>
      </Empty>
    );

  const project = projects.data?.find((p) => p.id === target) ?? null;
  const toggle = (id: string) => {
    const s = new Set(picked);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setPicked(s);
  };

  if (result && project)
    return (
      <Card class="center stack" data-testid="contribute-done">
        <div class="big-emoji">🙏</div>
        <h2>Shared {result.copied} {result.copied === 1 ? 'word' : 'words'}</h2>
        <p>{result.status === 'published' ? `They’re now in ${project.name} for everyone.` : `A maintainer of ${project.name} will review them before everyone can see them.`}</p>
        <p class="small muted">The originals in your circle stay private.</p>
        <a class="btn" href={`#/s/${project.id}`}>
          Open {project.name}
        </a>
      </Card>
    );

  return (
    <div class="stack">
      <p class="muted">Copies of the words you pick, with their recordings, go to an open project. Your circle, its goal and your students stay private.</p>
      <Card class="stack-sm">
        <h2 class="card-title">1. Choose the open project</h2>
        {projects.error && <ErrorNote error={projects.error} />}
        {!projects.data && !projects.error && <Spinner />}
        {projects.data?.length === 0 && (
          <p class="small">
            No open project for {data.space.name} yet. <a href="#/new">Start one</a> or <a href="#/explore">look for others</a>.
          </p>
        )}
        {projects.data?.map((p) => (
          <label key={p.id} class="radio-row">
            <input type="radio" name="target" checked={target === p.id} onChange={() => setTarget(p.id)} />
            <span>
              <strong>{p.name}</strong>
              {p.variant && ` · ${p.variant}`}
              <span class="small muted">
                {' '}
                · {p.entry_count} words · {p.member_count} people{p.my_role ? '' : ' · you’ll join it'}
              </span>
            </span>
          </label>
        ))}
      </Card>
      <Card class="stack-sm">
        <div class="row-between">
          <h2 class="card-title">2. Pick words ({picked.size})</h2>
          <button class="btn btn-small btn-ghost" onClick={() => setPicked(picked.size === published.length ? new Set() : new Set(published.map((e) => e.id)))}>
            {picked.size === published.length ? 'Select none' : 'Select all'}
          </button>
        </div>
        <div class="list">
          {published.map((e) => (
            <label key={e.id} class="pick-row">
              <input type="checkbox" checked={picked.has(e.id)} onChange={() => toggle(e.id)} />
              <EntryRow e={e} showStatus={false} />
              <span class="small muted">{categoryTitle(e.category)}</span>
            </label>
          ))}
        </div>
      </Card>
      <label class="check-row">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.currentTarget.checked)} data-testid="contribute-consent" />
        <span class="small">
          I made these recordings (or everyone heard in them agrees), and I’m happy to share them publicly under {project?.license ?? 'CC BY-SA 4.0'}, credited to me.
        </span>
      </label>
      <ErrorNote error={error} />
      <button
        class="btn btn-primary"
        disabled={busy || !project || !picked.size || !consent}
        data-testid="contribute-submit"
        onClick={() =>
          void run(async () => {
            if (!project) return;
            if (!project.my_role) await api.joinOpen(project.id);
            try {
              setResult(await api.contributeEntries([...picked], project.id));
            } catch (e) {
              showToast(errorText(e));
              throw e;
            }
          })
        }
      >
        {busy ? 'Sharing…' : `Share ${picked.size || ''} ${picked.size === 1 ? 'word' : 'words'}`}
      </button>
    </div>
  );
}
