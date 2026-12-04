/**
 * Import screen, with a connected API key: choose a PDF or photos, see the estimate, and have Claude read
 * it now or as a half-price batch. Results go to the same review as a pasted file.
 */
import { useEffect, useState } from 'preact/hooks';
import { claudeKey, claudeModel, saveClaudeModel } from '../../claude/key';
import { MODELS, estimateCost, modelChoice, money, moneyRange, type ModelId } from '../../claude/models';
import type { PageSource } from '../../claude/pages';
import type { Progress, RunResult, SavedBatch, SourceDetails } from '../../claude/reader';
import type { SpaceSummary } from '../../api/types';
import { relativeDay, today } from '../../domain/dates';
import { showToast } from '../../state';
import { Card, ErrorNote, Field, Progress as Bar, useAction } from '../components/common';

/** What the reader hands to the review screen. */
export interface ReadResult {
  file: string;
  /** e.g. "Stopped at pages 41–50: …" or pages that couldn't be read. */
  note: string;
  cost: number;
  batchId?: string;
}

const KINDS = ['dictionary', 'textbook', 'phrasebook', 'grammar', 'scripture', 'stories', 'word list', 'other'];
const reader = () => import('../../claude/reader');

function noteFor(run: RunResult): string {
  const parts: string[] = [];
  if (run.stopped) parts.push(`Stopped at ${run.stopped.at.from === run.stopped.at.to ? 'page' : 'pages'} ${run.stopped.at.from}${run.stopped.at.to !== run.stopped.at.from ? `–${run.stopped.at.to}` : ''}: ${run.stopped.why} Import these, then read the rest from page ${run.stopped.at.from}.`);
  for (const f of run.failed.slice(0, 10)) parts.push(`Couldn’t read ${f.range.from === f.range.to ? `page ${f.range.from}` : `pages ${f.range.from}–${f.range.to}`}: ${f.why}.`);
  if (run.failed.length > 10) parts.push(`…and ${run.failed.length - 10} more groups of pages.`);
  return parts.join(' ');
}

