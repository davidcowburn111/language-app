import { describe, expect, it } from 'vitest';
import { claudeImportPrompt } from '../../src/content/importPrompt';
import {
  CHECKED_BY_DEFAULT,
  ImportError,
  analyseImport,
  draftsFor,
  matchPrompt,
  needsVoice,
  parseImport,
  sourceCredit,
  type ImportItem,
} from '../../src/domain/importFile';
import { entry } from './helpers';

const file = (entries: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    format: 'language-app-import',
    version: 1,
    language: 'Konkani',
    source: { title: 'A Konkani Primer', author: 'R. Author', year: '1910', kind: 'textbook' },
    entries,
    ...extra,
  });

const item = (p: Partial<ImportItem>): ImportItem => ({
  text: 'x',
  romanization: '',
  meaning: 'x',
  kind: 'word',
  category: 'other',
  notes: '',
  example: '',
  page: '',
  quote: '',
  evidence: 'glossed',
  prompt_id: null,
  ...p,
});

describe('reading an import file', () => {
  it('reads entries and the source, filling in defaults', () => {
    const r = parseImport(file([{ text: 'उदक', romanization: 'udak', meaning: 'water', category: 'Food & drink', page: 12, evidence: 'glossed' }, { text: 'देव बरें करूं', meaning: 'Thank you' }]));
    expect(r.source).toMatchObject({ title: 'A Konkani Primer', author: 'R. Author', year: '1910' });
    expect(r.items).toHaveLength(2);
    expect(r.items[0]).toMatchObject({ text: 'उदक', romanization: 'udak', category: 'food', page: '12', kind: 'word' });
    expect(r.items[1]).toMatchObject({ kind: 'phrase', category: 'other', evidence: 'glossed' });
    expect(r.problems).toEqual([]);
  });

  it('finds the JSON inside a chat reply, and joins parts pasted together', () => {
    const reply = `Here's part 1:\n\`\`\`json\n${file([{ text: 'a', meaning: 'one' }])}\n\`\`\`\nAnd part 2:\n\`\`\`json\n${file([{ text: 'b', meaning: 'two' }])}\n\`\`\`\nDone up to page 40.`;
    const r = parseImport(reply);
    expect(r.items.map((i) => i.text)).toEqual(['a', 'b']);
    expect(r.source.title).toBe('A Konkani Primer');
  });

  it('lists entries it can’t use instead of failing', () => {
    const r = parseImport(file([{ text: 'a' }, { meaning: 'lonely meaning' }, { text: 'ok', meaning: 'fine' }, { text: 'b', meaning: 'x'.repeat(501) }]));
    expect(r.items.map((i) => i.text)).toEqual(['ok']);
    expect(r.problems.map((p) => [p.n, p.message])).toEqual([
      [1, 'No meaning given.'],
      [2, 'Nothing in the language itself.'],
      [4, 'Meaning is longer than 500 characters.'],
    ]);
  });

  it('explains what’s wrong with files it can’t read', () => {
    expect(() => parseImport('')).toThrow(ImportError);
    expect(() => parseImport('hello there')).toThrow(/doesn’t look like Claude’s word list/);
    expect(() => parseImport('{"format":"language-app-import","entries":[{"text":"a"')).toThrow(/cut off or incomplete/);
    expect(() => parseImport('{"format":"something-else","entries":[]}')).toThrow(/something-else/);
    expect(() => parseImport(file([], { version: 9 }))).toThrow(/newer version/);
    expect(() => parseImport('{"words2":[]}')).toThrow(/no list of words/);
  });

  it('accepts a bare list of entries', () => {
    expect(parseImport('[{"text":"a","meaning":"one"}]').items).toHaveLength(1);
  });
});

describe('matching built-in prompts', () => {
  it('matches meanings loosely but only when they clearly match', () => {
    expect(matchPrompt('Water', 'other', 'word')?.id).toBeTruthy();
    expect(matchPrompt('to eat', 'verbs', 'word')?.id).toBe('verbs.eat');
    expect(matchPrompt('look', 'verbs', 'word')?.id).toBe('verbs.see');
    expect(matchPrompt('hello (to an elder)', 'greet', 'phrase')?.id).toBe('greet.hello_elder');
    expect(matchPrompt('hello; hi', 'greet', 'word')?.id).toBe('greet.hello');
    expect(matchPrompt('a thing nobody would prompt for', 'other', 'word')).toBeNull();
  });
});

