/** Space details, export, leave and delete. */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import { categoryTitle } from '../../content/prompts';
import { formatDate, today } from '../../domain/dates';
import { can } from '../../domain/permissions';
import { downloadFile } from '../../platform';
import { go, showToast, user, errorText } from '../../state';
import { Card, ErrorNote, Field, useAction } from '../components/common';
import { WordBankPicker } from '../components/WordBank';
import { PROMPT_BY_ID } from '../../content/prompts';
import { WORD_BANK_SIZES, countFor, roughCount, type WordBankLevel } from '../../content/wordBank';
import { teachQueue, activeGoal, wordBank, type SpaceData } from './model';
import { setHidden } from './wordBankActions';
import type { SectionProps } from './SpaceScreen';

/** Teachers and maintainers: how many built-in prompts to work through, and which are hidden. */
function WordBankCard({ data, setData }: { data: SpaceData; setData: (d: SpaceData) => void }) {
  const s = data.space;
  const bank = wordBank(data);
  const [level, setLevel] = useState<WordBankLevel>(bank.level);
  const [cats, setCats] = useState<string[]>(bank.categories);
  const [showHidden, setShowHidden] = useState(false);
  const { busy, error, run } = useAction();
  const { answered, total } = teachQueue(data, activeGoal(data.goals, user.value?.id ?? null), today(), user.value?.id ?? null);
  const changed = level !== bank.level || cats.join() !== bank.categories.join();

  const apply = (l: WordBankLevel, c: string[], message: string) =>
    run(async () => {
      const patch = { prompt_level: l, prompt_categories: l === 0 ? [] : c };
      await api.updateSpace(s.id, patch);
      setData({ ...data, space: { ...s, ...patch } });
      setLevel(l);
      setCats(patch.prompt_categories);
      showToast(message);
    });
  const restore = async (ids: string[]) => {
    const d = await setHidden(data, ids, false);
    if (d) setData(d);
  };

  return (
    <Card class="stack-sm" data-testid="word-bank-card">
      <h2 class="card-title">Word bank</h2>
      <p class="small muted">
        The built-in English prompts the app asks {s.visibility === 'private' ? 'you' : 'contributors'} to say in {s.name}.{' '}
        {total > 0 ? `${answered} of ${total} answered so far. ` : ''}Words you’ve already recorded always stay in the library, whatever you choose here.
      </p>
      <WordBankPicker
        level={level}
        categories={cats}
        onChange={(l, c) => {
          setLevel(l);
          setCats(c);
        }}
      />
      <ErrorNote error={error} />
      <div class="row">
        <button
          class="btn btn-primary"
          disabled={busy || !changed}
          onClick={() => void apply(level, cats, `Word bank: ${WORD_BANK_SIZES[level]!.title.toLowerCase()} (${level === 0 ? 'no prompts' : roughCount(countFor(level, cats))}) ✓`)}
          data-testid="bank-save"
        >
          Save word bank
        </button>
        {bank.level > 0 && (
          <button
            class="btn btn-ghost"
            disabled={busy}
            onClick={() => {
              if (confirm(`Clear the word bank? The app will stop suggesting built-in words. Everything already recorded stays, and you can pick a word bank again any time.`))
                void apply(0, [], 'Word bank cleared. Add your own words any time.');
            }}
            data-testid="bank-clear"
          >
            Clear the word bank
          </button>
        )}
      </div>
      {bank.skipped.length > 0 && (
        <div class="stack-sm">
          <button type="button" class="link" onClick={() => setShowHidden(!showHidden)} aria-expanded={showHidden} data-testid="hidden-toggle">
            {showHidden ? 'Hide the list' : `Hidden: no equivalent (${bank.skipped.length}) ▸`}
          </button>
          {showHidden && (
            <>
              <ul class="list lesson-recap">
                {bank.skipped.map((id) => (
                  <li key={id} class="row-between lesson-recap-row">
                    <span>{PROMPT_BY_ID.get(id)?.text ?? id}</span>
                    <button class="btn btn-small" onClick={() => void restore([id])} data-testid="restore-prompt">
                      Bring back
                    </button>
                  </li>
                ))}
              </ul>
              {bank.skipped.length > 1 && (
                <button class="btn btn-small" onClick={() => void restore(bank.skipped)}>
                  Bring them all back
                </button>
              )}
            </>
          )}
        </div>
      )}
    </Card>
  );
}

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
      <h2 class="section-title" data-testid="settings-heading">
        Settings
      </h2>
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

      {manage && <WordBankCard data={data} setData={setData} />}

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
