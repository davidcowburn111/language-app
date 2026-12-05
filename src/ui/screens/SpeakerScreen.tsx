/**
 * The page a native speaker opens from a teacher's link (#/r/<token>). No account: the token is the
 * key. One word at a time, big buttons, everything saved as they go, until they press Submit.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../../api';
import { SPEAKER_AUDIO, type AnswerSkip, type OpenedLink, type SpeakerAnswerDraft } from '../../api/types';
import { canRecord } from '../../audio/recorder';
import { APP_NAME, SITE_URL } from '../../config/backend';
import { answerDone, answerFilled, consentText, minutesFor } from '../../domain/speakerLinks';
import { errorText } from '../../state';
import { Card, Empty, ErrorNote, Field, Progress, Spinner, useAction } from '../components/common';
import { Recorder, type Clip } from '../components/Audio';

type Step = { kind: 'welcome' } | { kind: 'item'; at: number } | { kind: 'check' } | { kind: 'thanks' };
type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const blank = (key: string): SpeakerAnswerDraft => ({ item_key: key, text: '', romanization: '', note: '', skipped: null, audio_path: null, audio_mime: null });

function Shell({ link, children }: { link?: OpenedLink | null; children: ComponentChildren }) {
  return (
    <>
      <header class="topbar speaker-top">
        <span class="topbar-spacer" />
        <div class="topbar-title">
          <h1>{link ? link.language.name : APP_NAME}</h1>
          {link && <p>{[link.language.variant, link.asked_by && `for ${link.asked_by}`].filter(Boolean).join(' · ')}</p>}
        </div>
        <div class="topbar-right" />
      </header>
      <main class="page speaker-page">
        {children}
        <p class="small muted center speaker-foot">
          Made with{' '}
          <a href={SITE_URL} target="_blank" rel="noopener">
            {APP_NAME}
          </a>
          : learn a language from someone you know.
        </p>
      </main>
    </>
  );
}

export function SpeakerScreen({ token }: { token: string }) {
  const [link, setLink] = useState<OpenedLink | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Map<string, SpeakerAnswerDraft>>(new Map());
  const [step, setStep] = useState<Step>({ kind: 'welcome' });
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [n, setN] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoadError(null);
    api
      .openSpeakerLink(token)
      .then((l) => {
        if (!alive) return;
        setLink(l);
        if (!l) return;
        const map = new Map(l.items.map((i) => [i.key, blank(i.key)]));
        for (const a of l.answers) map.set(a.item_key, a);
        setAnswers(map);
        // Coming back: skip the welcome and carry on where they stopped.
        if (l.status === 'open' && l.speaker_name && l.consent) {
          const next = l.items.findIndex((i) => !answerDone(map.get(i.key)));
          setStep(next === -1 ? { kind: 'check' } : { kind: 'item', at: next });
        }
      })
      .catch((e) => alive && setLoadError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [token, n]);

  useEffect(() => window.scrollTo(0, 0), [step.kind, step.kind === 'item' ? step.at : -1]);

  if (loadError)
    return (
      <Shell>
        <Empty icon="📶" title="Couldn’t open the link">
          <p>{loadError}</p>
          <button class="btn btn-primary" onClick={() => setN((x) => x + 1)}>
            Try again
          </button>
        </Empty>
      </Shell>
    );
  if (link === undefined)
    return (
      <Shell>
        <Spinner label="Opening…" />
      </Shell>
    );
  if (link === null)
    return (
      <Shell>
        <Empty icon="🔗" title="This link doesn’t work">
          <p>Check that you have the whole link (it’s long), or ask the person who sent it for a new one.</p>
        </Empty>
      </Shell>
    );
  if (step.kind === 'thanks')
    return (
      <Shell link={link}>
        <Empty icon="🙏" title={`Thank you${link.speaker_name ? `, ${link.speaker_name}` : ''}!`}>
          <p data-testid="speaker-thanks">
            Your answers were sent to {link.asked_by || 'the person who asked'}. Learners will hear {link.language.name} the way you speak it.
          </p>
          <p class="small muted">You can close this page now.</p>
        </Empty>
      </Shell>
    );
  if (link.status === 'submitted')
    return (
      <Shell link={link}>
        <Empty icon="✅" title="Already sent">
          <p data-testid="speaker-submitted">
            {link.speaker_name ? `Thank you, ${link.speaker_name}! ` : ''}These answers were sent to {link.asked_by || 'the person who asked'}. To change something, ask them to reopen the link.
          </p>
        </Empty>
      </Shell>
    );
  if (link.status === 'closed')
    return (
      <Shell link={link}>
        <Empty icon="🔒" title="This link is closed">
          <p data-testid="speaker-closed">{link.asked_by || 'The person who sent it'} closed this link. If you’d still like to help, ask them for a new one.</p>
        </Empty>
      </Shell>
    );

  /** The link stopped accepting answers while they were on the page (submitted elsewhere, or closed). */
  const gone = () => setN((x) => x + 1);

  return (
    <Shell link={link}>
      <OpenLink link={link} token={token} answers={answers} setAnswers={setAnswers} step={step} setStep={setStep} saveState={saveState} setSaveState={setSaveState} onGone={gone} />
    </Shell>
  );
}

