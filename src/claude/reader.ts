/**
 * The app reading a source itself with someone's own Claude API key: pages go from this device straight
 * to Anthropic, a group at a time, and come back as entries for the import review (domain/importFile).
 * Either now (one group after another, with progress) or as a batch (half price, ready within a day).
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { ContentBlockParam, Message, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages/messages';
import { CATEGORIES } from '../content/prompts';
import { readerSystemPrompt, type PromptSpace } from '../content/importPrompt';
import { IMPORT_FORMAT, IMPORT_VERSION, type ImportSource } from '../domain/importFile';
import { costOf, type ModelId, type UsageLike } from './models';
import { TooLargeError, type PageSource } from './pages';

export const PAGES_PER_GROUP = { pdf: 10, images: 8 };
/** Room for a dense group of dictionary pages, including the model's thinking. */
export const MAX_TOKENS = 32000;

/** The reply's shape, enforced by the API (structured outputs). */
export const READER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['pronunciation_key', 'entries'],
  properties: {
    pronunciation_key: { type: 'string' },
    entries: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text', 'romanization', 'meaning', 'kind', 'category', 'notes', 'example', 'page', 'quote', 'evidence'],
        properties: {
          text: { type: 'string' },
          romanization: { type: 'string' },
          meaning: { type: 'string' },
          kind: { type: 'string', enum: ['word', 'phrase', 'sentence'] },
          category: { type: 'string', enum: CATEGORIES.map((c) => c.id) },
          notes: { type: 'string' },
          example: { type: 'string' },
          page: { type: 'string' },
          quote: { type: 'string' },
          evidence: { type: 'string', enum: ['glossed', 'aligned', 'inferred'] },
        },
      },
    },
  },
} as const;

export interface Range {
  from: number;
  to: number;
}

export const rangeLabel = (r: Range) => (r.from === r.to ? `page ${r.from}` : `pages ${r.from}–${r.to}`);
export const rangeId = (r: Range) => `p${r.from}-${r.to}`;
export function parseRangeId(id: string): Range | null {
  const m = /^p(\d+)-(\d+)$/.exec(id);
  return m ? { from: Number(m[1]), to: Number(m[2]) } : null;
}

export function makeRanges(from: number, to: number, size: number): Range[] {
  const out: Range[] = [];
  for (let a = from; a <= to; a += size) out.push({ from: a, to: Math.min(to, a + size - 1) });
  return out;
}

export function splitRange(r: Range): [Range, Range] | null {
  if (r.to <= r.from) return null;
  const mid = Math.floor((r.from + r.to) / 2);
  return [
    { from: r.from, to: mid },
    { from: mid + 1, to: r.to },
  ];
}

export type SourceDetails = Pick<ImportSource, 'title' | 'author' | 'year' | 'kind'>;

export function requestFor(space: PromptSpace, model: ModelId, blocks: ContentBlockParam[], range: Range, total: number, kind: PageSource['kind'], source: SourceDetails): MessageCreateParamsNonStreaming {
  const what = [source.title && `“${source.title}”`, source.author && `by ${source.author}`, source.year && `(${source.year})`].filter(Boolean).join(' ');
  const unit = kind === 'pdf' ? `PDF ${rangeLabel(range)} of ${total}` : `photos ${range.from}–${range.to} of ${total}, one page each`;
  return {
    model,
    max_tokens: MAX_TOKENS,
    // The instructions are the same for every group of pages, so they're cached after the first.
    system: [{ type: 'text', text: readerSystemPrompt(space), cache_control: { type: 'ephemeral' } }],
    output_config: { format: { type: 'json_schema', schema: READER_SCHEMA as unknown as Record<string, unknown> } },
    messages: [
      {
        role: 'user',
        content: [
          ...blocks,
          { type: 'text', text: `These are ${unit}${what ? ` of ${what}` : ''}${source.kind ? `, a ${source.kind}` : ''}. List the ${space.name} words, phrases and sentences they teach.` },
        ],
      },
    ],
  };
}

