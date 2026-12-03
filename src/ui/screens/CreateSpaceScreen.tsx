/** Start a private circle (people you know) or an open project (anyone can contribute). */
import { useState } from 'preact/hooks';
import { api } from '../../api';
import type { Visibility } from '../../api/types';
import { go, showToast } from '../../state';
import { Card, ErrorNote, Field, Header, Page, useAction } from '../components/common';

export function CreateSpaceScreen() {
  const [visibility, setVisibility] = useState<Visibility>('private');
  const [name, setName] = useState('');
  const [variant, setVariant] = useState('');
  const [region, setRegion] = useState('');
  const [explainIn, setExplainIn] = useState('English');
  const [description, setDescription] = useState('');
  const { busy, error, run } = useAction();

  const submit = (e: Event) => {
    e.preventDefault();
    void run(async () => {
      if (!name.trim()) throw new Error('Give the language a name.');
      const s = await api.createSpace({ visibility, name: name.trim(), variant: variant.trim(), region: region.trim(), explain_in: explainIn.trim() || 'English', description: description.trim() });
      showToast(visibility === 'private' ? 'Circle created. Next: invite your student.' : 'Open project created ✓');
      go(`/s/${s.id}`);
    });
  };

  return (
    <>
      <Header title="Start a language" backTo="/" />
      <Page>
        <form onSubmit={submit} class="stack">
          <div class="choice-grid" role="radiogroup" aria-label="Kind of space">
            <button type="button" role="radio" aria-checked={visibility === 'private'} class={`choice ${visibility === 'private' ? 'on' : ''}`} onClick={() => setVisibility('private')} data-testid="kind-private">
              <span class="choice-icon">🏡</span>
              <strong>Private circle</strong>
              <span>For people who know each other in real life. You teach, they learn, toward one shared goal. Only people you invite can see it.</span>
            </button>
            <button type="button" role="radio" aria-checked={visibility === 'open'} class={`choice ${visibility === 'open' ? 'on' : ''}`} onClick={() => setVisibility('open')} data-testid="kind-open">
              <span class="choice-icon">🌍</span>
              <strong>Open project</strong>
              <span>An open-source library anyone can learn from and add to. New additions wait for you (the maintainer) to approve them.</span>
            </button>
          </div>
          <Card class="stack">
            <Field label="Language" hint="e.g. Konkani">
              <input name="name" required value={name} onInput={(e) => setName(e.currentTarget.value)} />
            </Field>
            <Field label="Dialect or variety" hint="e.g. Malvani, the way Aaji speaks it. This keeps different dialects apart.">
              <input name="variant" value={variant} onInput={(e) => setVariant(e.currentTarget.value)} />
            </Field>
            <Field label="Where it’s spoken (optional)" hint="e.g. Sindhudurg, Maharashtra">
              <input name="region" value={region} onInput={(e) => setRegion(e.currentTarget.value)} />
            </Field>
            <Field label="Explain words in" hint="The language prompts and meanings are written in">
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
          <ErrorNote error={error} />
          <button class="btn btn-primary" disabled={busy} data-testid="create-submit">
            {busy ? 'Creating…' : visibility === 'private' ? 'Create circle' : 'Create open project'}
          </button>
        </form>
      </Page>
    </>
  );
}