export function ClaudeReader({ space, onResult, onBatch }: { space: SpaceSummary; onResult: (r: ReadResult) => void; onBatch: () => void }) {
  const key = claudeKey.value;
  const model = claudeModel.value;
  const [pages, setPages] = useState<PageSource | null>(null);
  const [source, setSource] = useState<SourceDetails>({ title: '', author: '', year: '', kind: 'dictionary' });
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(1);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [preparing, setPreparing] = useState<string | null>(null);
  const [abort, setAbort] = useState<AbortController | null>(null);
  const { busy, error, setError, run } = useAction();

  if (!key) {
    return (
      <Card class="stack-sm" data-testid="claude-reader-off">
        <h3 class="card-title">Or have the app read it</h3>
        <p class="small muted">
          With your own Claude API key, the app can read a PDF or photos of the pages itself (billed by Anthropic to your API account). <a href="#/settings">Connect Claude in Settings</a>.
        </p>
      </Card>
    );
  }

  const choose = (files: FileList | null) =>
    void run(async () => {
      if (!files?.length) return;
      setPages(null);
      const { openPages } = await import('../../claude/pages');
      const p = await openPages([...files]);
      setPages(p);
      setFrom(1);
      setTo(p.pages);
      if (!source.title && p.kind === 'pdf') setSource({ ...source, title: p.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() });
    });

  const first = Math.max(1, Math.min(from, pages?.pages ?? 1));
  const last = Math.max(first, Math.min(to, pages?.pages ?? 1));
  const count = last - first + 1;
  const size = pages?.kind === 'images' ? 8 : 10;
  const groups = Math.ceil(count / size);
  const now = estimateCost(count, groups, model, false);
  const half = estimateCost(count, groups, model, true);

  const check = () => {
    if (!pages) throw new Error('Choose a PDF or photos first.');
    if (!source.title.trim()) throw new Error('Add the title, so every word is credited to it.');
  };
  const details = (): SourceDetails => ({ title: source.title.trim(), author: source.author.trim(), year: source.year.trim(), kind: source.kind });

  const readNowClick = () =>
    void run(async () => {
      check();
      if (!confirm(`Have Claude read ${count} ${pages!.kind === 'pdf' ? 'pages' : 'photos'} now? Estimated cost ${moneyRange(now)} on your API account.`)) return;
      const r = await reader();
      const ctrl = new AbortController();
      setAbort(ctrl);
      try {
        const result = await r.readNow({ key, model, space, pages: pages!, source: details(), ranges: r.makeRanges(first, last, size), signal: ctrl.signal, onProgress: setProgress });
        if (!result.entries.length && (result.stopped || result.failed.length)) throw new Error(noteFor(result) || 'Nothing was read.');
        onResult({ file: r.importFileFrom(space, details(), result), note: noteFor(result), cost: result.cost });
      } finally {
        setAbort(null);
        setProgress(null);
      }
    });

  const batchClick = () =>
    void run(async () => {
      check();
      if (!confirm(`Send ${count} ${pages!.kind === 'pdf' ? 'pages' : 'photos'} to Claude as a batch? Half price (${moneyRange(half)}); usually ready within an hour, at most a day. Come back to this screen to collect the words.`)) return;
      const r = await reader();
      try {
        await r.startBatch({ key, model, space, spaceId: space.id, pages: pages!, source: details(), ranges: r.makeRanges(first, last, size), onPrepared: (d, t) => setPreparing(`Preparing ${d} of ${t}…`) });
      } finally {
        setPreparing(null);
      }
      showToast('Sent ✓ Check back here for the words.');
      setPages(null);
      onBatch();
    });

  if (progress) {
    const pct = progress.total ? (progress.done / progress.total) * 100 : 0;
    return (
      <Card class="stack-sm" data-testid="claude-progress">
        <h3 class="card-title">Claude is reading “{source.title}”</h3>
        <Bar value={pct} label="Pages read" />
        <p class="small">
          {progress.current ? `Reading ${progress.current.from === progress.current.to ? `page ${progress.current.from}` : `pages ${progress.current.from}–${progress.current.to}`}` : 'Finishing'} ·{' '}
          {progress.done} of {progress.total} done · {progress.entries} entries so far · {money(progress.cost)} so far
        </p>
        <p class="small muted">Keep this screen open. Stopping keeps what’s been read.</p>
        <button class="btn btn-small" onClick={() => abort?.abort()} data-testid="claude-stop">
          Stop
        </button>
      </Card>
    );
  }

  return (
    <Card class="stack-sm" data-testid="claude-reader">
      <h3 class="card-title">Or have the app read it (your API key)</h3>
      <p class="small muted">The file goes straight from this device to Anthropic. The app never stores the book.</p>
      <label class="btn">
        {pages ? 'Choose a different file…' : 'Choose a PDF or photos…'}
        <input type="file" accept="application/pdf,.pdf,image/*" multiple class="visually-hidden" onChange={(e) => choose(e.currentTarget.files)} data-testid="claude-file" />
      </label>
      {pages && (
        <>
          <p class="small" data-testid="claude-file-info">
            {pages.name} · {pages.pages.toLocaleString()} {pages.kind === 'pdf' ? (pages.pages === 1 ? 'page' : 'pages') : pages.pages === 1 ? 'photo' : 'photos, in name order'}
          </p>
          <Field label="Title">
            <input value={source.title} onInput={(e) => setSource({ ...source, title: e.currentTarget.value })} data-testid="claude-title" />
          </Field>
          <div class="two-col">
            <Field label="Author or editor">
              <input value={source.author} onInput={(e) => setSource({ ...source, author: e.currentTarget.value })} />
            </Field>
            <Field label="Year">
              <input value={source.year} inputMode="numeric" onInput={(e) => setSource({ ...source, year: e.currentTarget.value })} />
            </Field>
          </div>
          <Field label="What kind of source">
            <select value={source.kind} onChange={(e) => setSource({ ...source, kind: e.currentTarget.value })}>
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </Field>
          {pages.pages > 1 && (
            <div class="two-col">
              <Field label={pages.kind === 'pdf' ? 'From page' : 'From photo'}>
                <input type="number" min={1} max={pages.pages} value={first} onInput={(e) => setFrom(Number(e.currentTarget.value) || 1)} data-testid="claude-from" />
              </Field>
              <Field label="To">
                <input type="number" min={1} max={pages.pages} value={last} onInput={(e) => setTo(Number(e.currentTarget.value) || 1)} data-testid="claude-to" />
              </Field>
            </div>
          )}
          <Field label="Model">
            <select value={model} onChange={(e) => saveClaudeModel(e.currentTarget.value as ModelId)} data-testid="claude-reader-model">
              {MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} ({moneyRange(estimateCost(count, groups, m.id, false))})
                </option>
              ))}
            </select>
          </Field>
          <p class="small muted">
            {modelChoice(model).description} Estimates are rough: a dense dictionary page costs more than a page of stories. You’ll see the real cost after.
          </p>
          <ErrorNote error={error} />
          {preparing && <p class="small muted">{preparing}</p>}
          <div class="actions-col">
            <button class="btn btn-primary" disabled={busy} onClick={readNowClick} data-testid="claude-read">
              Read now · {moneyRange(now)}
            </button>
            <button class="btn" disabled={busy} onClick={batchClick} data-testid="claude-batch">
              Half price, within a day · {moneyRange(half)}
            </button>
          </div>
        </>
      )}
      {!pages && <ErrorNote error={error} />}
      {!pages && error && (
        <button class="btn btn-small btn-ghost" onClick={() => setError(null)}>
          OK
        </button>
      )}
    </Card>
  );
}

