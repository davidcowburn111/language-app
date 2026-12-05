import { describe, expect, it } from 'vitest';
import type { Goal, SpaceSummary } from '../../src/api/types';
import { PROMPTS } from '../../src/content/prompts';
import { DEFAULT_WORD_BANK, WORD_BANK_SIZES, bankPrompts, countFor, roughCount, wordBankOf } from '../../src/content/wordBank';
import { lastPractised, planFor, teachQueue, type SpaceData } from '../../src/ui/space/model';
import { entry } from './helpers';

const space = (bank: Partial<SpaceSummary> = {}): SpaceSummary => ({
  id: 'L',
  owner_id: 'T',
  visibility: 'private',
  name: 'Konkani',
  variant: '',
  region: '',
  explain_in: 'English',
  description: '',
  license: '',
  created_at: '',
  my_role: 'teacher',
  entry_count: 0,
  member_count: 1,
  ...bank,
});
const data = (bank: Partial<SpaceSummary> = {}, extra: Partial<SpaceData> = {}): SpaceData => ({ space: space(bank), entries: [], goals: [], settings: [], reviews: [], members: [], voices: [], links: [], answers: [], ...extra });
const goal = (items: string[]): Goal => ({
  id: 'g',
  language_id: 'L',
  title: 'Goal',
  why: '',
  target_date: '2026-12-31',
  template_id: null,
  items,
  shared: true,
  status: 'active',
  created_by: 'T',
  created_at: '',
});

describe('word bank sizes', () => {
  it('grow from none to thousands', () => {
    const counts = WORD_BANK_SIZES.map((s) => countFor(s.level));
    expect(counts[0]).toBe(0);
    for (let i = 1; i < counts.length; i++) expect(counts[i]!).toBeGreaterThan(counts[i - 1]!);
    expect(counts[4]).toBe(PROMPTS.length);
  });

  it('spaces made before word banks keep the original library', () => {
    expect(wordBankOf({})).toEqual(DEFAULT_WORD_BANK);
    expect(countFor(DEFAULT_WORD_BANK.level)).toBe(PROMPTS.filter((p) => p.level <= 3).length);
  });

  it('can be limited to some categories and minus hidden prompts', () => {
    const greet = bankPrompts({ level: 4, categories: ['greet'], skipped: ['greet.hello'] });
    expect(greet.length).toBeGreaterThan(5);
    expect(greet.every((p) => p.category === 'greet')).toBe(true);
    expect(greet.some((p) => p.id === 'greet.hello')).toBe(false);
  });

  it('shows rough counts', () => {
    expect(roughCount(42)).toBe('42');
    expect(roughCount(2478)).toBe('about 2,500');
  });
});

describe('the word bank in practice', () => {
  it('drives what to record next', () => {
    expect(teachQueue(data({ prompt_level: 0 }), null, '2026-03-01', 'T')).toMatchObject({ queue: [], total: 0 });
    const starter = teachQueue(data({ prompt_level: 1, prompt_categories: ['greet'] }), null, '2026-03-01', 'T');
    expect(starter.total).toBe(PROMPTS.filter((p) => p.level === 1 && p.category === 'greet').length);
    expect(starter.queue.every((t) => t.promptId.startsWith('greet.'))).toBe(true);
  });

  it('leaves out hidden prompts, even from goals', () => {
    const d = data({ prompt_level: 0, skipped_prompts: ['greet.goodbye'] }, { goals: [goal(['greet.hello', 'greet.goodbye'])] });
    const q = teachQueue(d, d.goals[0]!, '2026-03-01', 'T');
    expect(q.queue.map((t) => t.promptId)).toEqual(['greet.hello']);
    expect(planFor(d, 'S', '2026-03-01').plan.total).toBe(1);
  });

  it('keeps hidden prompts in a goal once they have an entry', () => {
    const d = data({ skipped_prompts: ['greet.goodbye'] }, { goals: [goal(['greet.hello', 'greet.goodbye'])], entries: [entry({ prompt_id: 'greet.goodbye' })] });
    expect(planFor(d, 'S', '2026-03-01').plan.total).toBe(2);
  });
});

describe('lastPractised', () => {
  const at = (d: string) => new Date(`${d}T10:00:00`).toISOString();
  it('says when a student last practised, from their own reviews only', () => {
    const reviews = [
      { user_id: 'priya', updated_at: at('2026-12-02') },
      { user_id: 'priya', updated_at: at('2026-12-01') },
      { user_id: 'sam', updated_at: at('2026-12-05') },
    ];
    expect(lastPractised(reviews, 'priya', '2026-12-05')).toBe('Last practised 3 days ago');
    expect(lastPractised(reviews, 'sam', '2026-12-05')).toBe('Practised today');
    expect(lastPractised([{ user_id: 'priya', updated_at: at('2026-12-04') }], 'priya', '2026-12-05')).toBe('Last practised yesterday');
    expect(lastPractised(reviews, 'new', '2026-12-05')).toBe('Hasn’t practised yet');
    expect(lastPractised([{ user_id: 'priya' }], 'priya', '2026-12-05')).toBe('Hasn’t practised yet');
  });
});
