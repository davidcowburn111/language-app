import { describe, expect, it } from 'vitest';
import type { SpeakerAnswer, SpeakerLink } from '../../src/api/types';
import {
  addActionFor,
  answerDone,
  answerFilled,
  consentText,
  customKey,
  defaultMessage,
  guessKind,
  itemFromEntry,
  itemFromPrompt,
  itemsFromText,
  linkProgress,
  minutesFor,
  notesFor,
  speakerCredit,
  writingNote,
} from '../../src/domain/speakerLinks';
import { entry } from './helpers';

const answer = (p: Partial<SpeakerAnswer> = {}): SpeakerAnswer => ({
  link_id: 'L1',
  item_key: 'p:greet.hello',
  text: '',
  romanization: '',
  note: '',
  skipped: null,
  audio_path: null,
  audio_mime: null,
  review: 'new',
  updated_at: '2026-12-05T00:00:00Z',
  ...p,
});

const link = (p: Partial<SpeakerLink> = {}): Pick<SpeakerLink, 'status' | 'opened_at' | 'items'> => ({
  status: 'open',
  opened_at: null,
  items: [
    { key: 'p:greet.hello', prompt: 'Hello' },
    { key: 'x:goodnight', prompt: 'Good night' },
    { key: 'e:abc', prompt: 'Water' },
  ],
  ...p,
});

// Same rule as the database (private.valid_link_items).
const validKey = (k: string) => /^[a-z0-9:._-]{1,80}$/.test(k);

describe('speaker links: building the word list', () => {
  it('makes valid, unique keys for typed words', () => {
    const taken = new Set<string>();
    const a = customKey('Good morning!', taken);
    taken.add(a);
    const b = customKey('Good morning?', taken, () => 0.5);
    expect(a).toBe('x:good-morning');
    expect(b).not.toBe(a);
    expect(validKey(a) && validKey(b)).toBe(true);
    expect(validKey(customKey('नमस्कार', new Set()))).toBe(true);
    expect(validKey(customKey('x'.repeat(200), new Set()))).toBe(true);
  });

  it('turns typed lines into items, skipping blanks, bullets and repeats', () => {
    const items = itemsFromText('- Good morning\n\n2. How are you?\nGood morning\n  The monsoon has come early this year  ');
    expect(items.map((i) => i.prompt)).toEqual(['Good morning', 'How are you?', 'The monsoon has come early this year']);
    expect(items.map((i) => i.kind)).toEqual(['phrase', 'sentence', 'sentence']);
    expect(new Set(items.map((i) => i.key)).size).toBe(3);
    // Doesn't repeat what's already on the list.
    expect(itemsFromText('good morning\nThank you', items).map((i) => i.prompt)).toEqual(['Thank you']);
  });

  it('guesses word, phrase or sentence', () => {
    expect(guessKind('water')).toBe('word');
    expect(guessKind('good night')).toBe('phrase');
    expect(guessKind('Where are you going?')).toBe('sentence');
  });

  it('makes items from entries and built-in prompts', () => {
    const e = entry({ id: 'abc', meaning: 'water', kind: 'word', category: 'food' });
    expect(itemFromEntry(e, 'Written: उदक')).toEqual({ key: 'e:abc', prompt: 'water', kind: 'word', category: 'food', hint: 'Written: उदक' });
    expect(itemFromPrompt({ id: 'greet.hello', text: 'Hello', kind: 'word', category: 'greet' }).key).toBe('p:greet.hello');
  });
});

describe('speaker links: progress', () => {
  it('counts answers and what is left to review', () => {
    expect(linkProgress(link(), []).label).toBe('Not opened yet');
    expect(linkProgress(link({ opened_at: '2026-12-05T10:00:00Z' }), []).state).toBe('opened');
    const answers = [answer({ text: 'नमस्कार' }), answer({ item_key: 'x:goodnight', skipped: 'unknown' }), answer({ item_key: 'e:abc', audio_path: 'L1/a.webm' })];
    expect(linkProgress(link({ opened_at: 'x' }), answers)).toMatchObject({ state: 'started', filled: 2, toReview: 0, label: 'In progress · 2 of 3' });
    expect(linkProgress(link({ status: 'submitted' }), answers)).toMatchObject({ state: 'submitted', toReview: 2, label: 'Sent · 2 to review' });
    const reviewed = answers.map((a) => ({ ...a, review: 'added' as const }));
    expect(linkProgress(link({ status: 'submitted' }), reviewed).label).toBe('Sent · all reviewed');
  });

  it('knows what counts as answered', () => {
    expect(answerFilled(answer())).toBe(false);
    expect(answerFilled(answer({ text: '  ' }))).toBe(false);
    expect(answerFilled(answer({ romanization: 'namaskar' }))).toBe(true);
    expect(answerDone(answer({ skipped: 'nosay' }))).toBe(true);
    expect(answerDone(undefined)).toBe(false);
  });

  it('sets expectations for how long it takes', () => {
    expect(minutesFor(1, 'audio')).toBe(1);
    expect(minutesFor(20, 'both')).toBe(8);
  });
});