interface OpenProps {
  link: OpenedLink;
  token: string;
  answers: Map<string, SpeakerAnswerDraft>;
  setAnswers: (m: Map<string, SpeakerAnswerDraft>) => void;
  step: Step;
  setStep: (s: Step) => void;
  saveState: SaveState;
  setSaveState: (s: SaveState) => void;
  onGone: () => void;
}

function OpenLink(props: OpenProps) {
  const { link, token, answers, setAnswers, step, setSaveState, onGone } = props;
  // Saves for one word run one after another, so a quick re-record can't be overwritten by an older save.
  const queue = useRef(new Map<string, Promise<unknown>>());
  const latest = useRef(answers);
  latest.current = answers;

  const save = (key: string, patch: Partial<SpeakerAnswerDraft>) => {
    const next = { ...(latest.current.get(key) ?? blank(key)), ...patch };
    const map = new Map(latest.current);
    map.set(key, next);
    latest.current = map;
    setAnswers(map);
    setSaveState('saving');
    const run = (queue.current.get(key) ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => api.saveSpeakerAnswer(token, next))
      .then((ok) => {
        if (!ok) return onGone();
        setSaveState('saved');
      })
      .catch(() => setSaveState('error'));
    queue.current.set(key, run);
    return run;
  };

  if (step.kind === 'welcome') return <Welcome {...props} />;
  if (step.kind === 'check') return <Check {...props} />;
  const at = step.kind === 'item' ? step.at : 0;
  const item = link.items[at]!;
  return <ItemCard key={item.key} {...props} at={at} save={save} />;
}

function Welcome({ link, token, setStep, onGone }: OpenProps) {
  const [name, setName] = useState(link.speaker_name);
  const [place, setPlace] = useState(link.speaker_place);
  const [agree, setAgree] = useState(link.consent);
  const { busy, error, run } = useAction();
  const items = link.items.length;
  const asker = link.asked_by || 'Someone';
  const lang = link.language.variant ? `${link.language.name} (${link.language.variant})` : link.language.name;

  const start = () =>
    void run(async () => {
      if (!name.trim()) throw new Error('Please add your name.');
      if (!agree) throw new Error(`Please tick the box, so ${link.asked_by || 'they'} can use your answers.`);
      const ok = await api.saveSpeakerAbout(token, name.trim(), place.trim(), true);
      if (!ok) return onGone();
      link.speaker_name = name.trim();
      link.speaker_place = place.trim();
      link.consent = true;
      setStep({ kind: 'item', at: 0 });
    });

  return (
    <div class="stack">
      <div class="speaker-hero">
        <div class="big-emoji" aria-hidden="true">
          🎙
        </div>
        <h2 data-testid="speaker-hello">{link.label ? `Hello ${link.label}!` : 'Hello!'}</h2>
        <p class="lead">
          <strong>{asker}</strong> is learning <strong>{lang}</strong> and would love your help.
        </p>
      </div>
      {link.message && <blockquote class="speaker-message pre-wrap">{link.message}</blockquote>}
      <Card class="stack-sm">
        <h3 class="card-title">How it works</h3>
        <ol class="steps">
          <li>
            You’ll see {items} {items === 1 ? 'word or phrase' : 'words and phrases'} in {link.language.explain_in || 'English'}, one at a time.
          </li>
          <li>
            {link.wants === 'text'
              ? `Write how you say each one in ${link.language.name}.`
              : `Tap the red button and say it in ${link.language.name}, the way you naturally would.${link.wants === 'both' ? ' You can write it too.' : ''}`}
          </li>
          <li>
            Skip any you don’t know. At the end, check your answers and press <strong>Submit</strong>.
          </li>
        </ol>
        <p class="small muted">About {minutesFor(items, link.wants)} min. Everything saves as you go, so you can stop and come back to this link later, until you press Submit.</p>
      </Card>
      <Card class="stack">
        <Field label="Your name" hint={`So ${link.asked_by || 'they'} know${link.asked_by ? 's' : ''} whose voice it is.`}>
          <input value={name} maxLength={80} autoComplete="name" onInput={(e) => setName(e.currentTarget.value)} data-testid="speaker-name" />
        </Field>
        <Field label="Where you’re from (optional)" hint="The town or region where you grew up speaking it. Learners like to hear how it differs from place to place.">
          <input value={place} maxLength={120} placeholder="e.g. Malvan, Sindhudurg" onInput={(e) => setPlace(e.currentTarget.value)} data-testid="speaker-place" />
        </Field>
        <label class="check-row consent">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.currentTarget.checked)} data-testid="speaker-consent" />
          <span>
            I agree: {consentText({ visibility: link.language.visibility, askedBy: link.asked_by, language: link.language.name, license: link.language.license })}
          </span>
        </label>
        <ErrorNote error={error} />
        <button class="btn btn-primary btn-big btn-block" disabled={busy} onClick={start} data-testid="speaker-start">
          {busy ? 'One moment…' : 'Start'}
        </button>
        {link.wants !== 'text' && (
          <p class="small muted center">
            Your phone will ask to use the microphone: tap <strong>Allow</strong>.
          </p>
        )}
      </Card>
    </div>
  );
}

