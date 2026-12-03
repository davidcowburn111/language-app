import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATEGORIES, PROMPTS } from '../../src/content/prompts';
import { GOAL_TEMPLATES, templateItems } from '../../src/content/goals';

// Entries and goals point at prompt ids, so an id must never disappear. Add new ids to the end of
// prompt-ids.txt when you add prompts.
const snapshot = readFileSync(join(__dirname, 'prompt-ids.txt'), 'utf8').split('\n').filter(Boolean);

describe('prompt library', () => {
  it('has unique ids in the "category.slug" form', () => {
    const ids = PROMPTS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of PROMPTS) {
      expect(p.id).toMatch(/^[a-z]+\.[a-z0-9_]+$/);
      expect(p.id.startsWith(`${p.category}.`)).toBe(true);
      expect(CATEGORIES.some((c) => c.id === p.category)).toBe(true);
      expect(p.text.trim()).not.toBe('');
    }
  });

  it('never loses an id that entries may point at', () => {
    const ids = new Set(PROMPTS.map((p) => p.id));
    const missing = snapshot.filter((id) => !ids.has(id));
    expect(missing).toEqual([]);
    const unrecorded = PROMPTS.map((p) => p.id).filter((id) => !snapshot.includes(id));
    expect(unrecorded, 'add new prompt ids to tests/unit/prompt-ids.txt').toEqual([]);
  });

  it('has a decent library to start from', () => {
    expect(PROMPTS.length).toBeGreaterThanOrEqual(300);
  });
});

describe('goal templates', () => {
  it('have unique ids and only point at real prompts', () => {
    const ids = GOAL_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    const all = new Set(PROMPTS.map((p) => p.id));
    for (const t of GOAL_TEMPLATES) {
      for (const p of t.plus ?? []) expect(all.has(p), `${t.id}: ${p}`).toBe(true);
      const items = templateItems(t);
      expect(items.length).toBeGreaterThan(15);
      expect(new Set(items).size).toBe(items.length);
    }
  });

  it('puts easier words before sentences', () => {
    const items = templateItems(GOAL_TEMPLATES[0]!);
    const kinds = items.map((id) => PROMPTS.find((p) => p.id === id)!);
    const firstSentence = kinds.findIndex((p) => p.kind === 'sentence' && p.level === 1);
    const lastWordL1 = kinds.map((p) => p.kind === 'word' && p.level === 1).lastIndexOf(true);
    expect(lastWordL1).toBeLessThan(firstSentence);
  });
});