export interface GroupResult {
  entries: unknown[];
  pronunciation_key: string;
  cost: number;
}

/** What a group of pages came back as. "split" = too much for one reply or request: try halves. */
export type Outcome = { kind: 'ok'; result: GroupResult } | { kind: 'split'; why: string } | { kind: 'failed'; why: string };

/** Read a reply. Exported for batches and tests. */
export function outcomeOf(msg: { content: Message['content']; stop_reason: Message['stop_reason']; usage: UsageLike }, model: ModelId, batch = false): Outcome {
  if (msg.stop_reason === 'max_tokens') return { kind: 'split', why: 'too much on these pages for one reply' };
  if (msg.stop_reason === 'refusal') return { kind: 'failed', why: 'Claude declined to read these pages' };
  const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  try {
    const data = JSON.parse(text) as { entries?: unknown; pronunciation_key?: unknown };
    return {
      kind: 'ok',
      result: {
        entries: Array.isArray(data.entries) ? data.entries : [],
        pronunciation_key: typeof data.pronunciation_key === 'string' ? data.pronunciation_key : '',
        cost: costOf(msg.usage, model, batch),
      },
    };
  } catch {
    return { kind: 'failed', why: 'the reply wasn’t readable' };
  }
}

export interface Progress {
  done: number;
  total: number;
  current: Range | null;
  entries: number;
  cost: number;
}

export interface RunResult {
  entries: unknown[];
  pronunciation_key: string;
  cost: number;
  /** Pages that couldn't be read, and why. */
  failed: { range: Range; why: string }[];
  /** Set if the run stopped early (Stop pressed, or an error such as a rejected key). */
  stopped: { at: Range; why: string } | null;
}

/**
 * Read groups of pages one after another. A group that's too much for one reply is split in half and
 * tried again. An error from `send` (bad key, no credit, offline, Stop) ends the run, keeping what's done.
 */
export async function readGroups(ranges: Range[], send: (r: Range) => Promise<Outcome>, onProgress: (p: Progress) => void = () => undefined): Promise<RunResult> {
  const queue = [...ranges];
  const out: RunResult = { entries: [], pronunciation_key: '', cost: 0, failed: [], stopped: null };
  const totalPages = ranges.reduce((n, r) => n + r.to - r.from + 1, 0);
  let donePages = 0;
  while (queue.length) {
    const r = queue.shift()!;
    onProgress({ done: donePages, total: totalPages, current: r, entries: out.entries.length, cost: out.cost });
    let o: Outcome;
    try {
      o = await send(r);
    } catch (e) {
      if (e instanceof TooLargeError) o = { kind: 'split', why: e.message };
      else {
        out.stopped = { at: r, why: e instanceof Error ? e.message : String(e) };
        break;
      }
    }
    if (o.kind === 'split') {
      const halves = splitRange(r);
      if (halves) {
        queue.unshift(...halves);
        continue;
      }
      o = { kind: 'failed', why: o.why };
    }
    if (o.kind === 'ok') {
      out.entries.push(...o.result.entries);
      out.cost += o.result.cost;
      out.pronunciation_key ||= o.result.pronunciation_key;
    } else out.failed.push({ range: r, why: o.why });
    donePages += r.to - r.from + 1;
  }
  onProgress({ done: donePages, total: totalPages, current: null, entries: out.entries.length, cost: out.cost });
  return out;
}

/** The results as an import file, ready for the review screen (and to save a copy). */
export function importFileFrom(space: PromptSpace, source: SourceDetails, run: Pick<RunResult, 'entries' | 'pronunciation_key'>): string {
  return JSON.stringify(
    {
      format: IMPORT_FORMAT,
      version: IMPORT_VERSION,
      language: space.name,
      variant: space.variant,
      source: { ...source, pronunciation_key: run.pronunciation_key },
      entries: run.entries,
    },
    null,
    1,
  );
}

// ---------------------------------------------------------------- talking to Anthropic

