/**
 * Teachers and maintainers: ask native speakers to record or write words through a one-time link, then
 * add what they sent. Routes: ask (your links), ask/new (choose words), ask/<link id> (share, review).
 */
import { useMemo, useState } from 'preact/hooks';
import { api } from '../../api';
import { SPEAKER_AUDIO, type Entry, type LinkItem, type LinkWants, type SpeakerAnswer, type SpeakerLink } from '../../api/types';
import { SITE_URL } from '../../config/backend';
import { PROMPT_BY_ID } from '../../content/prompts';
import { formatDate, relativeDay, today } from '../../domain/dates';
import { can } from '../../domain/permissions';
import {
  ADD_LABEL,
  addActionFor,
  answerFilled,
  defaultMessage,
  guessKind,
  itemFromEntry,
  itemFromPrompt,
  itemsFromText,
  linkProgress,
  MAX_LINK_ITEMS,
  notesFor,
  writingNote,
  type AddAction,
} from '../../domain/speakerLinks';
import { shareText } from '../../platform';
import { errorText, go, showToast, user } from '../../state';
import { Badge, Card, Empty, ErrorNote, Field, useAction } from '../components/common';
import { PlayButton } from '../components/Audio';
import { QRCode } from '../components/QRCode';
import { activeGoal, teachQueue, type SpaceData } from './model';
import type { SectionProps } from './SpaceScreen';
import { setHidden } from './wordBankActions';

export const speakerLinkUrl = (token: string) => `${SITE_URL.replace(/\/?$/, '/')}#/r/${token}`;
const answersOf = (data: SpaceData, link: SpeakerLink) => data.answers.filter((a) => a.link_id === link.id);
const titleOf = (link: SpeakerLink) => link.speaker_name || link.label || `Link from ${formatDate(link.created_at.slice(0, 10))}`;

const STATE_TONE = { waiting: 'neutral', opened: 'neutral', started: 'accent', submitted: 'good', closed: 'neutral' } as const;

/** Links with answers waiting to be added, newest first: the "you've got recordings" notice. */
export function linksToReview(data: SpaceData): { link: SpeakerLink; count: number }[] {
  return data.links
    .map((link) => ({ link, count: linkProgress(link, answersOf(data, link)).toReview }))
    .filter((x) => x.count > 0)
    .sort((a, b) => (b.link.submitted_at ?? '').localeCompare(a.link.submitted_at ?? ''));
}

/** On Teach and the space's home page: ask a speaker, or review what one sent. */
export function AskCard({ data }: { data: SpaceData }) {
  if (!can(data.space.my_role, 'review')) return null;
  const base = `#/s/${data.space.id}/ask`;
  const waiting = linksToReview(data);
  const total = waiting.reduce((n, w) => n + w.count, 0);
  if (waiting.length)
    return (
      <Card class="callout stack-sm" data-testid="ask-news">
        <h3 class="card-title">
          🎉 {waiting.length === 1 ? `${titleOf(waiting[0]!.link)} sent their answers` : `${waiting.length} speakers sent answers`}
        </h3>
        <p class="small">
          {total} {total === 1 ? 'recording or word is' : 'recordings and words are'} ready to add to {data.space.name}.
        </p>
        <div class="row">
          <a class="btn btn-primary btn-small" href={waiting.length === 1 ? `${base}/${waiting[0]!.link.id}` : base} data-testid="ask-review">
            Review
          </a>
        </div>
      </Card>
    );
  return (
    <Card class="stack-sm" data-testid="ask-card">
      <h3 class="card-title">📣 Ask a native speaker</h3>
      <p class="small muted">
        Send a link to someone who speaks {data.space.name}, like a grandparent, a friend or a neighbour. They record or write the words you choose in their browser: no app or account needed. Every voice
        shows learners another way it’s really spoken.
      </p>
      <div class="row">
        <a class="btn btn-small btn-primary" href={`${base}/new`} data-testid="ask-open">
          Ask a speaker
        </a>
        {data.links.length > 0 && (
          <a class="btn btn-small btn-ghost" href={base} data-testid="ask-links">
            Your links ({data.links.length})
          </a>
        )}
      </div>
    </Card>
  );
}

