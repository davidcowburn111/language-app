/** Everything recorded in the space, by category; tap to listen. */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import type { Entry, Voice } from '../../api/types';
import { CATEGORIES, categoryTitle } from '../../content/prompts';
import { can, canEditEntry } from '../../domain/permissions';
import { errorText, showToast, user } from '../../state';
import { Badge, Card, Empty } from '../components/common';
import { PlayButton } from '../components/Audio';
import { VoiceList } from '../components/Voices';
import type { SectionProps } from './SpaceScreen';

const STATUS_BADGE: Record<string, [string, 'neutral' | 'warn' | 'bad' | 'good']> = {
  draft: ['draft', 'neutral'],
  pending: ['waiting for review', 'warn'],
  rejected: ['not approved', 'bad'],
};

export function EntryRow({
  e,
  editHref,
  showStatus = true,
  voices = [],
  onRemoveVoice,
}: {
  e: Entry;
  editHref?: string | null;
  showStatus?: boolean;
  voices?: Voice[];
  onRemoveVoice?: (v: Voice) => void;
}) {
  const badge = STATUS_BADGE[e.status];
  return (
    <div class="entry-row" data-testid="entry-row">
      <PlayButton path={e.audio_path} />
      {!e.audio_path && <span class="play-placeholder" aria-hidden="true" />}
      <div class="entry-main">
        <div class="entry-text">{e.text || <span class="muted">(spoken only)</span>}</div>
        {e.romanization && <div class="entry-roman">{e.romanization}</div>}
        <div class="entry-meaning">{e.meaning}</div>
        {e.notes && <div class="small muted">{e.notes}</div>}
        {showStatus && badge && <Badge tone={badge[1]}>{badge[0]}</Badge>}
        {e.status === 'rejected' && e.review_note && <div class="small warn-text">“{e.review_note}”</div>}
        <VoiceList voices={voices} onRemove={onRemoveVoice} />
      </div>
      {editHref && (
        <a class="icon-btn" href={editHref} aria-label="Edit">
          ✎
        </a>
      )}
    </div>
  );
}

export function LibraryScreen({ data, setData }: SectionProps) {
  const [cat, setCat] = useState<string>('all');
  const [q, setQ] = useState('');
  const uid = user.value?.id ?? null;
  const role = data.space.my_role;
  const base = `#/s/${data.space.id}`;
  const query = q.trim().toLowerCase();
  const visible = data.entries.filter(
    (e) => (cat === 'all' || e.category === cat) && (!query || [e.text, e.meaning, e.romanization, e.notes].some((t) => t.toLowerCase().includes(query))),
  );
  const used = new Set(data.entries.map((e) => e.category));
  const groups = CATEGORIES.filter((c) => used.has(c.id));
  const voicesOf = (id: string) => data.voices.filter((v) => v.entry_id === id);
  const removeVoice = can(role, 'review')
    ? async (v: Voice) => {
        if (!confirm(`Remove ${v.speaker_name || 'this'} recording of the word?`)) return;
        try {
          await api.deleteVoice(v);
          setData({ ...data, voices: data.voices.filter((x) => x.id !== v.id) });
          showToast('Voice removed');
        } catch (err) {
          showToast(errorText(err));
        }
      }
    : undefined;

  if (data.entries.length === 0)
    return (
      <Empty icon="📚" title="The library is empty">
        <p>{role === 'student' ? 'Words appear here as your teacher records them.' : 'Words and recordings appear here as they’re added.'}</p>
        {can(role, 'addEntry') && (
          <a class="btn btn-primary" href={`${base}/teach`} data-testid="library-add-first">
            Record your first word
          </a>
        )}
      </Empty>
    );

  return (
    <div class="stack">
      <input type="search" placeholder="Search words and meanings" value={q} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Search the library" />
      <div class="chips" role="group" aria-label="Category">
        <button class={cat === 'all' ? 'chip on' : 'chip'} aria-pressed={cat === 'all'} onClick={() => setCat('all')}>
          All ({data.entries.length})
        </button>
        {groups.map((c) => (
          <button key={c.id} class={cat === c.id ? 'chip on' : 'chip'} aria-pressed={cat === c.id} onClick={() => setCat(c.id)}>
            {c.icon} {c.title}
          </button>
        ))}
      </div>
      {(cat === 'all' ? groups : groups.filter((g) => g.id === cat)).map((g) => {
        const items = visible.filter((e) => e.category === g.id);
        if (!items.length) return null;
        return (
          <section key={g.id}>
            <h2 class="section-title">
              {g.icon} {categoryTitle(g.id)}
            </h2>
            <Card class="list">
              {items.map((e) => (
                <EntryRow key={e.id} e={e} editHref={canEditEntry(role, uid, e) ? `${base}/entry/${e.id}?from=library` : null} voices={voicesOf(e.id)} onRemoveVoice={removeVoice} />
              ))}
            </Card>
          </section>
        );
      })}
      {visible.length === 0 && <p class="muted center">Nothing matches.</p>}
      <p class="small muted center">
        {data.space.visibility === 'open' ? `Shared under ${data.space.license}. Thanks to everyone who contributed.` : 'Only members of this circle can see these words.'}
      </p>
    </div>
  );
}