describe('speaker links: adding answers', () => {
  const item = (key: string) => ({ key, prompt: 'Hello', kind: 'word' as const, category: 'greet' });

  it('makes a new word when there is none', () => {
    expect(addActionFor(answer({ text: 'नमस्कार' }), item('p:greet.hello'), [])).toEqual({ kind: 'new', item: item('p:greet.hello'), promptId: 'greet.hello' });
    expect(addActionFor(answer({ item_key: 'x:hi', text: 'हाय' }), item('x:hi'), [])).toMatchObject({ kind: 'new', promptId: null });
  });

  it('never duplicates a word the space already has for that prompt', () => {
    const draft = entry({ prompt_id: 'greet.hello', status: 'draft' });
    const published = entry({ prompt_id: 'greet.hello', status: 'published', audio_path: 'L/e/a.webm' });
    const rejected = entry({ prompt_id: 'greet.hello', status: 'rejected' });
    expect(addActionFor(answer({ audio_path: 'L1/a.webm' }), item('p:greet.hello'), [draft])).toEqual({ kind: 'main', entry: draft });
    expect(addActionFor(answer({ audio_path: 'L1/a.webm' }), item('p:greet.hello'), [draft, published])).toEqual({ kind: 'voice', entry: published });
    expect(addActionFor(answer({ text: 'x' }), item('p:greet.hello'), [rejected]).kind).toBe('new');
  });

  it('fills a recording, adds another voice, or adds writing to an existing word', () => {
    const silent = entry({ id: 'abc', audio_path: null });
    const voiced = entry({ id: 'abc', audio_path: 'L/abc/a.webm' });
    expect(addActionFor(answer({ item_key: 'e:abc', audio_path: 'L1/x.webm' }), item('e:abc'), [silent]).kind).toBe('main');
    expect(addActionFor(answer({ item_key: 'e:abc', audio_path: 'L1/x.webm' }), item('e:abc'), [voiced]).kind).toBe('voice');
    expect(addActionFor(answer({ item_key: 'e:abc', text: 'उदक' }), item('e:abc'), [voiced]).kind).toBe('writing');
  });

  it('does nothing for skipped answers or deleted words', () => {
    expect(addActionFor(answer({ skipped: 'unknown' }), item('p:greet.hello'), []).kind).toBe('none');
    expect(addActionFor(answer({ item_key: 'e:gone', text: 'x' }), item('e:gone'), []).kind).toBe('none');
    expect(addActionFor(answer({ text: 'x' }), undefined, []).kind).toBe('none');
  });

  it('credits the speaker', () => {
    expect(speakerCredit('Shanta Naik', 'Malvan')).toBe('Voice: Shanta Naik (Malvan)');
    expect(speakerCredit(' ', '')).toBe('Voice: a native speaker');
    expect(notesFor(answer({ note: 'Older people say it' }), 'Shanta', '', 'From a book.')).toBe('From a book.\n“Older people say it”\nVoice: Shanta');
    expect(writingNote(answer({ text: 'उदक', romanization: 'udak' }), 'Shanta', 'Malvan', '')).toBe('Shanta from Malvan writes: उदक (udak)');
    expect(notesFor(answer({ note: 'x'.repeat(3000) }), 'S', '').length).toBe(2000);
  });
});

describe('speaker links: words for the speaker', () => {
  it('writes a friendly first message', () => {
    const m = defaultMessage({ teacher: 'Ravi', language: 'Konkani', variant: 'Malvani', label: 'Aaji', wants: 'audio' });
    expect(m).toContain('Hello Aaji!');
    expect(m).toContain('Konkani (Malvani)');
    expect(m).toContain('record yourself saying each one');
    expect(m.length).toBeLessThanOrEqual(1000);
    expect(defaultMessage({ teacher: '', language: 'Tulu', variant: '', label: '', wants: 'text' })).toMatch(/^Hello! I’m learning Tulu /);
  });

  it('explains how answers will be used', () => {
    expect(consentText({ visibility: 'open', askedBy: 'Ravi', language: 'Konkani', license: 'CC BY-SA 4.0' })).toContain('shared publicly');
    expect(consentText({ visibility: 'private', askedBy: 'Ravi', language: 'Konkani', license: '' })).toContain('Ravi and the people they teach');
  });
});