export function AskScreen(props: SectionProps & { rest: string; query: URLSearchParams }) {
  const { data, rest, query } = props;
  if (!can(data.space.my_role, 'review')) return <p class="muted">Only teachers and maintainers can ask speakers.</p>;
  if (rest === 'new') return <LinkBuilder {...props} from={query.get('from')} source={query.get('source')} />;
  if (rest) return <LinkDetail key={rest} {...props} linkId={rest} fresh={query.get('new') === '1'} />;
  return <LinkList data={data} />;
}

// ---------------------------------------------------------------- your links
function LinkList({ data }: { data: SpaceData }) {
  const base = `#/s/${data.space.id}/ask`;
  const rows = data.links
    .map((link) => ({ link, p: linkProgress(link, answersOf(data, link)) }))
    .sort((a, b) => Number(b.p.toReview > 0) - Number(a.p.toReview > 0) || Number(b.link.status === 'open') - Number(a.link.status === 'open'));
  return (
    <div class="stack">
      <Card class="callout stack-sm">
        <h2 class="card-title">📣 Ask native speakers</h2>
        <p class="small">
          Choose some words, then send the link to someone who speaks {data.space.name}. They see one word at a time, record it (and write it, if you like) and press Submit. The link keeps working until
          they do, so they can stop and come back.
        </p>
        <p class="small muted">Send the same words to several people to collect different voices and ways of saying them.</p>
        <a class="btn btn-primary" href={`${base}/new`} data-testid="ask-new">
          ＋ New link
        </a>
      </Card>
      {rows.length > 0 && (
        <section>
          <h2 class="section-title">Your links</h2>
          <Card class="list">
            {rows.map(({ link, p }) => (
              <a key={link.id} class="link-row" href={`${base}/${link.id}`} data-testid="link-row">
                <div class="grow">
                  <div>{titleOf(link)}</div>
                  <div class="small muted">
                    {link.items.length} {link.items.length === 1 ? 'word' : 'words'} · made {relativeDay(link.created_at.slice(0, 10))}
                  </div>
                </div>
                <Badge tone={p.toReview ? 'accent' : STATE_TONE[p.state]}>{p.label}</Badge>
              </a>
            ))}
          </Card>
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- choosing the words
type Source = 'voice' | 'bank' | 'more' | 'type';

function LinkBuilder({ data, setData, from, source }: SectionProps & { from: string | null; source: string | null }) {
  const uid = user.value?.id ?? null;
  const copyOf = from ? data.links.find((l) => l.id === from) : undefined;
  const lang = data.space.name;

  // Where words can come from.
  const needVoice = useMemo(() => data.entries.filter((e) => !e.audio_path && e.status !== 'rejected'), [data.entries]);
  const recorded = useMemo(() => data.entries.filter((e) => e.audio_path && e.status === 'published'), [data.entries]);
  const bank = useMemo(() => {
    const goal = activeGoal(data.goals, uid);
    return teachQueue(data, goal, today(), uid)
      .queue.slice(0, 60)
      .map((t) => PROMPT_BY_ID.get(t.promptId)!)
      .filter(Boolean);
  }, [data]);
  const sources: [Source, string, number][] = [
    ['voice', 'Needs a voice', needVoice.length],
    ['bank', 'Next in the word bank', bank.length],
    ['more', 'Another voice', recorded.length],
    ['type', 'Type your own', 0],
  ];
  const firstSource = (source as Source) || (needVoice.length ? 'voice' : bank.length ? 'bank' : 'type');
  const [tab, setTab] = useState<Source>(firstSource);
  const written = (e: Entry) => (e.text ? `Written: ${e.text}${e.romanization ? ` (${e.romanization})` : ''}` : undefined);
  const [chosen, setChosen] = useState<LinkItem[]>(() => {
    if (copyOf) return copyOf.items;
    if (firstSource === 'voice') return needVoice.slice(0, 20).map((e) => itemFromEntry(e, written(e)));
    if (firstSource === 'bank') return bank.slice(0, 10).map(itemFromPrompt);
    return [];
  });
  const [typed, setTyped] = useState('');
  const [step, setStep] = useState<'pick' | 'details'>(copyOf ? 'details' : 'pick');
  const [label, setLabel] = useState('');
  const [wants, setWants] = useState<LinkWants>(copyOf?.wants ?? 'both');
  const teacher = user.value?.displayName ?? '';
  const auto = (l: string, w: LinkWants) => defaultMessage({ teacher, language: lang, variant: data.space.variant, label: l, wants: w });
  const [message, setMessage] = useState(() => auto('', copyOf?.wants ?? 'both'));
  const [edited, setEdited] = useState(false);
  const { busy, error, setError, run } = useAction();

  const isChosen = (key: string) => chosen.some((c) => c.key === key);
  const toggle = (item: LinkItem) => {
    setError(null);
    if (isChosen(item.key)) setChosen(chosen.filter((c) => c.key !== item.key));
    else if (chosen.length >= MAX_LINK_ITEMS) setError(`A link can have up to ${MAX_LINK_ITEMS} words. Make another link for the rest.`);
    else setChosen([...chosen, item]);
  };
  const tabItems: LinkItem[] =
    tab === 'voice'
      ? needVoice.map((e) => itemFromEntry(e, written(e)))
      : tab === 'bank'
        ? bank.map(itemFromPrompt)
        : tab === 'more'
          ? recorded.map((e) => itemFromEntry(e, written(e)))
          : chosen.filter((c) => c.key.startsWith('x:'));
  const allOn = tabItems.length > 0 && tabItems.every((i) => isChosen(i.key));
  const setAll = (on: boolean) => {
    const keys = new Set(tabItems.map((i) => i.key));
    if (!on) return setChosen(chosen.filter((c) => !keys.has(c.key)));
    setChosen([...chosen, ...tabItems.filter((i) => !isChosen(i.key))].slice(0, MAX_LINK_ITEMS));
  };
  const addTyped = () => {
    const items = itemsFromText(typed, chosen);
    if (!items.length) return setError('Type a word or phrase first, one per line.');
    setChosen([...chosen, ...items].slice(0, MAX_LINK_ITEMS));
    setTyped('');
    setError(null);
  };

  const create = () =>
    void run(async () => {
      if (!chosen.length) throw new Error('Choose at least one word.');
      const link = await api.createSpeakerLink({ language_id: data.space.id, label: label.trim(), message: message.trim(), wants, items: chosen });
      setData({ ...data, links: [link, ...data.links] });
      go(`/s/${data.space.id}/ask/${link.id}?new=1`, true);
    });

  if (step === 'details')
    return (
      <div class="stack">
        <Card class="stack">
          <p class="small muted">Step 2 of 2</p>
          <h2 class="card-title">Who is it for?</h2>
          <Field label="Their name (optional)" hint="To greet them, and so you can tell your links apart.">
            <input
              value={label}
              maxLength={80}
              placeholder="e.g. Aaji, Mr Naik"
              onInput={(e) => {
                const v = e.currentTarget.value;
                setLabel(v);
                if (!edited) setMessage(auto(v, wants));
              }}
              data-testid="ask-label"
            />
          </Field>
          <div class="field">
            <span class="field-label">What should they do?</span>
            {(
              [
                ['both', 'Record and write', 'Best: learners hear it and see how it’s written.'],
                ['audio', 'Just record', 'Easiest for someone who doesn’t write the language.'],
                ['text', 'Just write', 'For spellings and translations, no microphone needed.'],
              ] as [LinkWants, string, string][]
            ).map(([v, title, hint]) => (
              <label key={v} class="radio-row">
                <input
                  type="radio"
                  name="wants"
                  checked={wants === v}
                  onChange={() => {
                    setWants(v);
                    if (!edited) setMessage(auto(label, v));
                  }}
                  data-testid={`ask-wants-${v}`}
                />
                <span>
                  <strong>{title}</strong>
                  <span class="small muted"> · {hint}</span>
                </span>
              </label>
            ))}
          </div>
          <Field label="Your message" hint="They see this first. Write it the way you’d talk to them.">
            <textarea
              rows={5}
              maxLength={1000}
              value={message}
              onInput={(e) => {
                setMessage(e.currentTarget.value);
                setEdited(true);
              }}
              data-testid="ask-message"
            />
          </Field>
          <details class="item-list">
            <summary>
              {chosen.length} {chosen.length === 1 ? 'word' : 'words'} chosen
            </summary>
            <ul class="plain">
              {chosen.map((c) => (
                <li key={c.key} class="row-between">
                  <span>{c.prompt}</span>
                  <button class="hide-btn" onClick={() => setChosen(chosen.filter((x) => x.key !== c.key))} aria-label={`Remove “${c.prompt}”`}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </details>
          <ErrorNote error={error} />
          <div class="row-between">
            <button class="btn" onClick={() => setStep('pick')}>
              ‹ Words
            </button>
            <button class="btn btn-primary" disabled={busy || !chosen.length} onClick={create} data-testid="ask-create">
              {busy ? 'Making the link…' : 'Make the link'}
            </button>
          </div>
        </Card>
      </div>
    );

  return (
    <div class="stack">
      <Card class="stack-sm">
        <p class="small muted">Step 1 of 2</p>
        <h2 class="card-title">Which words should they say?</h2>
        <div class="chips" role="tablist">
          {sources.map(([s, title, n]) => (
            <button key={s} role="tab" aria-selected={tab === s} class={tab === s ? 'chip on' : 'chip'} onClick={() => setTab(s)} data-testid={`ask-source-${s}`}>
              {title}
              {s !== 'type' && <span class="muted"> {n}</span>}
            </button>
          ))}
        </div>
        {tab === 'voice' && <p class="small muted">Words in {lang} with no recording yet, such as words imported from a book.</p>}
        {tab === 'bank' && <p class="small muted">Built-in prompts you haven’t answered yet, most needed first.</p>}
        {tab === 'more' && <p class="small muted">Words that already have a recording: hear how someone else says them.</p>}
        {tab === 'type' && (
          <div class="stack-sm">
            <Field label="Words or phrases, one per line" hint={`Write them in ${data.space.explain_in}; the speaker says each one in ${lang}.`}>
              <textarea rows={4} value={typed} placeholder={'Good morning\nHow is your health?\nThe monsoon has come'} onInput={(e) => setTyped(e.currentTarget.value)} data-testid="ask-typed" />
            </Field>
            <button class="btn btn-small" onClick={addTyped} data-testid="ask-typed-add">
              Add to the list
            </button>
          </div>
        )}
        {tabItems.length > 0 && tab !== 'type' && (
          <button class="btn btn-small btn-ghost" onClick={() => setAll(!allOn)} data-testid="ask-all">
            {allOn ? 'Clear these' : `Choose all ${Math.min(tabItems.length, MAX_LINK_ITEMS)}`}
          </button>
        )}
        {tab !== 'type' && tabItems.length === 0 && (
          <p class="muted" data-testid="ask-source-empty">
            {tab === 'voice' ? 'Every word has a recording ✓' : tab === 'bank' ? 'No prompts left in the word bank.' : 'No recorded words yet.'}
          </p>
        )}
        <div class="list ask-pick">
          {tabItems.map((i) => (
            <label key={i.key} class="pick-row" data-testid="ask-item">
              <input type="checkbox" checked={isChosen(i.key)} onChange={() => toggle(i)} />
              <span class="grow">
                <span>{i.prompt}</span>
                {i.hint && <span class="small muted"> · {i.hint}</span>}
              </span>
            </label>
          ))}
        </div>
        <ErrorNote error={error} />
      </Card>
      <div class="ask-footer">
        <span data-testid="ask-count">
          {chosen.length} {chosen.length === 1 ? 'word' : 'words'} chosen
        </span>
        <button class="btn btn-primary" disabled={!chosen.length} onClick={() => setStep('details')} data-testid="ask-next">
          Next ›
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- one link: share it, then review
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = document.createElement('textarea');
    t.value = text;
    document.body.appendChild(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
}

function SharePanel({ link, data, fresh }: { link: SpeakerLink; data: SpaceData; fresh: boolean }) {
  const url = speakerLinkUrl(link.token);
  const who = link.label.trim();
  const text = `${who ? `Hello ${who}! ` : ''}Could you help me learn ${data.space.name}? This link shows you some words to say: no app or account needed.`;
  return (
    <Card class="stack-sm" data-testid="link-share">
      {fresh && <p class="good-text">✓ Your link is ready. Send it to {who || 'them'} however you usually talk: a message, email or WhatsApp.</p>}
      <div class="link-box">
        <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="The link" data-testid="link-url" />
      </div>
      <div class="row">
        <button
          class="btn btn-primary"
          onClick={async () => {
            const shared = await shareText({ title: `Help me learn ${data.space.name}`, text, url });
            if (!shared) showToast('Link copied ✓');
          }}
          data-testid="link-send"
        >
          Send…
        </button>
        <button
          class="btn"
          onClick={async () => {
            await copyText(url);
            showToast('Link copied ✓');
          }}
          data-testid="link-copy"
        >
          Copy link
        </button>
        <a class="btn btn-ghost" href={`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`} target="_blank" rel="noopener">
          WhatsApp
        </a>
        <a class="btn btn-ghost" href={`mailto:?subject=${encodeURIComponent(`Help me learn ${data.space.name}`)}&body=${encodeURIComponent(`${text}\n\n${url}`)}`}>
          Email
        </a>
      </div>
      <details>
        <summary class="small">Show a QR code to scan in person</summary>
        <QRCode text={url} size={200} />
      </details>
      <p class="small muted">Anyone with this link can answer, so send it only to the person you’re asking. It stops working once they press Submit.</p>
    </Card>
  );
}

function AnswerCard({
  answer,
  item,
  action,
  link,
  canAdd,
  busy,
  onAdd,
  onMark,
  onHide,
}: {
  answer: SpeakerAnswer;
  item: LinkItem | undefined;
  action: AddAction;
  link: SpeakerLink;
  canAdd: boolean;
  busy: boolean;
  onAdd: () => void;
  onMark: (r: 'new' | 'dismissed') => void;
  onHide: (() => void) | null;
}) {
  const label = action.kind === 'main' && action.entry.status === 'draft' ? 'Use as the recording & publish' : ADD_LABEL[action.kind];
  return (
    <div class={`answer-card ${answer.review !== 'new' ? 'is-done' : ''}`} data-testid="answer-card">
      <div class="answer-head">
        {answer.audio_path ? <PlayButton path={SPEAKER_AUDIO + answer.audio_path} label={`Play ${link.speaker_name || 'their'} recording`} /> : <span class="play-placeholder" aria-hidden="true" />}
        <div class="grow">
          <div class="small muted">{item?.prompt ?? answer.item_key}</div>
          {answer.text && <div class="entry-text">{answer.text}</div>}
          {answer.romanization && <div class="entry-roman">{answer.romanization}</div>}
          {!answerFilled(answer) && answer.skipped && (
            <div class="muted">{answer.skipped === 'nosay' ? '“We don’t say this”' : '“I don’t know this one”'}</div>
          )}
          {answer.note && <div class="small">“{answer.note}”</div>}
        </div>
      </div>
      <div class="row answer-actions">
        {answer.review === 'added' && <Badge tone="good">Added ✓</Badge>}
        {answer.review === 'dismissed' && (
          <>
            <Badge>Dismissed</Badge>
            <button class="btn btn-small btn-ghost" disabled={busy} onClick={() => onMark('new')}>
              Undo
            </button>
          </>
        )}
        {answer.review === 'new' && canAdd && action.kind !== 'none' && (
          <>
            <button class="btn btn-small btn-primary" disabled={busy} onClick={onAdd} data-testid="answer-add">
              {label}
            </button>
            <button class="btn btn-small btn-ghost" disabled={busy} onClick={() => onMark('dismissed')} data-testid="answer-dismiss">
              Dismiss
            </button>
          </>
        )}
        {answer.review === 'new' && onHide && (
          <button class="btn btn-small btn-ghost" disabled={busy} onClick={onHide} data-testid="answer-hide">
            Hide from the word bank
          </button>
        )}
      </div>
    </div>
  );
}

/** Do what "Add" means for one answer; returns the space's data with the result. */
async function addAnswer(data: SpaceData, link: SpeakerLink, answer: SpeakerAnswer): Promise<SpaceData> {
  const item = link.items.find((i) => i.key === answer.item_key);
  const action = addActionFor(answer, item, data.entries);
  const name = link.speaker_name;
  const place = link.speaker_place;
  const mime = answer.audio_mime ?? 'audio/webm';
  let entries = data.entries;
  let voices = data.voices;
  const fieldsOf = (e: Entry) => ({
    id: e.id,
    language_id: e.language_id,
    prompt_id: e.prompt_id,
    meaning: e.meaning,
    text: e.text,
    romanization: e.romanization,
    notes: e.notes,
    category: e.category,
    kind: e.kind,
    status: e.status,
  });
  const replace = (e: Entry) => (entries = entries.some((x) => x.id === e.id) ? entries.map((x) => (x.id === e.id ? e : x)) : [...entries, e]);

  if (action.kind === 'new' && item) {
    const prompt = action.promptId ? PROMPT_BY_ID.get(action.promptId) : undefined;
    let e = await api.saveEntry({
      language_id: data.space.id,
      prompt_id: action.promptId,
      meaning: item.prompt,
      text: answer.text,
      romanization: answer.romanization,
      notes: notesFor(answer, name, place),
      category: item.category ?? prompt?.category ?? 'other',
      kind: item.kind ?? prompt?.kind ?? guessKind(item.prompt),
      status: 'published',
    });
    if (answer.audio_path) e = await api.useSpeakerAudio(e, answer.audio_path, mime);
    replace(e);
  } else if (action.kind === 'main') {
    const old = action.entry;
    let e = await api.saveEntry({
      ...fieldsOf(old),
      text: old.text || answer.text,
      romanization: old.romanization || answer.romanization,
      notes: notesFor(answer, name, place, old.notes),
      status: old.status === 'draft' ? 'published' : old.status,
    });
    e = await api.useSpeakerAudio(e, answer.audio_path!, mime);
    replace(e);
  } else if (action.kind === 'voice') {
    const v = await api.addVoice({ entry: action.entry, speaker_name: name, speaker_place: place, text: answer.text, romanization: answer.romanization, link_id: link.id }, answer.audio_path!, mime);
    voices = [...voices, v];
  } else if (action.kind === 'writing') {
    const old = action.entry;
    const has = old.text || old.romanization;
    replace(
      await api.saveEntry({
        ...fieldsOf(old),
        ...(has ? { notes: writingNote(answer, name, place, old.notes) } : { text: answer.text, romanization: answer.romanization, notes: notesFor(answer, name, place, old.notes) }),
      }),
    );
  } else return data;
  await api.markSpeakerAnswer(link.id, answer.item_key, 'added');
  const answers = data.answers.map((a) => (a.link_id === link.id && a.item_key === answer.item_key ? { ...a, review: 'added' as const } : a));
  return { ...data, entries, voices, answers };
}

function LinkDetail({ data, setData, linkId, fresh }: SectionProps & { linkId: string; fresh: boolean }) {
  const link = data.links.find((l) => l.id === linkId);
  const { busy, error, run } = useAction();
  const base = `/s/${data.space.id}/ask`;
  if (!link)
    return (
      <Empty icon="🔗" title="That link was deleted">
        <a class="btn" href={`#${base}`}>
          Your links
        </a>
      </Empty>
    );
  const answers = answersOf(data, link);
  const p = linkProgress(link, answers);
  const order = new Map(link.items.map((i, n) => [i.key, n]));
  const shown = answers.filter((a) => answerFilled(a) || a.skipped).sort((a, b) => (order.get(a.item_key) ?? 0) - (order.get(b.item_key) ?? 0));
  const canAdd = link.status !== 'open';
  const ready = canAdd ? shown.filter((a) => a.review === 'new' && addActionFor(a, link.items.find((i) => i.key === a.item_key), data.entries).kind !== 'none') : [];
  const unanswered = link.items.length - shown.length;
  const setLink = (l: SpeakerLink) => setData({ ...data, links: data.links.map((x) => (x.id === l.id ? l : x)) });

  const addOne = (a: SpeakerAnswer) =>
    void run(async () => {
      setData(await addAnswer(data, link, a));
      showToast('Added ✓');
    });
  const addAll = () =>
    void run(async () => {
      let d = data;
      let added = 0;
      const failed: string[] = [];
      for (const a of ready) {
        try {
          d = await addAnswer(d, link, a);
          added++;
        } catch (e) {
          failed.push(`${link.items.find((i) => i.key === a.item_key)?.prompt ?? a.item_key}: ${errorText(e)}`);
        }
      }
      setData(d);
      showToast(`Added ${added} ✓`);
      if (failed.length) throw new Error(`Some couldn’t be added. ${failed.join(' · ')}`);
    });
  const mark = (a: SpeakerAnswer, review: 'new' | 'dismissed') =>
    void run(async () => {
      await api.markSpeakerAnswer(link.id, a.item_key, review);
      setData({ ...data, answers: data.answers.map((x) => (x.link_id === link.id && x.item_key === a.item_key ? { ...x, review } : x)) });
    });
  const hide = (a: SpeakerAnswer) =>
    void run(async () => {
      const d = await setHidden(data, [a.item_key.slice(2)], true);
      if (!d) return;
      await api.markSpeakerAnswer(link.id, a.item_key, 'dismissed');
      setData({ ...d, answers: d.answers.map((x) => (x.link_id === link.id && x.item_key === a.item_key ? { ...x, review: 'dismissed' } : x)) });
    });
  const setStatus = (status: 'open' | 'closed', ask: string) =>
    void run(async () => {
      if (!confirm(ask)) return;
      setLink(await api.setSpeakerLinkStatus(link.id, status));
      showToast(status === 'open' ? 'Link reopened: they can change their answers' : 'Link closed');
    });
  const remove = () =>
    void run(async () => {
      if (!confirm('Delete this link, their answers and recordings? Anything you already added to your words stays.')) return;
      await api.deleteSpeakerLink(link.id);
      setData({ ...data, links: data.links.filter((l) => l.id !== link.id), answers: data.answers.filter((a) => a.link_id !== link.id) });
      go(base, true);
      showToast('Link deleted');
    });

  return (
    <div class="stack">
      <Card class="stack-sm">
        <div class="row-between">
          <h2 class="card-title" data-testid="link-title">
            {titleOf(link)}
          </h2>
          <Badge tone={p.toReview ? 'accent' : STATE_TONE[p.state]}>{p.label}</Badge>
        </div>
        <p class="small muted">
          {link.items.length} {link.items.length === 1 ? 'word' : 'words'} · {{ both: 'record and write', audio: 'record', text: 'write' }[link.wants]} · made {formatDate(link.created_at.slice(0, 10))}
          {link.submitted_at && ` · sent ${relativeDay(link.submitted_at.slice(0, 10))}`}
        </p>
        {link.speaker_name && (
          <p data-testid="link-speaker">
            🗣 <strong>{link.speaker_name}</strong>
            {link.speaker_place && <span class="muted"> · {link.speaker_place}</span>}
          </p>
        )}
        {link.status === 'open' && (
          <p class="small muted" data-testid="link-progress">
            {p.state === 'waiting' ? 'Send it with one of the buttons below. ' : ''}You’ll see their answers here when they press Submit.
          </p>
        )}
      </Card>

      {link.status === 'open' && <SharePanel link={link} data={data} fresh={fresh} />}

      {shown.length > 0 && (
        <section class="stack-sm">
          <div class="row-between">
            <h2 class="section-title">{canAdd ? 'What they sent' : 'Answers so far'}</h2>
            {ready.length > 1 && (
              <button class="btn btn-small btn-primary" disabled={busy} onClick={addAll} data-testid="answer-add-all">
                Add all {ready.length}
              </button>
            )}
          </div>
          {!canAdd && <p class="small muted">They haven’t submitted yet, so these may still change.</p>}
          <ErrorNote error={error} />
          <Card class="list">
            {shown.map((a) => (
              <AnswerCard
                key={a.item_key}
                answer={a}
                item={link.items.find((i) => i.key === a.item_key)}
                action={addActionFor(a, link.items.find((i) => i.key === a.item_key), data.entries)}
                link={link}
                canAdd={canAdd}
                busy={busy}
                onAdd={() => addOne(a)}
                onMark={(r) => mark(a, r)}
                onHide={canAdd && a.skipped === 'nosay' && !answerFilled(a) && a.item_key.startsWith('p:') ? () => hide(a) : null}
              />
            ))}
          </Card>
          {canAdd && unanswered > 0 && (
            <p class="small muted">
              {unanswered} {unanswered === 1 ? 'word was' : 'words were'} left empty.
            </p>
          )}
        </section>
      )}
      {shown.length === 0 && link.status !== 'open' && <p class="muted">No answers were sent.</p>}
      {shown.length === 0 && <ErrorNote error={error} />}

      <Card class="stack-sm">
        <a class="btn btn-block" href={`#${base}/new?from=${link.id}`} data-testid="link-again">
          Send the same words to someone else
        </a>
        {link.status === 'open' ? (
          <button class="btn btn-ghost btn-block" disabled={busy} onClick={() => setStatus('closed', 'Close this link? They won’t be able to send answers.')} data-testid="link-close">
            Close the link
          </button>
        ) : (
          <button
            class="btn btn-ghost btn-block"
            disabled={busy}
            onClick={() => setStatus('open', 'Reopen this link? The same person can change their answers and press Submit again.')}
            data-testid="link-reopen"
          >
            Reopen so they can change answers
          </button>
        )}
        <button class="btn btn-ghost danger-text btn-block" disabled={busy} onClick={remove} data-testid="link-delete">
          Delete this link
        </button>
      </Card>
    </div>
  );
}