describe('checking an import against the space', () => {
  it('fills prompts, adds new words, flags conflicts and skips repeats and guesses', () => {
    const existing = [entry({ prompt_id: 'greet.hello', meaning: 'Hello', text: 'नमस्कार' }), entry({ meaning: 'Grandmother’s village', text: 'गांव' }), entry({ meaning: 'old', text: 'पोरनें', status: 'rejected' })];
    const items = [
      item({ text: 'उदक', meaning: 'to eat' }), // fills verbs.eat
      item({ text: 'हांव', meaning: 'Hello' }), // hello already has a different word
      item({ text: 'नमस्कार', meaning: 'hello' }), // already have it
      item({ text: 'खूब', meaning: 'many dances' }), // new
      item({ text: 'खूब', meaning: 'Many dances.' }), // same again in this file
      item({ text: 'पोरनें', meaning: 'old' }), // only a rejected entry: new
      item({ text: 'वाडो', meaning: 'grandmother’s village' }), // own word with a different form
      item({ text: 'माय', meaning: 'maybe a cat', evidence: 'inferred' }),
      item({ text: 'खावप', meaning: 'eat' }), // second form for verbs.eat in the same book
    ];
    const a = analyseImport(items, existing);
    expect(a.map((x) => x.status)).toEqual(['prompt', 'conflict', 'have', 'new', 'repeat', 'new', 'conflict', 'guess', 'new']);
    expect(a[0]!.prompt?.id).toBe('verbs.eat');
    expect(a[1]!.existing?.text).toBe('नमस्कार');
    expect(a.filter((x) => CHECKED_BY_DEFAULT.has(x.status))).toHaveLength(4);
  });

  it('compares by romanization when there is no written form', () => {
    const a = analyseImport([item({ text: '', romanization: 'Udak!', meaning: 'water (drinking)' })], [entry({ text: '', romanization: 'udak', meaning: 'Water (drinking)' })]);
    expect(a[0]!.status).toBe('have');
  });

  it('builds drafts with the source credited, linking only prompt matches', () => {
    const source = { title: 'A Konkani Primer', author: 'R. Author', year: '1910', kind: '', pronunciation_key: '' };
    const items = [item({ text: 'उदक', meaning: 'to eat', page: '12', example: 'उदक खा — eat it' }), item({ text: 'हांव', meaning: 'Hello', evidence: 'aligned' }), item({ text: 'अ', meaning: 'one', notes: 'n'.repeat(3000) })];
    const a = analyseImport(items, [entry({ prompt_id: 'greet.hello', meaning: 'Hello', text: 'नमस्कार' })]);
    const drafts = draftsFor(a, source, 'L');
    expect(drafts).toHaveLength(3);
    expect(drafts[0]).toMatchObject({ prompt_id: 'verbs.eat', category: 'verbs', status: 'draft', language_id: 'L' });
    expect(drafts[0]!.notes).toBe('Example: उदक खा — eat it\nFrom “A Konkani Primer” (R. Author, 1910), p. 12.');
    expect(drafts[1]).toMatchObject({ prompt_id: null, meaning: 'Hello' });
    expect(drafts[1]!.notes).toBe('From a side-by-side translation in “A Konkani Primer” (R. Author, 1910).');
    expect(drafts[2]!.notes.length).toBeLessThanOrEqual(2000);
    expect(drafts[2]!.notes.endsWith('(R. Author, 1910).')).toBe(true);
    expect(draftsFor(analyseImport([item({ evidence: 'inferred' })], []), source, 'L')).toEqual([]);
  });

  it('credits sources without an author or year', () => {
    expect(sourceCredit({ title: 'Hymns', author: '', year: '', kind: '', pronunciation_key: '' }, { page: '', evidence: 'glossed' })).toBe('From “Hymns”.');
    expect(sourceCredit({ title: '', author: '', year: '', kind: '', pronunciation_key: '' }, { page: '3', evidence: 'glossed' })).toBe('');
  });

  it('lists your drafts that still need a recording', () => {
    const list = needsVoice([entry({ status: 'draft' }), entry({ status: 'draft', audio_path: 'a.webm' }), entry({ status: 'draft', created_by: 'X' }), entry({ status: 'published' })], 'T');
    expect(list).toHaveLength(1);
  });
});

describe('the instructions for Claude', () => {
  it('names the language and includes the format, categories and evidence rules', () => {
    const p = claudeImportPrompt({ name: 'Konkani', variant: 'Malvani', explain_in: 'English' });
    expect(p).toContain('Konkani (Malvani)');
    expect(p).toContain('"format": "language-app-import"');
    expect(p).toContain('glossed');
    expect(p).toContain('faith');
    expect(p).toContain('Never make one up');
    // The example in the instructions is itself a valid file.
    const json = p.slice(p.indexOf('{'));
    expect(parseImport(json).items).toHaveLength(1);
  });
});