type Sdk = typeof import('@anthropic-ai/sdk');
let sdk: Sdk | null = null;
async function loadSdk(): Promise<Sdk> {
  return (sdk ??= await import('@anthropic-ai/sdk'));
}

/** A client for this device's key. The key only ever goes to Anthropic's API. */
export async function claudeClient(key: string): Promise<Anthropic> {
  const { default: AnthropicClient } = await loadSdk();
  return new AnthropicClient({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 4 });
}

/** A plain-language explanation of an API error. */
export function claudeErrorText(e: unknown): string {
  const s = sdk;
  if (s) {
    if (e instanceof s.APIUserAbortError) return 'Stopped.';
    if (e instanceof s.AuthenticationError) return 'Claude didn’t accept your API key. Check it in Settings → Connect Claude.';
    if (e instanceof s.PermissionDeniedError) return 'Your API key isn’t allowed to do this. Check its permissions in the Claude Console.';
    if (e instanceof s.APIConnectionError) return 'Couldn’t reach Claude. Check your internet connection and try again.';
    if (e instanceof s.RateLimitError) return 'Your API account’s rate limit was reached. Wait a minute and try again.';
    if (e instanceof s.APIError) {
      if (e.status === 402) return 'Your Claude API account needs credit. Add some in the Claude Console (Billing), then try again.';
      const detail = (e.error as { error?: { message?: string } } | undefined)?.error?.message ?? e.message;
      return `Claude returned an error${e.status ? ` (${e.status})` : ''}: ${detail}`;
    }
  }
  return e instanceof Error ? e.message : String(e);
}

/** Check a key works (listing models is free). */
export async function checkKey(key: string): Promise<void> {
  const client = await claudeClient(key);
  try {
    await client.models.list({ limit: 1 });
  } catch (e) {
    throw new Error(claudeErrorText(e));
  }
}

export interface ReadNowOptions {
  key: string;
  model: ModelId;
  space: PromptSpace;
  pages: PageSource;
  source: SourceDetails;
  ranges: Range[];
  signal: AbortSignal;
  onProgress: (p: Progress) => void;
}

export async function readNow(o: ReadNowOptions): Promise<RunResult> {
  const client = await claudeClient(o.key);
  return readGroups(
    o.ranges,
    async (r) => {
      if (o.signal.aborted) throw new Error('Stopped.');
      const blocks = await o.pages.blocks(r.from, r.to);
      try {
        const msg = await client.messages.stream(requestFor(o.space, o.model, blocks, r, o.pages.pages, o.pages.kind, o.source), { signal: o.signal }).finalMessage();
        return outcomeOf(msg, o.model);
      } catch (e) {
        if (sdk && e instanceof sdk.APIError && e.status === 413) return { kind: 'split', why: 'too large to send together' };
        throw new Error(claudeErrorText(e));
      }
    },
    o.onProgress,
  );
}

// ---------------------------------------------------------------- batches

/** A batch sent from this device, remembered until its words are imported. */
export interface SavedBatch {
  id: string;
  spaceId: string;
  model: ModelId;
  createdAt: string;
  fileName: string;
  pages: number;
  source: SourceDetails;
}

const BATCHES = 'langapp.claudeBatches';

export function savedBatches(spaceId?: string): SavedBatch[] {
  try {
    const all = JSON.parse(localStorage.getItem(BATCHES) ?? '[]') as SavedBatch[];
    return spaceId ? all.filter((b) => b.spaceId === spaceId) : all;
  } catch {
    return [];
  }
}

export function forgetBatch(id: string) {
  localStorage.setItem(BATCHES, JSON.stringify(savedBatches().filter((b) => b.id !== id)));
}

function rememberBatch(b: SavedBatch) {
  localStorage.setItem(BATCHES, JSON.stringify([...savedBatches().filter((x) => x.id !== b.id), b]));
}

/** Batches are one upload: keep it to what a phone can comfortably send. */
export const MAX_BATCH_BYTES = 150 * 1024 * 1024;

export interface StartBatchOptions extends Omit<ReadNowOptions, 'signal' | 'onProgress'> {
  spaceId: string;
  onPrepared?: (done: number, total: number) => void;
}

