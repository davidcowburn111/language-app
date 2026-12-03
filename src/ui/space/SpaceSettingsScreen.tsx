/** Space details, export, leave and delete. */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import { categoryTitle } from '../../content/prompts';
import { formatDate, today } from '../../domain/dates';
import { can } from '../../domain/permissions';
import { downloadFile } from '../../platform';
import { go, showToast, user, errorText } from '../../state';
import { Card, ErrorNote, Field, useAction } from '../components/common';
import type { SectionProps } from './SpaceScreen';

function csvCell(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function SpaceSettingsScreen({ data, setData }: SectionProps) {
  const uid = user.value?.id ?? null;
  const s = data.space;
  const manage = can(s.my_role, 'manageMembers');
  const isOwner = s.owner_id === uid;
  const [name, setName] = useState(s.name);
  const [variant, setVariant] = useState(s.variant);
  const [region, setRegion] = useState(s.region);
  const [explainIn, setExplainIn] = useState(s.explain_in);
  const [description, setDescription] = useState(s.description);
  const { busy, error, run } = useAction();
  const slug = `${s.name}${s.variant ? `-${s.variant}` : ''}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'language';
  const exportable = data.entries.filter((e) => e.status === 'published');

  const save = () =>
    void run(async () => {
      if (!name.trim()) throw new Error('The language needs a name.');
      const patch = { name: name.trim(), variant: variant.trim(), region: region.trim(), explain_in: explainIn.trim() || 'English', description: description.trim() };
      await api.updateSpace(s.id, patch);
      setData({ ...data, space: { ...s, ...patch } });
      showToast('Saved ✓');
    });

  return (
    <div class="stack">
      {manage ? (
        <form class="card stack" onSubmit={(e) => (e.preventDefault(), save())}>
          <h2 class="card-title">Details</h2>
          <Field label="Language">
            <input value={name} onInput={(e) => setName(e.currentTarget.value)} required maxLength={80} />
          </Field>
          <Field label="Dialect or variety" hint="What makes this way of speaking yours: a place, a community, a family.">
            <input value={variant} onInput={(e) => setVariant(e.currentTarget.value)} maxLength={120} />
          </Field>
          <Field label="Where it’s spoken">
            <input value={region} onInput={(e) => setRegion(e.currentTarget.value)} maxLength={120} />
          </Field>
          <Field label="Meanings are explained in">
            <input value={explainIn} onInput={(e) => setExplainIn(e.currentTarget.value)} maxLength={40} />
          </Field>
          {s.visibility === 'open' && (
            <Field label="About this project">
              <textarea rows={3} value={description} onInput={(e) => setDescription(e.currentTarget.value)} maxLength={2000} />
            </Field>
          )}
          <ErrorNote error={error} />
          <button class="btn btn-primary" disabled={busy} type="submit">
            Save
          </button>
        </form>
      ) : (
        <Card>
          <h2 class="card-title">{s.name}</h2>
          <p class="small muted">{[s.variant, s.region].filter(Boolean).join(' · ')}</p>
          {s.description && <p>{s.description}</p>}
        </Card>
      )}

      {can(s.my_role, 'contributeOut') && (
        <Card>
          <h2 class="card-title">Share with an open project</h2>
          <p class="small muted">Help others learn {s.name}: copy chosen words and recordings to an open project. This circle stays private.</p>
          <a class="btn" href={`#/s/${s.id}/contribute`} data-testid="go-contribute">
            Choose words to share
          </a>
        </Card>
      )}

      <Card class="stack-sm">
        <h2 class="card-title">Export</h2>
        <p class="small muted">
          {exportable.length} words and phrases as a file{s.visibility === 'open' ? `, under ${s.license}` : ''}. Recordings stay in the app.
        </p>
        <div class="row">
          <button
            class="btn"
            disabled={!exportable.length}
            onClick={() => {
              const rows = exportable.map((e) => ({ meaning: e.meaning, text: e.text, romanization: e.romanization, notes: e.notes, category: categoryTitle(e.category), kind: e.kind, added_by: e.author_name, added_on: e.created_at.slice(0, 10) }));
              downloadFile(`${slug}-${today()}.json`, JSON.stringify({ language: s.name, variant: s.variant, region: s.region, license: s.visibility === 'open' ? s.license : undefined, exported: today(), entries: rows }, null, 2), 'application/json');
            }}
          >
            JSON
          </button>
          <button
            class="btn"
            disabled={!exportable.length}
            onClick={() => {
              const head = ['meaning', 'text', 'romanization', 'notes', 'category', 'kind', 'added_by', 'added_on'];
              const lines = exportable.map((e) => [e.meaning, e.text, e.romanization, e.notes, categoryTitle(e.category), e.kind, e.author_name, e.created_at.slice(0, 10)].map(csvCell).join(','));
              downloadFile(`${slug}-${today()}.csv`, '﻿' + [head.join(','), ...lines].join('\r\n'), 'text/csv');
            }}
          >
            CSV
          </button>
        </div>
      </Card>

      <Card class="stack-sm">
        <h2 class="card-title">{isOwner ? 'Delete' : 'Leave'}</h2>
        <p class="small muted">
          {s.visibility === 'private' ? 'Private circle' : `Open project · ${s.license}`} · started {formatDate(s.created_at.slice(0, 10))}
        </p>
        {isOwner ? (
          <button
            class="btn btn-danger"
            data-testid="delete-space"
            onClick={async () => {
              const typed = prompt(`This deletes ${s.name} for everyone: all words, recordings, goals and progress. Type the language name to confirm.`);
              if (typed === null) return;
              if (typed.trim().toLowerCase() !== s.name.trim().toLowerCase()) return showToast('The name didn’t match. Nothing was deleted.');
              try {
                await api.deleteSpace(s.id);
                showToast('Deleted');
                go('/', true);
              } catch (e) {
                showToast(errorText(e));
              }
            }}
          >
            Delete {s.name}
          </button>
        ) : (
          <button
            class="btn"
            onClick={async () => {
              if (!confirm(`Leave ${s.name}?`)) return;
              try {
                await api.leaveSpace(s.id);
                go('/', true);
              } catch (e) {
                showToast(errorText(e));
              }
            }}
          >
            Leave {s.name}
          </button>
        )}
      </Card>
    </div>
  );
}