const SKIP_LABEL: Record<AnswerSkip, string> = { unknown: 'I don’t know this one', nosay: 'We don’t say this' };

function ItemCard({ link, answers, setStep, saveState, at, save }: OpenProps & { at: number; save: (key: string, patch: Partial<SpeakerAnswerDraft>) => Promise<unknown> }) {
  const item = link.items[at]!;
  const saved = answers.get(item.key) ?? blank(item.key);
  const [text, setText] = useState(saved.text);
  const [roman, setRoman] = useState(saved.romanization);
  const [note, setNote] = useState(saved.note);
  const [writing, setWriting] = useState(link.wants !== 'audio' || !!saved.text || !!saved.romanization);
  const [clip, setClip] = useState<Clip | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const total = link.items.length;
  const done = link.items.filter((i) => answerDone(answers.get(i.key))).length;
  const record = link.wants !== 'text';
  const lang = link.language.name;

  /** Save typed changes (when leaving the word or a field). */
  const flush = () => {
    if (text.trim() === saved.text && roman.trim() === saved.romanization && note.trim() === saved.note) return;
    const wrote = !!(text.trim() || roman.trim());
    void save(item.key, { text: text.trim(), romanization: roman.trim(), note: note.trim(), ...(wrote ? { skipped: null } : {}) });
  };
  const goTo = (s: Step) => {
    flush();
    setStep(s);
  };
  const next = () => goTo(at + 1 < total ? { kind: 'item', at: at + 1 } : { kind: 'check' });

  const onClip = async (c: Clip | null) => {
    setClip(c);
    setUploadError(null);
    if (!c) return;
    setUploading(true);
    try {
      const path = await api.uploadSpeakerAudio(link.id, item.key, c.blob, c.mime);
      await save(item.key, { audio_path: path, audio_mime: c.mime.split(';')[0]!, skipped: null });
      URL.revokeObjectURL(c.url);
      setClip(null);
    } catch (e) {
      setUploadError(`Your recording didn’t save: ${errorText(e)} Check your connection and record it again.`);
    } finally {
      setUploading(false);
    }
  };
  const skip = (why: AnswerSkip) => {
    void save(item.key, { skipped: saved.skipped === why ? null : why });
    if (saved.skipped !== why) setTimeout(next, 250);
  };

  return (
    <div class="stack">
      <div class="speaker-progress">
        <Progress value={(done / total) * 100} label="Your progress" />
        <div class="row-between small">
          <span data-testid="speaker-position">
            {at + 1} of {total}
          </span>
          <button class="link-btn" onClick={() => goTo({ kind: 'check' })} data-testid="speaker-see-all">
            See all
          </button>
        </div>
      </div>
      <Card class="speaker-card stack">
        <div>
          <p class="small muted">How do you say this in {lang}?</p>
          <p class="speaker-prompt" data-testid="speaker-prompt">
            {item.prompt}
          </p>
          {item.hint && <p class="small muted">{item.hint}</p>}
        </div>
        {record &&
          (canRecord() ? (
            <div class="speaker-rec">
              <Recorder
                clip={clip}
                onClip={(c) => void onClip(c)}
                existing={saved.audio_path ? SPEAKER_AUDIO + saved.audio_path : null}
                onRemoveExisting={() => void save(item.key, { audio_path: null, audio_mime: null })}
              />
              {uploading && <p class="small muted">Saving your recording…</p>}
              {saved.audio_path && !clip && !uploading && <p class="small good-text">✓ Recorded. Listen back, or record it again.</p>}
              <ErrorNote error={uploadError} />
            </div>
          ) : (
            <p class="callout-inline small" data-testid="speaker-no-mic">
              Recording doesn’t work in this browser. Open the link in Chrome (Android) or Safari (iPhone) to record. {link.wants === 'both' && 'You can still write your answers here.'}
            </p>
          ))}
        {writing ? (
          <div class="stack-sm">
            <Field label={link.wants === 'text' ? `Write it in ${lang}` : `Write it in ${lang} (optional)`}>
              <input value={text} onInput={(e) => setText(e.currentTarget.value)} onBlur={flush} lang="" data-testid="speaker-text" />
            </Field>
            <Field label="In English letters (optional)" hint="How it sounds, if you write it another way above.">
              <input value={roman} onInput={(e) => setRoman(e.currentTarget.value)} onBlur={flush} data-testid="speaker-roman" />
            </Field>
          </div>
        ) : (
          <button class="link-btn" onClick={() => setWriting(true)} data-testid="speaker-add-writing">
            ✍ Write it too (optional)
          </button>
        )}
        <details open={!!saved.note}>
          <summary class="small">Add a note (optional)</summary>
          <textarea
            rows={2}
            value={note}
            maxLength={1000}
            placeholder="e.g. only older people say this, or a more polite way to say it"
            onInput={(e) => setNote(e.currentTarget.value)}
            onBlur={flush}
            data-testid="speaker-note"
          />
        </details>
        {!answerFilled(saved) && !text.trim() && !roman.trim() && (
        <div class="row speaker-skips">
          {(['unknown', 'nosay'] as AnswerSkip[]).map((why) => (
            <button key={why} class={`chip ${saved.skipped === why ? 'on' : ''}`} aria-pressed={saved.skipped === why} onClick={() => skip(why)} data-testid={`speaker-skip-${why}`}>
              {SKIP_LABEL[why]}
            </button>
          ))}
        </div>
        )}
      </Card>
      <div class="speaker-nav">
        <button class="btn btn-big" disabled={at === 0 || uploading} onClick={() => goTo({ kind: 'item', at: at - 1 })} data-testid="speaker-back">
          ‹ Back
        </button>
        <button class="btn btn-primary btn-big" disabled={uploading} onClick={next} data-testid="speaker-next">
          {at + 1 < total ? 'Next ›' : 'Check my answers'}
        </button>
      </div>
      <p class={`small center ${saveState === 'error' ? 'error' : 'muted'}`} aria-live="polite" data-testid="speaker-save-state">
        {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved ✓' : saveState === 'error' ? 'Couldn’t save. Check your connection and try again.' : ''}
      </p>
    </div>
  );
}

function Check({ link, token, answers, setStep, onGone }: OpenProps) {
  const { busy, error, run } = useAction();
  const list = link.items.map((i, at) => ({ i, at, a: answers.get(i.key) }));
  const filled = list.filter((x) => answerFilled(x.a)).length;
  const skipped = list.filter((x) => !answerFilled(x.a) && x.a?.skipped).length;
  const left = list.length - filled - skipped;
  const asker = link.asked_by || 'them';

  const submit = () =>
    void run(async () => {
      if (!confirm(`Send your answers to ${asker}? You won’t be able to change them after.`)) return;
      const ok = await api.submitSpeakerLink(token);
      if (!ok) return onGone();
      setStep({ kind: 'thanks' });
    });

  return (
    <div class="stack">
      <Card class="stack-sm">
        <h2 class="card-title">Check your answers</h2>
        <p class="small muted" data-testid="speaker-summary">
          {filled} answered · {skipped} skipped{left > 0 && ` · ${left} not done yet`}. Tap one to change it.
        </p>
        <div class="list">
          {list.map(({ i, at, a }) => {
            const icon = a?.audio_path ? '🎙' : answerFilled(a) ? '✍' : a?.skipped ? '–' : '○';
            return (
              <button key={i.key} class="check-item" onClick={() => setStep({ kind: 'item', at })} data-testid="speaker-check-row">
                <span class="check-icon" aria-hidden="true">
                  {icon}
                </span>
                <span class="grow">
                  <span>{i.prompt}</span>
                  <span class="small muted">
                    {' · '}
                    {a?.text || a?.romanization || (a?.audio_path ? 'Recorded' : a?.skipped ? SKIP_LABEL[a.skipped] : 'Not done yet')}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </Card>
      <Card class="stack-sm">
        <p>When you’re happy, send your answers to {asker}. You won’t be able to change them after.</p>
        {left > 0 && filled + skipped > 0 && <p class="small muted">You can send it now and leave the rest empty.</p>}
        {filled + skipped === 0 && <p class="small muted">Answer at least one word first.</p>}
        <ErrorNote error={error} />
        <button class="btn btn-primary btn-big btn-block" disabled={busy || filled + skipped === 0} onClick={submit} data-testid="speaker-submit">
          {busy ? 'Sending…' : 'Submit'}
        </button>
        <button class="btn btn-ghost btn-block" onClick={() => setStep({ kind: 'item', at: Math.max(0, list.findIndex((x) => !answerDone(x.a))) })}>
          Keep going
        </button>
      </Card>
    </div>
  );
}
