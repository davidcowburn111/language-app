import { describe, expect, it } from 'vitest';
import { costOf, estimateCost, money, moneyRange } from '../../src/claude/models';
import { TooLargeError } from '../../src/claude/pages';
import { READER_SCHEMA, importFileFrom, makeRanges, outcomeOf, parseRangeId, rangeId, readGroups, requestFor, splitRange, type Outcome, type Range } from '../../src/claude/reader';
import { looksLikeKey, maskedKey } from '../../src/claude/key';
import { readerSystemPrompt } from '../../src/content/importPrompt';
import { parseImport } from '../../src/domain/importFile';

const space = { name: 'Konkani', variant: 'Goan', explain_in: 'English' };
const source = { title: 'A Goan Primer', author: 'J. Example', year: '1911', kind: 'textbook' };

const reply = (entries: unknown[], stop: 'end_turn' | 'max_tokens' | 'refusal' = 'end_turn') => ({
  content: [
    { type: 'thinking' as const, thinking: '', signature: 'x' },
    { type: 'text' as const, text: JSON.stringify({ pronunciation_key: 'x = sh', entries }), citations: null },
  ],
  stop_reason: stop,
  usage: { input_tokens: 30000, output_tokens: 4000, cache_creation_input_tokens: 0, cache_read_input_tokens: 1500 },
});

describe('cost', () => {
  it('estimates a range, and batches are half price', () => {
    const now = estimateCost(100, 10, 'claude-opus-5-5', false);
    const half = estimateCost(100, 10, 'claude-opus-5-5', true);
    expect(now.low).toBeLessThan(now.high);
    expect(half.high).toBeCloseTo(now.high / 2);
    // 100 pages: 315k input at $4 + 300k output at $20 = $7.26 at most.
    expect(now.high).toBeCloseTo(7.26, 2);
    expect(estimateCost(100, 10, 'claude-haiku-5-5', false).high).toBeLessThan(now.high / 30);
  });

  it('works out what a reply cost, with cache reads at a tenth', () => {
    expect(costOf({ input_tokens: 1e6, output_tokens: 0 }, 'claude-opus-5-5')).toBe(4);
    expect(costOf({ input_tokens: 0, output_tokens: 1e6, cache_read_input_tokens: 1e6 }, 'claude-sonnet-5-5')).toBeCloseTo(10.2);
    expect(costOf({ input_tokens: 1e6, output_tokens: 1e6 }, 'claude-opus-5-5', true)).toBe(12);
  });

  it('shows money plainly', () => {
    expect(money(0.004)).toBe('under 1¢');
    expect(money(0.42)).toBe('42¢');
    expect(money(3.456)).toBe('$3.46');
    expect(money(123.4)).toBe('$123');
    expect(moneyRange({ low: 1, high: 4 })).toBe('about $1.00–$4.00');
  });
});

describe('the key', () => {
  it('spots obvious paste mistakes and masks the key', () => {
    expect(looksLikeKey('sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123')).toBe(true);
    expect(looksLikeKey(' sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123 ')).toBe(true);
    expect(looksLikeKey('my password')).toBe(false);
    expect(maskedKey('sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123')).toBe('sk-ant-…0123');
  });
});

describe('asking Claude', () => {
  it('builds a request with cached instructions, the pages and an enforced reply shape', () => {
    const req = requestFor(space, 'claude-opus-5-5', [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'AAA' } }], { from: 11, to: 20 }, 120, 'pdf', source);
    expect(req.model).toBe('claude-opus-5-5');
    expect(req.system).toEqual([{ type: 'text', text: readerSystemPrompt(space), cache_control: { type: 'ephemeral' } }]);
    expect(req.output_config?.format?.schema).toBe(READER_SCHEMA);
    const content = req.messages[0]!.content as { type: string; text?: string }[];
    expect(content[0]!.type).toBe('document');
    expect(content[1]!.text).toContain('PDF pages 11–20 of 120 of “A Goan Primer” by J. Example (1911), a textbook');
    expect('thinking' in req).toBe(false);
  });

  it('the instructions and schema agree on the rules', () => {
    const p = readerSystemPrompt(space);
    expect(p).toContain('Konkani (Goan)');
    expect(p).toContain('Never make one up');
    expect(READER_SCHEMA.properties.entries.items.properties.evidence.enum).toEqual(['glossed', 'aligned', 'inferred']);
    expect(READER_SCHEMA.properties.entries.items.required).toHaveLength(10);
  });

  it('reads replies, asks for a split when one is cut off, and reports refusals', () => {
    const ok = outcomeOf(reply([{ text: 'उदक', meaning: 'water' }]), 'claude-opus-5-5');
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.result.entries).toHaveLength(1);
      expect(ok.result.pronunciation_key).toBe('x = sh');
      expect(ok.result.cost).toBeCloseTo((30000 * 4 + 150 * 4 + 4000 * 20) / 1e6);
    }
    expect(outcomeOf(reply([], 'max_tokens'), 'claude-opus-5-5').kind).toBe('split');
    expect(outcomeOf(reply([], 'refusal'), 'claude-opus-5-5')).toEqual({ kind: 'failed', why: 'Claude declined to read these pages' });
    expect(outcomeOf({ ...reply([]), content: [{ type: 'text', text: '{"entries":[', citations: null }] }, 'claude-opus-5-5').kind).toBe('failed');
  });
});

