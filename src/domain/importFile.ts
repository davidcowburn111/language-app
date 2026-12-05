/**
 * Importing words from a book, textbook, dictionary or scripture.
 *
 * Claude (in claude.ai, Claude Code, or later the app itself) reads the source and writes an import
 * file in the format below. This module reads that file, keeps only what the source itself states,
 * matches items to built-in prompts, and checks them against the space's existing words so nothing is
 * duplicated or overwritten. Everything is imported as drafts that still need a real speaker's voice.
 */
import type { Entry, EntryInput, EntryKind } from '../api/types';
import { CATEGORIES, PROMPTS, PROMPT_BY_ID, type Prompt } from '../content/prompts';

export const IMPORT_FORMAT = 'language-app-import';
export const IMPORT_VERSION = 1;
/** One import at a time stays reviewable; split bigger sources into parts. */
export const MAX_IMPORT_ITEMS = 5000;

/**
 * How the source supports an item:
 * - glossed: a dictionary entry, vocabulary list, glossary or translation line states the meaning.
 * - aligned: a side-by-side or line-by-line translation pairs it with its meaning (e.g. verse by verse).
 * - inferred: worked out from context. Not certain, so it's never imported.
 */
export type Evidence = 'glossed' | 'aligned' | 'inferred';

export interface ImportSource {
  title: string;
  author: string;
  year: string;
  /** dictionary | textbook | phrasebook | grammar | scripture | stories | other */
  kind: string;
  /** How the book spells sounds, in its own words (e.g. "ā as in father"). Shown when reviewing. */
  pronunciation_key: string;
}

export interface ImportItem {
  text: string;
  romanization: string;
  meaning: string;
  kind: EntryKind;
  category: string;
  notes: string;
  example: string;
  page: string;
  quote: string;
  evidence: Evidence;
  /** A built-in prompt this answers, if the file names one. */
  prompt_id: string | null;
}

export interface ImportProblem {
  /** 1-based position in the file's entries. */
  n: number;
  label: string;
  message: string;
}

export interface ParsedImport {
  language: string;
  variant: string;
  source: ImportSource;
  items: ImportItem[];
  /** Entries that couldn't be used at all (missing meaning, too long…). */
  problems: ImportProblem[];
}

export class ImportError extends Error {}

const NOT_A_WORD_LIST = 'This doesn’t look like Claude’s word list. Copy all of Claude’s reply and try again.';

const KINDS: EntryKind[] = ['word', 'phrase', 'sentence'];
const EVIDENCE: Evidence[] = ['glossed', 'aligned', 'inferred'];
const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));
const CATEGORY_BY_TITLE = new Map(CATEGORIES.map((c) => [c.title.toLowerCase(), c.id]));

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function str(o: Obj, ...keys: string[]): string {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v.trim().replace(/\s+/g, ' ');
    if (typeof v === 'number') return String(v);
  }
  return '';
}

