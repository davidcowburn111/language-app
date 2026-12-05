/** Start a private circle (people you know) or an open project (anyone can contribute). */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import type { Visibility } from '../../api/types';
import { go, showToast } from '../../state';
import { Card, ErrorNote, Field, Header, Page, useAction } from '../components/common';
import { WordBankPicker } from '../components/WordBank';
import { DEFAULT_WORD_BANK, WORD_BANK_SIZES, type WordBankLevel } from '../../content/wordBank';

export function CreateSpaceScreen() {
  const [visibility, setVisibility] = useState<Visibility>('private');
  const [name, setName] = useState('');
  const [variant, setVariant] = useState('');
  const [region, setRegion] = useState('');
  const [explainIn, setExplainIn] = useState('English');
  const [description, setDescription] = useState('');
  const [bankLevel, setBankLevel] = useState<WordBankLevel>(DEFAULT_WORD_BANK.level);
  const [bankCats, setBankCats] = useState<string[]>([]);
  const { busy, error, run } = useAction();

  const submit = (e: Event) => {
    e.preventDefault();
    void run(async () => {
      if (!name.trim()) throw new Error('Give the language a name.');
      const s = await api.createSpace({
        visibility,
        name: name.trim(),
        variant: variant.trim(),
        region: region.trim(),
        explain_in: explainIn.trim() || 'English',
        description: description.trim(),
        prompt_level: bankLevel,
        prompt_categories: bankLevel === 0 ? [] : bankCats,
      });
      showToast(visibility === 'private' ? 'Circle created. Next: invite your student.' : 'Open project created ✓');
      go(`/s/${s.id}`);
    });
  };

  return (
    <>
      <Header title="Start a language" backTo="/" />
      <Page>
        <form onSubmit={submit} class="stack">
          <div class="choice-grid" role="radiogroup" aria-label="Who it’s for">
            <button type="button" role="radio" aria-checked={visibility === 'private'} class={`choice ${visibility === 'private' ? 'on' : ''}`} onClick={() => setVisibility('private')} data-testid="kind-private">
              <span class="choice-icon">🏡</span>
              <strong>Private circle</strong>
              <span>For people who know each other in real life. You teach, they learn, toward one shared goal. Only people you invite can see it.</span>
            </button>
            <button type="button" role="radio" aria-checked={visibility === 'open'} class={`choice ${visibility === 'open' ? 'on' : ''}`} onClick={() => setVisibility('open')} data-testid="kind-open">
              <span class="choice-icon">🌍</span>
              <strong>Open project</strong>
              <span>A public library for the language that anyone can learn from and add to. New words wait for you to check and approve them.</span>
            </button>
          </div>
          <Card class="stack">
            <Field label="Language" hint="e.g. Konkani">
              <input name="name" required value={name} onInput={(e) => setName(e.currentTarget.value)} />
            </Field>
            <Field label="Dialect or variety (optional)" hint="e.g. Malvani, the way Aaji speaks it. This keeps different dialects apart.">
              <input name="variant" value={variant} onInput={(e) => setVariant(e.currentTarget.value)} />
            </Field>
            <Field label="Where it’s spoken (optional)" hint="e.g. Sindhudurg, Maharashtra">
              <input name="region" value={region} onInput={(e) => setRegion(e.currentTarget.value)} />
            </Field>
            <Field label="Explain words in" hint="The language you write meanings in. The app’s built-in suggested words are in English.">
              <input name="explain_in" value={explainIn} onInput={(e) => setExplainIn(e.currentTarget.value)} />
            </Field>
            {visibility === 'open' && (
              <>
                <Field label="About this project (optional)">
                  <textarea rows={3} value={description} onInput={(e) => setDescription(e.currentTarget.value)} />
                </Field>
                <p class="small muted">Open projects are shared under the CC BY-SA 4.0 license: anyone may use and share the words and recordings, with credit, under the same terms.</p>
              </>
            )}
          </Card>
          <details class="card" data-testid="create-more">
            <summary data-testid="more-options">
              More options (you can change these later)
              <br />
              <span class="small muted">Word bank: {WORD_BANK_SIZES[bankLevel]!.title}</span>
            </summary>
            <div class="stack-sm">
              <h2 class="card-title">Starting word bank</h2>
              <p class="small muted">
                The app suggests English words and phrases for {visibility === 'private' ? 'you' : 'contributors'} to say in {name.trim() || 'the language'}, a few at a time,
                most useful first. Choose how many to start with. You can change this, pick categories, or hide words with no equivalent any time in Settings.
              </p>
              <WordBankPicker
                level={bankLevel}
                categories={bankCats}
                onChange={(l, c) => {
                  setBankLevel(l);
                  setBankCats(c);
                }}
              />
            </div>
          </details>
          <ErrorNote error={error} />
          <button class="btn btn-primary" disabled={busy} data-testid="create-submit">
            {busy ? 'Creating…' : visibility === 'private' ? 'Create circle' : 'Create open project'}
          </button>
        </form>
      </Page>
    </>
  );
}
