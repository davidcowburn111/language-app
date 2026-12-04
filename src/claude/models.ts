/**
 * The Claude models someone can choose for reading books with their own API key, what they cost, and a
 * rough estimate before anything is sent. Prices are per million tokens, in US dollars.
 */
export type ModelId = 'claude-opus-5-5' | 'claude-sonnet-5-5' | 'claude-haiku-5-5';

export interface ModelChoice {
  id: ModelId;
  title: string;
  name: string;
  description: string;
  input: number;
  output: number;
}

export const MODELS: ModelChoice[] = [
  { id: 'claude-opus-5-5', title: 'Most accurate', name: 'Claude Opus', description: 'Claude Opus: best for hard-to-read scans and uncommon scripts.', input: 4, output: 20 },
  { id: 'claude-sonnet-5-5', title: 'Balanced', name: 'Claude Sonnet', description: 'Claude Sonnet: about half the price.', input: 2, output: 10 },
  { id: 'claude-haiku-5-5', title: 'Cheapest', name: 'Claude Haiku', description: 'Claude Haiku: a fraction of the price, for clean printed text.', input: 0.1, output: 0.5 },
];
export const DEFAULT_MODEL: ModelId = 'claude-opus-5-5';
export const modelChoice = (id: string): ModelChoice => MODELS.find((m) => m.id === id) ?? MODELS[0]!;

/**
 * Rough tokens per page: a PDF page is sent as its text plus a picture of the page (about 1,500–3,000
 * tokens); a photo resized to 1,568 px is about 2,500. Output varies most: a dense dictionary page can
 * list 40 words (with the model's thinking, a few thousand tokens), a story page far fewer.
 */
export const INPUT_PER_PAGE = 3000;
export const OUTPUT_PER_PAGE = { low: 800, high: 3000 };
/** The instructions, sent with every group of pages (cached after the first). */
export const PROMPT_TOKENS = 1500;

export interface Estimate {
  low: number;
  high: number;
}

export function estimateCost(pages: number, chunks: number, model: ModelId, batch: boolean): Estimate {
  const m = modelChoice(model);
  const input = pages * INPUT_PER_PAGE + chunks * PROMPT_TOKENS;
  const half = batch ? 0.5 : 1;
  const cost = (out: number) => ((input * m.input + pages * out * m.output) / 1e6) * half;
  return { low: cost(OUTPUT_PER_PAGE.low), high: cost(OUTPUT_PER_PAGE.high) };
}

export interface UsageLike {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

/** What a response actually cost: cache writes cost 1.25×, cache reads 0.1×; batches are half price. */
export function costOf(usage: UsageLike, model: ModelId, batch = false): number {
  const m = modelChoice(model);
  const input = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) * 1.25 + (usage.cache_read_input_tokens ?? 0) * 0.1;
  return ((input * m.input + usage.output_tokens * m.output) / 1e6) * (batch ? 0.5 : 1);
}

export function money(n: number): string {
  if (n < 0.01) return 'under 1¢';
  if (n < 1) return `${Math.round(n * 100)}¢`;
  return `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString()}`;
}

export const moneyRange = (e: Estimate) => {
  const a = money(e.low);
  const b = money(e.high);
  return a === b ? `about ${a}` : `about ${a}–${b}`;
};
