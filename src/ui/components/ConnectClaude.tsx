/** Settings → Connect Claude: someone's own API key, kept on this device, for reading books in the app. */
import { useState } from 'preact/hooks';
import { claudeKey, claudeModel, forgetClaudeKey, looksLikeKey, maskedKey, saveClaudeKey, saveClaudeModel } from '../../claude/key';
import { MODELS, modelChoice, type ModelId } from '../../claude/models';
import { showToast } from '../../state';
import { Card, ErrorNote, Field, useAction } from './common';

export function ConnectClaudeCard() {
  const key = claudeKey.value;
  const [draft, setDraft] = useState('');
  const { busy, error, run } = useAction();

  const connect = () =>
    void run(async () => {
      const k = draft.trim();
      if (!looksLikeKey(k)) throw new Error('That doesn’t look like a Claude API key. It starts with “sk-ant-”.');
      const { checkKey } = await import('../../claude/reader');
      await checkKey(k);
      saveClaudeKey(k);
      setDraft('');
      showToast('Claude connected ✓');
    });

  return (
    <Card class="stack-sm" data-testid="connect-claude">
      <h2 class="card-title">Connect Claude (optional)</h2>
      <p class="small">
        Lets the app read books, dictionaries and scriptures for you (Teach → <em>Import words from a book</em>). It uses an API key from the Claude Console, and Anthropic bills that account for what it
        reads. The app shows an estimate before anything is sent.
      </p>
      <p class="small muted">
        A Claude Pro or Max plan can’t be connected to other apps. To use your plan instead, follow “Use your Claude plan” on the import screen: no key needed.
      </p>
      {key ? (
        <>
          <p class="small" data-testid="claude-connected">
            ✓ Connected: <code>{maskedKey(key)}</code>. Stored on this device only: it’s never sent to this app’s server or saved to your account, and signing out removes it.
          </p>
          <Field label="Model for reading books" hint={modelChoice(claudeModel.value).description}>
            <select value={claudeModel.value} onChange={(e) => saveClaudeModel(e.currentTarget.value as ModelId)} data-testid="claude-model">
              {MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} ({m.name})
                </option>
              ))}
            </select>
          </Field>
          <button
            class="btn btn-small btn-danger"
            onClick={() => {
              forgetClaudeKey();
              showToast('Key removed from this device');
            }}
            data-testid="claude-key-remove"
          >
            Remove key
          </button>
        </>
      ) : (
        <>
          <Field label="Claude API key" hint="Create one in the Claude Console (platform.claude.com) under API keys. It stays on this device.">
            <input
              type="password"
              autoComplete="off"
              spellcheck={false}
              placeholder="sk-ant-…"
              value={draft}
              onInput={(e) => setDraft(e.currentTarget.value)}
              data-testid="claude-key"
            />
          </Field>
          <ErrorNote error={error} />
          <button class="btn btn-small btn-primary" disabled={busy || !draft.trim()} onClick={connect} data-testid="claude-key-save">
            {busy ? 'Checking…' : 'Connect'}
          </button>
        </>
      )}
    </Card>
  );
}