/** Batches sent from this device for this space: check on them and collect the words when ready. */
export function PendingBatches({ space, onResult }: { space: SpaceSummary; onResult: (r: ReadResult) => void }) {
  const key = claudeKey.value;
  const [batches, setBatches] = useState<SavedBatch[]>([]);
  const [status, setStatus] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();

  useEffect(() => {
    void reader().then((r) => {
      const list = r.savedBatches(space.id);
      setBatches(list);
      if (key && list.length) for (const b of list) void check(b, true);
    });
  }, [space.id, key]);

  if (!batches.length) return null;

  async function check(b: SavedBatch, quiet = false) {
    const r = await reader();
    try {
      const s = await r.checkBatch(key, b);
      if (s.state === 'working') setStatus((x) => ({ ...x, [b.id]: `Still reading: ${s.done} of ${s.total} groups of pages done.` }));
      else if (s.state === 'gone') {
        r.forgetBatch(b.id);
        setBatches(r.savedBatches(space.id));
        if (!quiet) showToast('That batch is no longer available.');
      } else {
        const { run: result } = s;
        if (!result.entries.length) {
          setStatus((x) => ({ ...x, [b.id]: `Finished, but no words came back. ${noteFor(result)}` }));
          return;
        }
        setStatus((x) => ({ ...x, [b.id]: 'Ready ✓' }));
        if (!quiet) onResult({ file: r.importFileFrom(space, b.source, result), note: noteFor(result), cost: result.cost, batchId: b.id });
      }
    } catch (e) {
      setStatus((x) => ({ ...x, [b.id]: e instanceof Error ? e.message : String(e) }));
    }
  }

  return (
    <Card class="stack-sm" data-testid="pending-batches">
      <h3 class="card-title">📬 Books Claude is reading</h3>
      {!key && <p class="small muted">Connect Claude in Settings (with the same key) to collect these.</p>}
      {batches.map((b) => {
        const day = b.createdAt.slice(0, 10);
        return (
          <div key={b.id} class="stack-sm batch-row" data-testid="batch-row">
            <div>
              <strong>“{b.source.title}”</strong> <span class="small muted">· {b.fileName} · sent {day === today() ? 'today' : relativeDay(day)}</span>
            </div>
            {status[b.id] && (
              <p class="small" data-testid="batch-status">
                {status[b.id]}
              </p>
            )}
            {key && (
              <div class="row">
                <button class="btn btn-small btn-primary" disabled={busy} onClick={() => void run(() => check(b))} data-testid="batch-check">
                  {status[b.id] === 'Ready ✓' ? 'Review the words' : 'Check now'}
                </button>
                <button
                  class="btn btn-small btn-ghost"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      if (!confirm('Cancel this batch? Pages already read are still charged.')) return;
                      const r = await reader();
                      await r.cancelBatch(key, b);
                      setBatches(r.savedBatches(space.id));
                    })
                  }
                  data-testid="batch-cancel"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        );
      })}
      <ErrorNote error={error} />
    </Card>
  );
}