/** Pull the JSON out of whatever was pasted: a bare file, a ```json block, or several blocks (parts). */
function jsonDocuments(raw: string): unknown[] {
  const text = raw.replace(/^﻿/, '').trim();
  if (!text) throw new ImportError('Paste Claude’s whole reply first, or choose the file it made.');
  const fenced = [...text.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]!.trim());
  const candidates = fenced.length ? fenced : [text];
  const docs: unknown[] = [];
  for (const c of candidates) {
    const start = c.search(/[[{]/);
    const end = Math.max(c.lastIndexOf('}'), c.lastIndexOf(']'));
    if (start < 0) continue;
    try {
      // A reply cut off part-way has no closing bracket: parse it all so the error says so.
      docs.push(JSON.parse(end > start ? c.slice(start, end + 1) : c.slice(start)));
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new ImportError(
        `Claude’s reply seems to be cut off or incomplete. If Claude stopped part-way, ask it to finish, or to send that part again in one piece. (Details: ${why})`,
      );
    }
  }
  if (!docs.length) throw new ImportError(NOT_A_WORD_LIST);
  return docs;
}

function readSource(o: Obj): ImportSource {
  const s = isObj(o.source) ? o.source : {};
  return {
    title: str(s, 'title', 'name').slice(0, 200),
    author: str(s, 'author', 'authors', 'editor').slice(0, 200),
    year: str(s, 'year', 'date').slice(0, 20),
    kind: str(s, 'kind', 'type').slice(0, 40),
    pronunciation_key: str(s, 'pronunciation_key', 'pronunciation').slice(0, 1500),
  };
}

function guessKind(text: string, meaning: string): EntryKind {
  const words = (text || meaning).split(/\s+/).filter(Boolean).length;
  if (/[.!?।]$/.test(text || meaning) && words > 2) return 'sentence';
  return words > 1 ? 'phrase' : 'word';
}

function readCategory(v: string): string {
  const c = v.trim().toLowerCase();
  if (CATEGORY_IDS.has(c)) return c;
  return CATEGORY_BY_TITLE.get(c) ?? 'other';
}

function readItem(o: unknown, n: number): ImportItem | ImportProblem {
  if (!isObj(o)) return { n, label: `#${n}`, message: 'Not a word.' };
  const text = str(o, 'text', 'written', 'form', 'word');
  const romanization = str(o, 'romanization', 'transliteration', 'romanisation');
  const meaning = str(o, 'meaning', 'gloss', 'translation', 'english');
  const label = text || romanization || meaning || `#${n}`;
  if (!meaning) return { n, label, message: 'No meaning given.' };
  if (!text && !romanization) return { n, label, message: 'Nothing in the language itself.' };
  if (meaning.length > 500) return { n, label, message: 'Meaning is longer than 500 characters.' };
  if (text.length > 1000 || romanization.length > 1000) return { n, label, message: 'Longer than 1,000 characters: too long for one word or phrase.' };
  const kindRaw = str(o, 'kind').toLowerCase() as EntryKind;
  const evRaw = str(o, 'evidence').toLowerCase() as Evidence;
  const pid = str(o, 'prompt_id');
  return {
    text,
    romanization,
    meaning,
    kind: KINDS.includes(kindRaw) ? kindRaw : guessKind(text || romanization, meaning),
    category: readCategory(str(o, 'category')),
    notes: str(o, 'notes', 'note').slice(0, 1200),
    example: str(o, 'example').slice(0, 400),
    page: str(o, 'page', 'pages').slice(0, 20),
    quote: str(o, 'quote').slice(0, 300),
    // A file without evidence levels (e.g. someone's own word list) is taken at its word.
    evidence: EVIDENCE.includes(evRaw) ? evRaw : 'glossed',
    prompt_id: PROMPT_BY_ID.has(pid) ? pid : null,
  };
}

/** Read an import file (or pasted text containing one or more parts of it). */
export function parseImport(raw: string): ParsedImport {
  const docs = jsonDocuments(raw);
  let language = '';
  let variant = '';
  let source: ImportSource | null = null;
  const rawItems: unknown[] = [];
  for (const d of docs) {
    if (Array.isArray(d)) {
      rawItems.push(...d);
      continue;
    }
    if (!isObj(d)) continue;
    if (d.format !== undefined && d.format !== IMPORT_FORMAT) throw new ImportError(`This is a “${String(d.format)}” file, not Claude’s word list for this app.`);
    if (typeof d.version === 'number' && d.version > IMPORT_VERSION) throw new ImportError('This file was made for a newer version of the app. Check for updates in Settings.');
    const list = d.entries ?? d.items ?? d.words;
    if (!Array.isArray(list)) throw new ImportError(`${NOT_A_WORD_LIST} (There’s no list of words in it.)`);
    rawItems.push(...list);
    language ||= str(d, 'language');
    variant ||= str(d, 'variant', 'dialect');
    const s = readSource(d);
    if (!source || (!source.title && s.title)) source = s;
    else if (!source.pronunciation_key && s.pronunciation_key) source.pronunciation_key = s.pronunciation_key;
  }
  if (rawItems.length > MAX_IMPORT_ITEMS) throw new ImportError(`That’s ${rawItems.length.toLocaleString()} words. Import at most ${MAX_IMPORT_ITEMS.toLocaleString()} at a time: ask Claude to split it into parts.`);
  const items: ImportItem[] = [];
  const problems: ImportProblem[] = [];
  rawItems.forEach((o, i) => {
    const r = readItem(o, i + 1);
    if ('message' in r) problems.push(r);
    else items.push(r);
  });
  if (!items.length && !problems.length) throw new ImportError('Claude’s word list is empty: there are no words in it.');
  return { language, variant, source: source ?? readSource({}), items, problems };
}

// ---------------------------------------------------------------- matching

/** Compare meanings loosely: case, punctuation, "to eat" = "eat", "a cup" = "cup". */
export function normMeaning(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[.!?¿¡…:;,"“”]+$/g, '')
    .replace(/^(to|a|an|the)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Compare words in the language: case and punctuation only (accents and letters matter). */
export function normText(s: string): string {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

let promptIndex: Map<string, Prompt[]> | null = null;
function index(): Map<string, Prompt[]> {
  if (promptIndex) return promptIndex;
  promptIndex = new Map();
  for (const p of PROMPTS) {
    // "See / look" answers "see" and "look".
    const keys = new Set([normMeaning(p.text), ...p.text.split(' / ').map(normMeaning)]);
    for (const k of keys) if (k) promptIndex.set(k, [...(promptIndex.get(k) ?? []), p]);
  }
  return promptIndex;
}

/** The built-in prompt a meaning answers, if one matches clearly. */
export function matchPrompt(meaning: string, category: string, kind: EntryKind): Prompt | null {
  const idx = index();
  const tries = [meaning];
  // "water; rain" → also try "water", for single words only (sentences don't split cleanly).
  if (kind === 'word') tries.push(...meaning.split(/\s*;\s*/).slice(0, 3));
  for (const t of tries) {
    const found = idx.get(normMeaning(t));
    if (!found?.length) continue;
    return found.find((p) => p.category === category) ?? found[0]!;
  }
  return null;
}

/**
 * What happens to each item:
 * - prompt: fills a built-in prompt that has no word yet.
 * - new: a new word of the teacher's own.
 * - conflict: you already have a different word for this. Never overwritten; off unless chosen, and
 *   then added alongside (not linked to the prompt).
 * - have: already in the library (same word, same meaning).
 * - repeat: the same word and meaning came earlier in this file.
 * - guess: worked out from context, not stated by the source. Left out.
 */
export type ImportStatus = 'prompt' | 'new' | 'conflict' | 'have' | 'repeat' | 'guess';

export interface AnalysedItem {
  /** Position in ParsedImport.items. */
  i: number;
  item: ImportItem;
  status: ImportStatus;
  prompt: Prompt | null;
  /** The existing entry it repeats or conflicts with. */
  existing: Entry | null;
}

export const IMPORTABLE: ReadonlySet<ImportStatus> = new Set(['prompt', 'new', 'conflict']);
export const CHECKED_BY_DEFAULT: ReadonlySet<ImportStatus> = new Set(['prompt', 'new']);

const sameWord = (e: Pick<Entry, 'text' | 'romanization'>, it: ImportItem) =>
  it.text ? !!e.text && normText(e.text) === normText(it.text) : !!e.romanization && normText(e.romanization) === normText(it.romanization);

/** Check items against the space's existing entries (rejected ones don't count) and each other. */
export function analyseImport(items: ImportItem[], entries: Entry[]): AnalysedItem[] {
  const live = entries.filter((e) => e.status !== 'rejected');
  const byPrompt = new Map<string, Entry[]>();
  for (const e of live) if (e.prompt_id) byPrompt.set(e.prompt_id, [...(byPrompt.get(e.prompt_id) ?? []), e]);
  const seen = new Set<string>();
  const claimed = new Set<string>();

  return items.map((item, i) => {
    const out = (status: ImportStatus, prompt: Prompt | null = null, existing: Entry | null = null): AnalysedItem => ({ i, item, status, prompt, existing });
    if (item.evidence === 'inferred') return out('guess');
    const key = `${normText(item.text || item.romanization)}|${normMeaning(item.meaning)}`;
    if (seen.has(key)) return out('repeat');
    seen.add(key);

    const prompt = (item.prompt_id ? PROMPT_BY_ID.get(item.prompt_id) : null) ?? matchPrompt(item.meaning, item.category, item.kind);
    const meaning = normMeaning(item.meaning);
    const same = live.find((e) => sameWord(e, item) && (normMeaning(e.meaning) === meaning || (!!prompt && e.prompt_id === prompt.id)));
    if (same) return out('have', prompt, same);
    if (prompt) {
      const other = byPrompt.get(prompt.id)?.[0];
      if (other) return out('conflict', prompt, other);
      // A second form of the same thing in this book (formal/informal…) becomes a word of its own.
      if (claimed.has(prompt.id)) return out('new');
      claimed.add(prompt.id);
      return out('prompt', prompt);
    }
    const other = live.find((e) => !e.prompt_id && normMeaning(e.meaning) === meaning);
    return other ? out('conflict', null, other) : out('new');
  });
}

// ---------------------------------------------------------------- building entries

/** "From “Teach Yourself Konkani” (A. Author, 1999), p. 42." */
export function sourceCredit(source: ImportSource, item: Pick<ImportItem, 'page' | 'evidence'>): string {
  if (!source.title) return '';
  const by = [source.author, source.year].filter(Boolean).join(', ');
  const page = item.page ? `, p. ${item.page}` : '';
  const how = item.evidence === 'aligned' ? 'From a side-by-side translation in' : 'From';
  return `${how} “${source.title}”${by ? ` (${by})` : ''}${page}.`;
}

function notesFor(a: AnalysedItem, source: ImportSource): string {
  const credit = sourceCredit(source, a.item);
  const parts = [a.item.notes, a.item.example && `Example: ${a.item.example}`].filter(Boolean);
  let body = parts.join('\n');
  const room = 2000 - credit.length - 1;
  if (body.length > room) body = `${body.slice(0, Math.max(0, room - 1))}…`;
  return [body, credit].filter(Boolean).join('\n');
}

/** The drafts to save for the chosen items. */
export function draftsFor(chosen: AnalysedItem[], source: ImportSource, spaceId: string): EntryInput[] {
  return chosen
    .filter((a) => IMPORTABLE.has(a.status))
    .map((a) => {
      const linked = a.status === 'prompt' ? a.prompt : null;
      return {
        language_id: spaceId,
        prompt_id: linked?.id ?? null,
        meaning: a.item.meaning,
        text: a.item.text,
        romanization: a.item.romanization,
        notes: notesFor(a, source),
        category: linked?.category ?? a.item.category,
        kind: linked?.kind ?? a.item.kind,
        status: 'draft' as const,
      };
    });
}

/** Imported words that still need a speaker: your drafts with no recording. */
export function needsVoice(entries: Entry[], userId: string | null): Entry[] {
  return entries.filter((e) => e.status === 'draft' && e.created_by === userId && !e.audio_path);
}
