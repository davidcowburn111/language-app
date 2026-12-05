/**
 * Speaker links (pure, unit tested): a teacher picks words, sends a one-time link to a native speaker,
 * and the speaker records or writes them without an account. This file builds a link's word list,
 * describes its progress, and decides what adding each answer does.
 */
import type { Entry, EntryKind, LinkItem, LinkWants, SpeakerAnswer, SpeakerAnswerDraft, SpeakerLink, Visibility } from '../api/types';

export const MAX_LINK_ITEMS = 100;

/** Keys: p:<prompt id> (built-in prompt), e:<entry id> (a word already in the space), x:<slug> (typed by the teacher). */
export const promptKey = (promptId: string) => `p:${promptId}`;
export const entryKey = (entryId: string) => `e:${entryId}`;

export function customKey(text: string, taken: Set<string>, random: () => number = Math.random): string {
  const slug =
    text
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'item';
  let key = `x:${slug}`;
  while (taken.has(key)) key = `x:${slug}-${Math.floor(random() * 36 ** 4).toString(36)}`;
  return key;
}

/** Guess word / phrase / sentence from the number of words. */
export function guessKind(text: string): EntryKind {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (/[.?!]$/.test(text.trim()) || words > 5) return 'sentence';
  return words > 1 ? 'phrase' : 'word';
}

/** Turn "one per line" typing into link items (skips blanks and repeats). */
export function itemsFromText(text: string, existing: LinkItem[] = []): LinkItem[] {
  const taken = new Set(existing.map((i) => i.key));
  const seen = new Set(existing.map((i) => i.prompt.trim().toLowerCase()));
  const out: LinkItem[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const prompt = raw.replace(/^\s*[-*•\d.)]+\s+/, '').trim().slice(0, 300);
    if (!prompt || seen.has(prompt.toLowerCase())) continue;
    seen.add(prompt.toLowerCase());
    const key = customKey(prompt, taken);
    taken.add(key);
    out.push({ key, prompt, kind: guessKind(prompt), category: 'other' });
  }
  return out;
}

export function itemFromEntry(e: Pick<Entry, 'id' | 'meaning' | 'kind' | 'category' | 'notes'>, hint?: string): LinkItem {
  return { key: entryKey(e.id), prompt: e.meaning.slice(0, 300), kind: e.kind, category: e.category, ...(hint ? { hint: hint.slice(0, 300) } : {}) };
}

export function itemFromPrompt(p: { id: string; text: string; hint?: string; kind: EntryKind; category: string }): LinkItem {
  return { key: promptKey(p.id), prompt: p.text.slice(0, 300), kind: p.kind, category: p.category, ...(p.hint ? { hint: p.hint.slice(0, 300) } : {}) };
}

/** Has the speaker given something for this word (a recording or some writing)? */
export const answerFilled = (a: Pick<SpeakerAnswerDraft, 'audio_path' | 'text' | 'romanization'> | undefined | null) =>
  !!a && (!!a.audio_path || !!a.text.trim() || !!a.romanization.trim());

/** Answered or deliberately skipped. */
export const answerDone = (a: SpeakerAnswerDraft | undefined | null) => answerFilled(a) || !!a?.skipped;

export type LinkState = 'waiting' | 'opened' | 'started' | 'submitted' | 'closed';

export interface LinkProgress {
  state: LinkState;
  /** Words with a recording or writing. */
  filled: number;
  /** Answers the teacher hasn't added or dismissed yet (only counts once submitted or closed). */
  toReview: number;
  total: number;
  label: string;
}

export function linkProgress(link: Pick<SpeakerLink, 'status' | 'opened_at' | 'items'>, answers: SpeakerAnswer[]): LinkProgress {
  const total = link.items.length;
  const filled = answers.filter(answerFilled).length;
  const done = link.status !== 'open';
  const toReview = done ? answers.filter((a) => a.review === 'new' && answerFilled(a)).length : 0;
  const state: LinkState = link.status === 'submitted' ? 'submitted' : link.status === 'closed' ? 'closed' : filled > 0 ? 'started' : link.opened_at ? 'opened' : 'waiting';
  const label = {
    waiting: 'Not opened yet',
    opened: 'Opened',
    started: `In progress · ${filled} of ${total}`,
    submitted: toReview ? `Sent · ${toReview} to review` : `Sent · all reviewed`,
    closed: 'Closed',
  }[state];
  return { state, filled, toReview, total, label };
}

