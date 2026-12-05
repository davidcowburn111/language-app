/**
 * Import words from a book, dictionary, textbook or scripture: Claude reads the source and writes an
 * import file; here the teacher checks it and adds the chosen words as drafts that still need a voice.
 */
import { useMemo, useState } from 'preact/hooks';
import { api } from '../../api';
import type { Entry } from '../../api/types';
import { categoryTitle } from '../../content/prompts';
import { claudeImportPrompt } from '../../content/importPrompt';
import {
  CHECKED_BY_DEFAULT,
  IMPORTABLE,
  ImportError,
  analyseImport,
  draftsFor,
  parseImport,
  type AnalysedItem,
  type ImportStatus,
  type ParsedImport,
} from '../../domain/importFile';
import { can } from '../../domain/permissions';
import { showToast } from '../../state';
import { downloadFile } from '../../platform';
import { money } from '../../claude/models';
import { ClaudeReader, PendingBatches, type ReadResult } from './ClaudeReader';
import { Badge, Card, ErrorNote, Field, useAction } from '../components/common';
import type { SectionProps } from './SpaceScreen';

const GROUPS: { status: ImportStatus; title: string; help: string }[] = [
  { status: 'prompt', title: 'Matches suggested words', help: 'Words the app suggests that you don’t have yet.' },
  { status: 'new', title: 'New words', help: 'Added as your own words.' },
  { status: 'conflict', title: 'Different from what you have', help: 'You already have another word for these. Nothing is overwritten: if you tick one, it’s added alongside yours.' },
];
const LEFT_OUT: { status: ImportStatus; title: string }[] = [
  { status: 'have', title: 'Already in your library' },
  { status: 'repeat', title: 'Repeated in the file' },
  { status: 'guess', title: 'Guessed from context, not stated by the source: left out' },
];
const PAGE = 50;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older WebViews: copy from a hidden text box instead.
    const box = document.createElement('textarea');
    box.value = text;
    box.setAttribute('readonly', '');
    box.style.position = 'fixed';
    box.style.opacity = '0';
    document.body.appendChild(box);
    box.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    box.remove();
    return copied;
  }
}