describe('reading groups of pages', () => {
  it('makes groups and names them', () => {
    expect(makeRanges(1, 25, 10)).toEqual([
      { from: 1, to: 10 },
      { from: 11, to: 20 },
      { from: 21, to: 25 },
    ]);
    expect(splitRange({ from: 1, to: 10 })).toEqual([
      { from: 1, to: 5 },
      { from: 6, to: 10 },
    ]);
    expect(splitRange({ from: 4, to: 4 })).toBeNull();
    expect(parseRangeId(rangeId({ from: 3, to: 9 }))).toEqual({ from: 3, to: 9 });
  });

  it('splits groups that are too much, keeps going past unreadable ones, and keeps the book order', async () => {
    const sent: string[] = [];
    const send = async (r: Range): Promise<Outcome> => {
      sent.push(rangeId(r));
      if (r.from === 1 && r.to === 4) return { kind: 'split', why: 'too much' };
      if (r.from === 5) throw new TooLargeError('big');
      if (r.from === 6) return { kind: 'split', why: 'too much on one page' };
      if (r.from === 7) return { kind: 'failed', why: 'Claude declined to read these pages' };
      return { kind: 'ok', result: { entries: [`e${r.from}-${r.to}`], pronunciation_key: r.from === 3 ? 'key' : '', cost: 0.5 } };
    };
    const progress: number[] = [];
    const run = await readGroups([{ from: 1, to: 4 }, { from: 5, to: 6 }, { from: 7, to: 8 }], send, (p) => progress.push(p.done));
    expect(sent).toEqual(['p1-4', 'p1-2', 'p3-4', 'p5-6', 'p5-5', 'p6-6', 'p7-8']);
    expect(run.entries).toEqual(['e1-2', 'e3-4']);
    expect(run.pronunciation_key).toBe('key');
    expect(run.cost).toBe(1);
    expect(run.failed.map((f) => [rangeId(f.range), f.why])).toEqual([
      ['p5-5', 'big'],
      ['p6-6', 'too much on one page'],
      ['p7-8', 'Claude declined to read these pages'],
    ]);
    expect(run.stopped).toBeNull();
    expect(progress.at(-1)).toBe(8);
  });

  it('stops on errors like a rejected key, keeping what was read', async () => {
    const run = await readGroups(makeRanges(1, 30, 10), async (r) => {
      if (r.from === 21) throw new Error('Claude didn’t accept your API key.');
      return { kind: 'ok', result: { entries: [r.from], pronunciation_key: '', cost: 0 } };
    });
    expect(run.entries).toEqual([1, 11]);
    expect(run.stopped).toEqual({ at: { from: 21, to: 30 }, why: 'Claude didn’t accept your API key.' });
  });

  it('turns the results into an import file the review screen reads', () => {
    const file = importFileFrom(space, source, {
      pronunciation_key: 'x = sh',
      entries: [{ text: 'उदक', romanization: '', meaning: 'water', kind: 'word', category: 'food', notes: '', example: '', page: '7', quote: 'उदक water', evidence: 'glossed' }],
    });
    const parsed = parseImport(file);
    expect(parsed.source).toMatchObject({ title: 'A Goan Primer', author: 'J. Example', year: '1911', pronunciation_key: 'x = sh' });
    expect(parsed.language).toBe('Konkani');
    expect(parsed.items[0]).toMatchObject({ text: 'उदक', page: '7' });
  });
});
