/** Add or edit an entry: write it, romanize it, record it, add notes. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../../api';
import type { Entry, EntryKind, EntryStatus, Role } from '../../api/types';
import { CATEGORIES, PROMPT_BY_ID } from '../../content/prompts';
import { today } from '../../domain/dates';
import { can, canEditEntry, effectiveStatus } from '../../domain/permissions';
import { go, setLeaveGuard, showToast, user } from '../../state';
import { Card, ErrorNote, Field, useAction } from '../components/common';
import { Recorder, type Clip } from '../components/Audio';
import { activeGoal, teachQueue } from './model';
import type { SectionProps } from './SpaceScreen';
import { setHidden } from './wordBankActions';
import { needsVoice } from '../../domain/importFile';

export function EntryEditor({ data, setData, updateData, entryId, promptId, voice = false, from = null }: SectionProps & { entryId: string | null; promptId: string | null; voice?: boolean; from?: string | null }) {
  const uid = user.value?.id ?? null;
  const role = data.space.my_role;
  const existing = entryId ? (data.entries.find((e) => e.id === entryId) ?? null) : promptId ? (data.entries.find((e) => e.prompt_id === promptId && e.status === 'draft' && e.created_by === uid) ?? null) : null;
  const prompt = PROMPT_BY_ID.get(existing?.prompt_id ?? promptId ?? '') ?? null;
  const base = `/s/${data.space.id}`;

  const [meaning, setMeaning] = useState(existing?.meaning ?? prompt?.text ?? '');
  const [text, setText] = useState(existing?.text ?? '');
  const [roman, setRoman] = useState(existing?.romanization ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [category, setCategory] = useState(existing?.category ?? prompt?.category ?? 'other');
  const [kind, setKind] = useState<EntryKind>(existing?.kind ?? prompt?.kind ?? 'word');
  const [clip, setClip] = useState<Clip | null>(null);
  const [audioPath, setAudioPath] = useState<string | null>(existing?.audio_path ?? null);
  const { busy, error, run } = useAction();
  const meaningRef = useRef<HTMLInputElement>(null);
  // Leaving with a new recording or typed changes asks first (a speaker's voice is hard to get again).
  const dirty =
    !!clip ||
    text !== (existing?.text ?? '') ||
    roman !== (existing?.romanization ?? '') ||
    notes !== (existing?.notes ?? '') ||
    (audioPath ?? null) !== (existing?.audio_path ?? null) ||
    meaning !== (existing?.meaning ?? prompt?.text ?? '');
  const latest = useRef({ dirty, clip: !!clip });
  latest.current = { dirty, clip: !!clip };
  useEffect(() => {
    setLeaveGuard(() =>
      latest.current.clip ? 'Discard your new recording? It hasn’t been saved.' : latest.current.dirty ? 'Leave without saving your changes?' : null,
    );
    return () => setLeaveGuard(null);
  }, []);
  const leaveSaved = () => setLeaveGuard(null);
  // "Needs your voice": imported drafts, recorded one after another.
  const voiceList = voice && existing ? needsVoice(data.entries, uid) : [];
  const voiceNext = (entries: Entry[]) => {
    const list = needsVoice(entries, uid);
    const at = voiceList.findIndex((e) => e.id === existing?.id);
    return list.find((e) => e.id !== existing?.id && voiceList.findIndex((v) => v.id === e.id) > at) ?? list.find((e) => e.id !== existing?.id) ?? null;
  };
  const goNextVoice = (entries: Entry[]) => {
    const n = voiceNext(entries);
    go(n ? `${base}/entry/${n.id}?voice=1` : `${base}/teach`, true);
  };

  if (!can(role, 'addEntry') || (existing && !canEditEntry(role, uid, existing))) return <p class="muted">You can’t edit this.</p>;

  const isOpen = data.space.visibility === 'open';
  const save = (status: EntryStatus, next: boolean) =>
    void run(async () => {
      if (!meaning.trim()) {
        meaningRef.current?.focus();
        throw new Error('Add what it means.');
      }
      if (status !== 'draft' && !text.trim() && !clip && !audioPath) throw new Error('Write it or record it (or both).');
      let entry: Entry = await api.saveEntry({
        id: existing?.id,
        language_id: data.space.id,
        prompt_id: existing?.prompt_id ?? promptId ?? null,
        meaning: meaning.trim(),
        text: text.trim(),
        romanization: roman.trim(),
        notes: notes.trim(),
        category,
        kind,
        status,
      });
      if (clip) entry = await api.uploadAudio(entry, clip.blob, clip.mime);
      else if (existing?.audio_path && !audioPath) entry = await api.removeAudio(entry);
      const entries = existing ? data.entries.map((e) => (e.id === entry.id ? entry : e)) : [...data.entries, entry];
      const newData = { ...data, entries };
      setData(newData);
      leaveSaved();
      const real = effectiveStatus(role, status);
      showToast(real === 'draft' ? 'Draft saved' : real === 'pending' ? 'Sent for review ✓' : 'Saved ✓');
      if (next && voice) goNextVoice(entries);
      else if (next) {
        const q = teachQueue(newData, activeGoal(newData.goals, uid), today(), uid).queue;
        const n = q.find((t) => t.promptId !== entry.prompt_id);
        go(n ? `${base}/entry/new?prompt=${encodeURIComponent(n.promptId)}` : `${base}/teach`, true);
      } else go(`${base}/${existing && from !== 'teach' ? 'library' : 'teach'}`);
    });

  const remove = () =>
    void run(async () => {
      if (!existing || !confirm('Delete this entry and its recording?')) return;
      await api.deleteEntry(existing.id);
      leaveSaved();
      setData({ ...data, entries: data.entries.filter((e) => e.id !== existing.id), reviews: data.reviews.filter((r) => r.entry_id !== existing.id) });
      showToast('Deleted');
      go(`${base}/library`);
    });

  const publishLabel = publishLabelFor(isOpen, role);

  // No word for this in the language: hide the prompt from the word bank and move on.
  const noEquivalent = () =>
    void run(async () => {
      if (!prompt) return;
      const d = await setHidden(data, [prompt.id], true, updateData);
      if (!d) return;
      setData(d);
      const n = teachQueue(d, activeGoal(d.goals, uid), today(), uid).queue.find((t) => t.promptId !== prompt.id);
      go(n ? `${base}/entry/new?prompt=${encodeURIComponent(n.promptId)}` : `${base}/teach`, true);
    });

  const isNew = !existing;
  const nextFlow = isNew || voiceList.length > 0;
  const skipNext = () => {
    if (voiceList.length > 0) return goNextVoice(data.entries);
    const q = teachQueue(data, activeGoal(data.goals, uid), today(), uid).queue;
    const i = q.findIndex((t) => t.promptId === promptId);
    const n = q[i + 1];
    go(n ? `${base}/entry/new?prompt=${encodeURIComponent(n.promptId)}` : `${base}/teach`, true);
  };
  const meaningField = (
    <Field label={`Meaning in ${data.space.explain_in}`} hint={prompt ? undefined : 'What it means, the way you’d explain it to a learner.'}>
      <input ref={meaningRef} name="meaning" required value={meaning} onInput={(e) => setMeaning(e.currentTarget.value)} data-testid="entry-meaning" />
    </Field>
  );

  return (
    <form class="stack" onSubmit={(e) => (e.preventDefault(), save('published', nextFlow))}>
      {voiceList.length > 0 && (
        <p class="callout-inline" data-testid="voice-banner">
          🎙 Needs your voice: {voiceList.length} left. Record it, check the writing, then {publishLabelFor(isOpen, role).toLowerCase()} and go to the next.
        </p>
      )}
      {prompt ? (
        <Card class="prompt-card">
          <span class="small muted">In {data.space.name}{data.space.variant ? ` (${data.space.variant})` : ''}, how do you say…</span>
          <p class="prompt-text" data-testid="prompt-text">
            {prompt.text}
          </p>
          {prompt.hint && <p class="small muted">{prompt.hint}</p>}
          {isNew && can(role, 'review') && (
            <button type="button" class="btn btn-ghost btn-small" onClick={noEquivalent} disabled={busy} data-testid="entry-no-equivalent">
              There’s no word for this in {data.space.name}: hide it
            </button>
          )}
        </Card>
      ) : (
        <h2 class="section-title" data-testid="entry-heading">
          {isNew ? 'Add your own word' : existing?.meaning ? `Edit “${existing.meaning}”` : 'Edit word'}
        </h2>
      )}
      <Card class="stack">
        {!prompt && meaningField}
        <Field label="Record it" hint="Say it the way you would naturally. Up to 30 seconds." group>
          <Recorder clip={clip} onClip={setClip} existing={audioPath} onRemoveExisting={() => setAudioPath(null)} />
        </Field>
        <Field label="Write it" hint="In your script. Leave empty if the language isn’t written.">
          <input name="text" value={text} onInput={(e) => setText(e.currentTarget.value)} lang="" data-testid="entry-text" />
        </Field>
        <Field label="How it sounds in English letters (optional)">
          <input name="romanization" value={roman} onInput={(e) => setRoman(e.currentTarget.value)} data-testid="entry-roman" />
        </Field>
        {prompt && meaningField}
        <Field label="Notes (optional)" hint="When to use it, who you’d say it to, the literal meaning…">
          <textarea name="notes" rows={2} value={notes} onInput={(e) => setNotes(e.currentTarget.value)} />
        </Field>
        {!prompt && (
          <div class="two-col">
            <Field label="Category">
              <select value={category} onChange={(e) => setCategory(e.currentTarget.value)}>
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Kind">
              <select value={kind} onChange={(e) => setKind(e.currentTarget.value as EntryKind)}>
                <option value="word">Word</option>
                <option value="phrase">Phrase</option>
                <option value="sentence">Sentence</option>
              </select>
            </Field>
          </div>
        )}
      </Card>
      <ErrorNote error={error} />
      {/* Less common choices, away from the main buttons. */}
      <div class="actions-col secondary-actions">
        {nextFlow && (
          <button class="btn btn-ghost" type="button" disabled={busy} onClick={() => save('published', false)} data-testid="save-entry">
            {publishLabel} and finish
          </button>
        )}
        {(isNew || existing?.status === 'draft') && (
          <button class="btn btn-ghost" type="button" disabled={busy} onClick={() => save('draft', false)} data-testid="save-draft">
            Keep as a draft (record later)
          </button>
        )}
        {existing && (
          <button class="btn btn-ghost danger-text" type="button" disabled={busy} onClick={remove} data-testid="delete-entry">
            Delete this word
          </button>
        )}
      </div>
      {/* The main buttons stay in reach at the bottom of the screen. */}
      <div class="action-bar">
        {nextFlow && (promptId || voiceList.length > 0) && (
          <button class="btn" type="button" disabled={busy} onClick={skipNext} data-testid={voiceList.length > 0 ? 'voice-skip' : 'skip'}>
            Skip
          </button>
        )}
        {nextFlow ? (
          <button class="btn btn-primary grow" disabled={busy} type="submit" data-testid="save-next">
            {busy ? 'Saving…' : `${publishLabel} & next ›`}
          </button>
        ) : (
          <button class="btn btn-primary grow" type="button" disabled={busy} onClick={() => save('published', false)} data-testid="save-entry">
            {busy ? 'Saving…' : existing?.status === 'draft' && publishLabel === 'Save' ? 'Publish' : publishLabel}
          </button>
        )}
      </div>
    </form>
  );
}

function publishLabelFor(isOpen: boolean, role: Role | null): string {
  return isOpen && !can(role, 'publish') ? 'Send for review' : 'Save';
}