export function ImportScreen({ data, setData }: SectionProps) {
  const base = `#/s/${data.space.id}`;
  const isOpen = data.space.visibility === 'open';
  const role = data.space.my_role;
  const instructions = useMemo(() => claudeImportPrompt(data.space), [data.space.name, data.space.variant, data.space.explain_in]);
  const [raw, setRaw] = useState('');
  const [parsed, setParsed] = useState<ParsedImport | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [rights, setRights] = useState(false);
  const [shown, setShown] = useState<Record<string, number>>({});
  const [done, setDone] = useState<Entry[] | null>(null);
  /** Set when Claude read the source in the app: a note about pages it couldn't read, and the cost. */
  const [origin, setOrigin] = useState<ReadResult | null>(null);
  const [batchTick, setBatchTick] = useState(0);
  const { busy, error, setError, run } = useAction();

  const analysed = useMemo(() => (parsed ? analyseImport(parsed.items, data.entries) : []), [parsed, data.entries]);

  if (!can(role, 'addEntry')) return <p class="muted">Only people who can add words can import.</p>;

  const check = (text: string, from: ReadResult | null = null) => {
    setError(null);
    setOrigin(from);
    try {
      const p = parseImport(text);
      const a = analyseImport(p.items, data.entries);
      setParsed(p);
      setChecked(new Set(a.filter((x) => CHECKED_BY_DEFAULT.has(x.status)).map((x) => x.i)));
      setShown({});
    } catch (e) {
      setError(e instanceof ImportError ? e.message : `Couldn’t read that: ${(e as Error).message}`);
    }
  };

  const readFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const texts = await Promise.all([...files].map((f) => f.text()));
    // Several parts: wrap each as a block so they're read together.
    const text = texts.length === 1 ? texts[0]! : texts.map((t) => '```json\n' + t.trim() + '\n```').join('\n');
    setRaw(text);
    check(text);
  };

  const chosen = analysed.filter((a) => checked.has(a.i) && IMPORTABLE.has(a.status));
  const toggle = (i: number) => {
    const next = new Set(checked);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    setChecked(next);
  };
  const setGroup = (status: ImportStatus, on: boolean) => {
    const next = new Set(checked);
    for (const a of analysed) if (a.status === status) on ? next.add(a.i) : next.delete(a.i);
    setChecked(next);
  };

  const doImport = () =>
    void run(async () => {
      if (!parsed) return;
      if (isOpen && !rights) throw new Error('Confirm you have the right to share this source first.');
      if (!chosen.length) throw new Error('Tick at least one word to import.');
      const added = await api.importEntries(data.space.id, draftsFor(chosen, parsed.source, data.space.id));
      setData({ ...data, entries: [...data.entries, ...added] });
      if (origin?.batchId) (await import('../../claude/reader')).forgetBatch(origin.batchId);
      setDone(added);
      showToast(`Imported ${added.length} as drafts ✓`);
    });

  // ------------------------------------------------------------ done
  if (done) {
    const first = done[0];
    return (
      <div class="stack">
        <Card class="stack-sm" data-testid="import-done">
          <h2 class="card-title">{done.length.toLocaleString()} words imported as drafts</h2>
          <p>
            They’re only visible to {isOpen ? 'you and the maintainers' : 'you and other teachers'} until they’re published. Each one still needs a voice: the book gives the words, a real speaker gives the
            sound.
          </p>
          {isOpen && !can(role, 'publish') && <p class="small muted">When you publish them, a maintainer checks them first.</p>}
          <div class="actions-col">
            {first && (
              <a class="btn btn-primary" href={`${base}/entry/${first.id}?voice=1`} data-testid="import-record">
                🎙 Start recording them
              </a>
            )}
            <a class="btn" href={`${base}/teach`}>
              Back to {isOpen ? 'Add' : 'Teach'}
            </a>
            <button
              class="btn btn-ghost"
              onClick={() => {
                setDone(null);
                setParsed(null);
                setRaw('');
              }}
            >
              Import another part
            </button>
          </div>
        </Card>
      </div>
    );
  }

  // ------------------------------------------------------------ review
  if (parsed) {
    const by = (s: ImportStatus) => analysed.filter((a) => a.status === s);
    const lang = parsed.language.toLowerCase();
    const mismatch = !!lang && !data.space.name.toLowerCase().includes(lang) && !lang.includes(data.space.name.toLowerCase());
    const src = parsed.source;
    return (
      <div class="stack">
        <Card class="stack-sm">
          <div class="row-between">
            <h2 class="card-title">{src.title ? `“${src.title}”` : 'Untitled source'}</h2>
            <button
              class="btn btn-small btn-ghost"
              onClick={() => {
                setParsed(null);
                setError(null);
              }}
              data-testid="import-back"
            >
              Change file
            </button>
          </div>
          {(src.author || src.year || src.kind) && <p class="small muted">{[src.author, src.year, src.kind].filter(Boolean).join(' · ')}</p>}
          {origin && (
            <div class="stack-sm" data-testid="claude-read-result">
              <p class="small">
                Read by Claude with your API key{origin.cost > 0 ? ` for about ${money(origin.cost)}` : ''}.{' '}
                <button class="link" onClick={() => downloadFile(`${(src.title || 'import').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 60)}.json`, origin.file, 'application/json')} data-testid="claude-save-copy">
                  Save a copy of the file
                </button>{' '}
                <span class="muted">(to import again later without paying again)</span>
              </p>
              {origin.note && <p class="callout-inline small" data-testid="claude-read-note">{origin.note}</p>}
            </div>
          )}
          {!src.title && <p class="small warn-text">The file doesn’t say which book it’s from, so the words won’t be credited. Ask Claude to add the book’s title and author.</p>}
          {mismatch && (
            <p class="callout-inline" data-testid="import-mismatch">
              This file is for {parsed.language}{parsed.variant ? ` (${parsed.variant})` : ''}, but you’re adding words to {data.space.name}.
            </p>
          )}
          {src.pronunciation_key && (
            <details>
              <summary>The book’s pronunciation key</summary>
              <p class="small pre-wrap">{src.pronunciation_key}</p>
            </details>
          )}
          <p class="small muted">
            {analysed.length.toLocaleString()} {analysed.length === 1 ? 'word' : 'words'} read. Everything you import becomes a draft credited to the source, so you can check it, record it and publish it.
          </p>
        </Card>

        {GROUPS.map((g) => {
          const items = by(g.status);
          if (!items.length) return null;
          const on = items.filter((a) => checked.has(a.i)).length;
          const limit = shown[g.status] ?? PAGE;
          return (
            <Card key={g.status} class="stack-sm" data-testid={`import-group-${g.status}`}>
              <div class="row-between">
                <h3 class="card-title">
                  {g.title} <span class="muted">{items.length}</span>
                </h3>
                <button class="btn btn-small" onClick={() => setGroup(g.status, on < items.length)} data-testid={`import-all-${g.status}`}>
                  {on < items.length ? 'Tick all' : 'Untick all'}
                </button>
              </div>
              <p class="small muted">{g.help}</p>
              <div class="list import-list">
                {items.slice(0, limit).map((a) => (
                  <ImportRow key={a.i} a={a} on={checked.has(a.i)} toggle={() => toggle(a.i)} />
                ))}
              </div>
              {items.length > limit && (
                <button class="link" onClick={() => setShown({ ...shown, [g.status]: limit + 500 })}>
                  Show more ({(items.length - limit).toLocaleString()} left)
                </button>
              )}
            </Card>
          );
        })}

        {(LEFT_OUT.some((g) => by(g.status).length) || parsed.problems.length > 0) && (
          <Card class="stack-sm">
            <h3 class="card-title">Not imported</h3>
            {LEFT_OUT.map((g) => {
              const items = by(g.status);
              return items.length ? (
                <details key={g.status} data-testid={`import-left-${g.status}`}>
                  <summary>
                    {g.title}: {items.length}
                  </summary>
                  <ul class="small">
                    {items.slice(0, 200).map((a) => (
                      <li key={a.i}>
                        {a.item.text || a.item.romanization} = {a.item.meaning}
                        {a.existing && a.status === 'have' && <span class="muted"> (you have it)</span>}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null;
            })}
            {parsed.problems.length > 0 && (
              <details data-testid="import-problems">
                <summary>Couldn’t use: {parsed.problems.length}</summary>
                <ul class="small">
                  {parsed.problems.slice(0, 200).map((p) => (
                    <li key={p.n}>
                      #{p.n} {p.label}: {p.message}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Card>
        )}

        {isOpen && (
          <Card>
            <label class="check-row">
              <input type="checkbox" checked={rights} onChange={(e) => setRights(e.currentTarget.checked)} data-testid="import-rights" />
              <span>
                I have the right to share these words openly: the source is in the public domain, openly licensed, my own work, or I have permission. This project is shared under{' '}
                {data.space.license || 'CC BY-SA 4.0'}.
              </span>
            </label>
          </Card>
        )}

        <ErrorNote error={error} />
        <button class="btn btn-primary btn-block" disabled={busy || !chosen.length || (isOpen && !rights)} onClick={doImport} data-testid="import-go">
          {busy ? 'Importing…' : `Import ${chosen.length.toLocaleString()} as drafts`}
        </button>
      </div>
    );
  }

  // ------------------------------------------------------------ get the file
  return (
    <div class="stack">
      <PendingBatches key={batchTick} space={data.space} onResult={(r) => check(r.file, r)} />
      <Card class="stack-sm">
        <h2 class="card-title">📖 Import words from a book</h2>
        <p>
          Claude can read a dictionary, textbook, phrasebook, scripture or word list and pull out what it teaches. You check the results here; they arrive as drafts for you to record. Only what the source
          actually states is kept, and nothing you already have is overwritten.
        </p>
      </Card>

      <Card class="stack-sm" data-testid="import-steps">
        <h3 class="card-title">Use your Claude plan (no extra cost)</h3>
        <ol class="steps">
          <li>
            <button
              class="btn btn-small"
              onClick={async () => showToast((await copyText(instructions)) ? 'Instructions copied ✓' : 'Couldn’t copy: open “See the instructions” and copy them')}
              data-testid="import-copy"
            >
              Copy the instructions
            </button>
          </li>
          <li>
            Open{' '}
            <a href="https://claude.ai/new" target="_blank" rel="noopener noreferrer">
              Claude
            </a>{' '}
            (the app or claude.ai). Attach the PDF or photos of the pages, paste the instructions and send.
          </li>
          <li>Copy Claude’s reply, or download the file it makes, and bring it back here. Long books come in parts: import each part.</li>
        </ol>
        <details>
          <summary>See the instructions</summary>
          <textarea class="mono-small" rows={10} readOnly value={instructions} onFocus={(e) => e.currentTarget.select()} />
        </details>
        <details class="small muted">
          <summary>Using Claude Code?</summary>
          <p>Ask it to “import a book for language-app” and it follows the same format.</p>
        </details>
      </Card>

      <Card class="stack-sm">
        <Field label="Paste Claude’s reply">
          <textarea rows={6} value={raw} onInput={(e) => setRaw(e.currentTarget.value)} placeholder="Paste Claude’s whole reply here" data-testid="import-paste" />
        </Field>
        <div class="row">
          <button class="btn btn-primary" disabled={!raw.trim()} onClick={() => check(raw)} data-testid="import-check">
            Check it
          </button>
          <label class="btn">
            Choose file…
            <input type="file" accept=".json,.txt,application/json,text/plain" multiple class="visually-hidden" onChange={(e) => void readFiles(e.currentTarget.files)} data-testid="import-file" />
          </label>
        </div>
        <ErrorNote error={error} />
      </Card>

      <ClaudeReader space={data.space} onResult={(r) => check(r.file, r)} onBatch={() => setBatchTick((n) => n + 1)} />
    </div>
  );
}

function ImportRow({ a, on, toggle }: { a: AnalysedItem; on: boolean; toggle: () => void }) {
  const it = a.item;
  return (
    <label class="check-row import-row" data-testid="import-row">
      <input type="checkbox" checked={on} onChange={toggle} />
      <span class="grow">
        <span class="import-word">{it.text || it.romanization}</span>
        {it.text && it.romanization && <span class="muted"> · {it.romanization}</span>}
        <span> = {it.meaning}</span>
        <span class="small muted import-meta">
          {a.prompt && a.status === 'prompt' ? `suggested word “${a.prompt.text}”` : categoryTitle(it.category)}
          {it.page && ` · p. ${it.page}`}
          {it.evidence === 'aligned' && ' · from a translation'}
        </span>
        {a.status === 'conflict' && a.existing && (
          <span class="small warn-text import-meta">
            You have: {a.existing.text || a.existing.romanization || '(recording only)'}
            {a.existing.meaning !== it.meaning && ` = ${a.existing.meaning}`}
          </span>
        )}
        {it.quote && <span class="small muted import-quote">“{it.quote}”</span>}
      </span>
      {it.kind !== 'word' && <Badge>{it.kind}</Badge>}
    </label>
  );
}
