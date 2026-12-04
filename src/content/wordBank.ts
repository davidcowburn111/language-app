/**
 * A language's word bank: which built-in prompts its teachers (or an open project's contributors) are
 * asked to answer. Chosen when the language is created and changeable any time: a size (from none to
 * thousands), optionally only some categories, minus single prompts with no equivalent in the language.
 * Prompts that already have an entry are unaffected (the entry stays in the library).
 */
import { CATEGORIES, PROMPTS, type Prompt } from './prompts';

export type WordBankLevel = 0 | 1 | 2 | 3 | 4;

export interface WordBank {
  level: WordBankLevel;
  /** Empty = every category. */
  categories: string[];
  /** Prompts hidden because there's no equivalent (or cleared one by one). */
  skipped: string[];
}

export interface WordBankSize {
  level: WordBankLevel;
  title: string;
  description: string;
  /** Highest prompt level included. */
  maxPromptLevel: number;
}

export const WORD_BANK_SIZES: WordBankSize[] = [
  { level: 0, title: 'None', description: 'Start blank and add only your own words.', maxPromptLevel: 0 },
  { level: 1, title: 'Starter', description: 'The very first words: greetings, family, numbers, yes and no.', maxPromptLevel: 1 },
  { level: 2, title: 'Everyday', description: 'Enough for simple everyday conversation with family.', maxPromptLevel: 3 },
  { level: 3, title: 'Extended', description: 'A solid everyday vocabulary across every topic.', maxPromptLevel: 4 },
  { level: 4, title: 'Comprehensive', description: 'Thousands of words, phrases and sentences.', maxPromptLevel: 5 },
];

/** What spaces created before word banks existed have (the original library). */
export const DEFAULT_WORD_BANK: WordBank = { level: 2, categories: [], skipped: [] };

export function wordBankOf(space: { prompt_level?: number | null; prompt_categories?: string[] | null; skipped_prompts?: string[] | null }): WordBank {
  const level = Math.min(4, Math.max(0, space.prompt_level ?? DEFAULT_WORD_BANK.level)) as WordBankLevel;
  return { level, categories: space.prompt_categories ?? [], skipped: space.skipped_prompts ?? [] };
}

const sizeOf = (level: WordBankLevel) => WORD_BANK_SIZES[level]!;

/** Is a prompt in the word bank, ignoring prompts hidden one by one? */
export function inSize(p: Prompt, level: WordBankLevel, categories: string[]): boolean {
  return p.level <= sizeOf(level).maxPromptLevel && (categories.length === 0 || categories.includes(p.category));
}

/** The prompts a word bank asks for, in library order. */
export function bankPrompts(bank: WordBank): Prompt[] {
  const skipped = new Set(bank.skipped);
  return PROMPTS.filter((p) => inSize(p, bank.level, bank.categories) && !skipped.has(p.id));
}

/** Prompt counts per category for a size (for the pickers). */
export function countsByCategory(level: WordBankLevel): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of PROMPTS) if (inSize(p, level, [])) counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
  return counts;
}

export function countFor(level: WordBankLevel, categories: string[] = []): number {
  return PROMPTS.filter((p) => inSize(p, level, categories)).length;
}

/** Categories that have built-in prompts (everything but "Other"). */
export const BANK_CATEGORIES = CATEGORIES.filter((c) => c.id !== 'other');

/** Rounded for display: "about 1,000". */
export function roughCount(n: number): string {
  if (n < 100) return String(n);
  const step = n < 1000 ? 50 : 100;
  return `about ${(Math.round(n / step) * step).toLocaleString('en')}`;
}