/** A first message the teacher can edit. */
export function defaultMessage(opts: { teacher: string; language: string; variant: string; label: string; wants: LinkWants }): string {
  const hello = opts.label.trim() ? `Hello ${opts.label.trim()}!` : 'Hello!';
  const lang = opts.variant.trim() ? `${opts.language} (${opts.variant.trim()})` : opts.language;
  const how = { both: 'record yourself saying each one and write it if you like', audio: 'record yourself saying each one', text: 'write how you say each one' }[opts.wants];
  return `${hello} I’m learning ${lang} and would love to learn it the way you say it. Could you ${how}? It only takes a few minutes. Thank you!${
    opts.teacher.trim() ? `\n— ${opts.teacher.trim()}` : ''
  }`;
}

/** What the speaker agrees to before they start. */
export function consentText(opts: { visibility: Visibility; askedBy: string; language: string; license: string }): string {
  const who = opts.askedBy.trim() || 'The person who sent this link';
  return opts.visibility === 'open'
    ? `My recordings and writing will be shared publicly in the ${opts.language} open project under ${opts.license || 'CC BY-SA 4.0'}, with my name, so anyone can learn from them.`
    : `${who} and the people they teach in their private ${opts.language} circle can hear my recordings and read what I wrote, to learn from.`;
}

export const speakerCredit = (name: string, place: string) => `Voice: ${name.trim() || 'a native speaker'}${place.trim() ? ` (${place.trim()})` : ''}`;

export type AddAction =
  /** No word yet: make one from the answer. */
  | { kind: 'new'; item: LinkItem; promptId: string | null }
  /** The word has no recording yet: the speaker's becomes its recording (and fills empty writing). */
  | { kind: 'main'; entry: Entry }
  /** The word already has a recording: keep this one as another voice. */
  | { kind: 'voice'; entry: Entry }
  /** Only writing, for a word that has a recording: add it to the word's notes (or fill empty writing). */
  | { kind: 'writing'; entry: Entry }
  /** Skipped or empty. */
  | { kind: 'none' };

/**
 * What "Add" does with one answer. Entries are those the teacher can see; a built-in prompt that already
 * has an entry (any status) is treated as that entry, so answers never make duplicates.
 */
export function addActionFor(answer: SpeakerAnswerDraft, item: LinkItem | undefined, entries: Entry[]): AddAction {
  if (!item || !answerFilled(answer)) return { kind: 'none' };
  let entry: Entry | undefined;
  let promptId: string | null = null;
  if (item.key.startsWith('e:')) entry = entries.find((e) => e.id === item.key.slice(2));
  else if (item.key.startsWith('p:')) {
    promptId = item.key.slice(2);
    const forPrompt = entries.filter((e) => e.prompt_id === promptId && e.status !== 'rejected');
    entry = forPrompt.find((e) => e.status === 'published') ?? forPrompt[0];
  }
  if (!entry) return item.key.startsWith('e:') ? { kind: 'none' } : { kind: 'new', item, promptId };
  if (answer.audio_path) return entry.audio_path ? { kind: 'voice', entry } : { kind: 'main', entry };
  return { kind: 'writing', entry };
}

export const ADD_LABEL: Record<AddAction['kind'], string> = {
  new: 'Add as a new word',
  main: 'Use as the recording',
  voice: 'Add as another voice',
  writing: 'Add their writing',
  none: '',
};

/** Notes for a word made from a speaker's answer. */
export function notesFor(answer: Pick<SpeakerAnswerDraft, 'note'>, name: string, place: string, existing = ''): string {
  const parts = [existing.trim(), answer.note.trim() ? `“${answer.note.trim()}”` : '', speakerCredit(name, place)].filter(Boolean);
  return parts.join('\n').slice(0, 2000);
}

/** A speaker's writing added to a word that already has writing. */
export function writingNote(answer: Pick<SpeakerAnswerDraft, 'text' | 'romanization' | 'note'>, name: string, place: string, existing: string): string {
  const said = [answer.text.trim(), answer.romanization.trim() ? `(${answer.romanization.trim()})` : ''].filter(Boolean).join(' ');
  const who = `${name.trim() || 'A native speaker'}${place.trim() ? ` from ${place.trim()}` : ''}`;
  const line = `${who} writes: ${said}${answer.note.trim() ? ` — “${answer.note.trim()}”` : ''}`;
  return [existing.trim(), line].filter(Boolean).join('\n').slice(0, 2000);
}

/** Roughly how long a link takes, to set expectations on the speaker's first screen. */
export function minutesFor(items: number, wants: LinkWants): number {
  const per = wants === 'text' ? 15 : wants === 'audio' ? 15 : 25;
  return Math.max(1, Math.round((items * per) / 60));
}

/** Storage-safe file name part for an item key. */
export const fileSafe = (key: string) => key.replace(/[^a-z0-9._-]/gi, '_').slice(0, 60);
