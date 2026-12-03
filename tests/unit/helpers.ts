import type { Entry, Review } from '../../src/api/types';

let n = 0;
export function entry(p: Partial<Entry> = {}): Entry {
  n++;
  return {
    id: p.id ?? `e${n}`,
    language_id: 'L',
    prompt_id: null,
    meaning: `meaning ${n}`,
    text: `text ${n}`,
    romanization: '',
    notes: '',
    category: 'greet',
    kind: 'word',
    audio_path: null,
    audio_mime: null,
    status: 'published',
    review_note: '',
    created_by: 'T',
    author_name: 'Teacher',
    source_entry_id: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...p,
  };
}

export function review(entryId: string, p: Partial<Review> = {}): Review {
  return { user_id: 'S', entry_id: entryId, language_id: 'L', box: 1, due_on: '2026-03-02', first_seen: '2026-03-01', reps: 1, lapses: 0, ...p };
}
