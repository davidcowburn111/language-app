/** Open projects: maintainers approve or reject what contributors add. */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import type { Entry } from '../../api/types';
import { categoryTitle } from '../../content/prompts';
import { formatDate } from '../../domain/dates';
import { can } from '../../domain/permissions';
import { showToast, errorText } from '../../state';
import { Card, Empty } from '../components/common';
import { PlayButton } from '../components/Audio';
import type { SectionProps } from './SpaceScreen';

function ReviewCard({ e, onDone }: { e: Entry; onDone: (approved: boolean, note: string) => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (approve: boolean) => {
    setBusy(true);
    try {
      await api.reviewEntry(e.id, approve, approve ? '' : note.trim());
      onDone(approve, note.trim());
    } catch (err) {
      showToast(errorText(err));
      setBusy(false);
    }
  };
  return (
    <Card class="stack review-card" data-testid="review-card">
      <div class="small muted">
        {e.author_name || 'Someone'} · {categoryTitle(e.category)} · {formatDate(e.created_at.slice(0, 10))}
        {e.source_entry_id && ' · from a private circle'}
      </div>
      <div class="entry-row">
        <PlayButton path={e.audio_path} />
        <div class="entry-main">
          <div class="entry-text">{e.text || <span class="muted">(spoken only)</span>}</div>
          {e.romanization && <div class="entry-roman">{e.romanization}</div>}
          <div class="entry-meaning">{e.meaning}</div>
          {e.notes && <div class="small muted">{e.notes}</div>}
        </div>
      </div>
      {rejecting ? (
        <>
          <textarea rows={2} placeholder="What should change? (shown to the contributor)" value={note} onInput={(ev) => setNote(ev.currentTarget.value)} />
          <div class="row">
            <button class="btn btn-danger" disabled={busy} onClick={() => void act(false)}>
              Not approved
            </button>
            <button class="btn btn-ghost" onClick={() => setRejecting(false)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div class="row">
          <button class="btn btn-primary" disabled={busy} onClick={() => void act(true)} data-testid="approve">
            Approve
          </button>
          <button class="btn" disabled={busy} onClick={() => setRejecting(true)} data-testid="reject">
            Reject…
          </button>
        </div>
      )}
    </Card>
  );
}

export function ReviewScreen({ data, setData }: SectionProps) {
  if (!can(data.space.my_role, 'review')) return <p class="muted">Only maintainers review additions.</p>;
  const pending = data.entries.filter((e) => e.status === 'pending').sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (!pending.length)
    return (
      <Empty icon="✅" title="Nothing waiting">
        <p>New additions from contributors appear here for you to check before everyone can see them.</p>
      </Empty>
    );
  return (
    <div class="stack">
      <p class="muted">Listen to each one and check the spelling and meaning. Approved words become part of the open library.</p>
      {pending.map((e) => (
        <ReviewCard
          key={e.id}
          e={e}
          onDone={(approved, note) => {
            showToast(approved ? 'Approved ✓' : 'Sent back to the contributor');
            setData({ ...data, entries: data.entries.map((x) => (x.id === e.id ? { ...x, status: approved ? 'published' : 'rejected', review_note: note } : x)) });
          }}
        />
      ))}
    </div>
  );
}