export async function startBatch(o: StartBatchOptions): Promise<SavedBatch> {
  const requests: { custom_id: string; params: MessageCreateParamsNonStreaming }[] = [];
  let bytes = 0;
  const queue = [...o.ranges];
  let done = 0;
  while (queue.length) {
    const r = queue.shift()!;
    let blocks: ContentBlockParam[];
    try {
      blocks = await o.pages.blocks(r.from, r.to);
    } catch (e) {
      const halves = e instanceof TooLargeError ? splitRange(r) : null;
      if (!halves) throw e;
      queue.unshift(...halves);
      continue;
    }
    for (const b of blocks) if ((b.type === 'document' || b.type === 'image') && b.source.type === 'base64') bytes += b.source.data.length;
    if (bytes > MAX_BATCH_BYTES) throw new Error('That’s too much to send as one batch from this device. Choose fewer pages (for example half the book), or use “Read now”.');
    requests.push({ custom_id: rangeId(r), params: requestFor(o.space, o.model, blocks, r, o.pages.pages, o.pages.kind, o.source) });
    o.onPrepared?.(++done, o.ranges.length);
  }
  const client = await claudeClient(o.key);
  let batch;
  try {
    batch = await client.messages.batches.create({ requests });
  } catch (e) {
    throw new Error(claudeErrorText(e));
  }
  const saved: SavedBatch = { id: batch.id, spaceId: o.spaceId, model: o.model, createdAt: new Date().toISOString(), fileName: o.pages.name, pages: o.pages.pages, source: o.source };
  rememberBatch(saved);
  return saved;
}

export type BatchStatus = { state: 'working'; done: number; total: number } | { state: 'ended'; run: RunResult } | { state: 'gone' };

/** Look at a batch; once it has ended, collect its results. */
export async function checkBatch(key: string, b: SavedBatch): Promise<BatchStatus> {
  const client = await claudeClient(key);
  try {
    const info = await client.messages.batches.retrieve(b.id);
    if (info.processing_status !== 'ended') {
      const c = info.request_counts;
      return { state: 'working', done: c.succeeded + c.errored + c.canceled + c.expired, total: c.processing + c.succeeded + c.errored + c.canceled + c.expired };
    }
    const run: RunResult = { entries: [], pronunciation_key: '', cost: 0, failed: [], stopped: null };
    const results: { range: Range; outcome: Outcome }[] = [];
    for await (const line of await client.messages.batches.results(b.id)) {
      const range = parseRangeId(line.custom_id) ?? { from: 0, to: 0 };
      const outcome: Outcome =
        line.result.type === 'succeeded'
          ? outcomeOf(line.result.message, b.model, true)
          : { kind: 'failed', why: line.result.type === 'errored' ? 'Claude had an error reading these' : `the batch ${line.result.type === 'expired' ? 'ran out of time' : 'was cancelled'}` };
      results.push({ range, outcome });
    }
    // Results can come back in any order: keep the book's order.
    results.sort((x, y) => x.range.from - y.range.from);
    for (const { range, outcome } of results) {
      if (outcome.kind === 'ok') {
        run.entries.push(...outcome.result.entries);
        run.cost += outcome.result.cost;
        run.pronunciation_key ||= outcome.result.pronunciation_key;
      } else run.failed.push({ range, why: outcome.kind === 'split' ? 'too much on these pages for one reply: read them again with “Read now”' : outcome.why });
    }
    return { state: 'ended', run };
  } catch (e) {
    if (sdk && e instanceof sdk.NotFoundError) return { state: 'gone' };
    throw new Error(claudeErrorText(e));
  }
}

export async function cancelBatch(key: string, b: SavedBatch): Promise<void> {
  const client = await claudeClient(key);
  try {
    await client.messages.batches.cancel(b.id);
  } catch (e) {
    if (!(sdk && e instanceof sdk.NotFoundError)) throw new Error(claudeErrorText(e));
  }
  forgetBatch(b.id);
}
