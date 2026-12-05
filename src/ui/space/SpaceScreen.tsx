/** A space (private circle or open project): loads its data and shows the right section. */
import { useEffect, useRef } from 'preact/hooks';
import { api } from '../../api';
import type { Review } from '../../api/types';
import { can } from '../../domain/permissions';
import { go, showToast, user, errorText } from '../../state';
import { Empty, ErrorNote, Header, Page, Spinner, useLoad } from '../components/common';
import type { SpaceData } from './model';
import { SpaceHome } from './SpaceHome';
import { TodayScreen } from './TodayScreen';
import { LibraryScreen } from './LibraryScreen';
import { TeachScreen } from './TeachScreen';
import { EntryEditor } from './EntryEditor';
import { ReviewScreen } from './ReviewScreen';
import { GoalScreen, GoalEditor } from './GoalScreen';
import { QuizScreen } from './QuizScreen';
import { MembersScreen } from './MembersScreen';
import { ContributeScreen } from './ContributeScreen';
import { SpaceSettingsScreen } from './SpaceSettingsScreen';
import { LessonScreen } from './LessonScreen';
import { ImportScreen } from './ImportScreen';
import { AskScreen, linksToReview } from './AskScreen';

async function loadSpace(id: string): Promise<SpaceData | 'missing'> {
  const space = await api.getSpace(id);
  if (!space) return 'missing';
  const member = !!space.my_role;
  const manager = can(space.my_role, 'review');
  const [entries, goals, settings, reviews, members, voices, links] = await Promise.all([
    api.entries(id),
    member ? api.goals(id) : Promise.resolve([]),
    member ? api.studySettings(id) : Promise.resolve([]),
    member ? api.reviews(id) : Promise.resolve([]),
    member ? api.members(id) : Promise.resolve([]),
    api.voices(id),
    manager ? api.speakerLinks(id) : Promise.resolve([]),
  ]);
  const answers = links.length ? await api.speakerAnswers(links.map((l) => l.id)) : [];
  return { space, entries, goals, settings, reviews, members, voices, links, answers };
}

export interface SectionProps {
  data: SpaceData;
  reload: () => void;
  setData: (d: SpaceData) => void;
  /** Change the data based on its latest value (for updates that land after other changes, like Undo). */
  updateData: (fn: (d: SpaceData) => SpaceData) => void;
  /** Keep the space's data up to date after saving progress, so other sections don't use stale reviews. */
  keepReview: (r: Review) => void;
}

export function SpaceScreen({ id, section, rest, query }: { id: string; section: string; rest: string; query: URLSearchParams }) {
  const { data, error, reload, setData } = useLoad(() => loadSpace(id), [id, user.value?.id]);
  // Came back from "Sign in to join": join the open project now.
  const loadedId = data && data !== 'missing' ? data.space.id : null;
  useEffect(() => {
    if (query.get('join') !== '1' || !user.value || !data || data === 'missing' || data.space.my_role || data.space.visibility !== 'open') return;
    api
      .joinOpen(data.space.id)
      .then(() => {
        showToast('Joined ✓ You can now practise and add words.');
        go(`/s/${data.space.id}`, true);
        reload();
      })
      .catch((e) => showToast(errorText(e)));
  }, [loadedId, user.value?.id]);

  if (error)
    return (
      <>
        <Header title="Language" backTo="/" />
        <Page>
          <ErrorNote error={error} />
          <button class="btn" onClick={reload}>
            Try again
          </button>
        </Page>
      </>
    );
  if (data === null) return <Spinner />;
  if (data === 'missing')
    return (
      <>
        <Header title="Not found" backTo="/" />
        <Page>
          <Empty icon="🔒" title="This space isn’t available">
            <p>It may be a private circle you haven’t joined, or it was deleted. If someone invited you, use their invite code.</p>
            <a class="btn" href="#/join">
              Join with a code
            </a>
          </Empty>
        </Page>
      </>
    );

  const { space } = data;
  const role = space.my_role;
  const member = !!role;
  const keepReview = (r: Review) =>
    setData((d) => (d && d !== 'missing' ? { ...d, reviews: [...d.reviews.filter((x) => !(x.user_id === r.user_id && x.entry_id === r.entry_id)), r] } : d));
  const updateData = (fn: (d: SpaceData) => SpaceData) => setData((d) => (d && d !== 'missing' ? fn(d) : d));
  const props: SectionProps = { data, reload, setData: (d) => setData(d), updateData, keepReview };
  const base = `/s/${space.id}`;

  const tabs: [string, string][] = [];
  if (member) tabs.push(['', 'Home']);
  // Teachers in a private circle teach; their students practise.
  if (member && can(role, 'learn') && !(space.visibility === 'private' && role === 'teacher')) tabs.push(['today', 'Practice']);
  if (can(role, 'addEntry')) {
    const sent = linksToReview(data).length;
    tabs.push(['teach', `${space.visibility === 'open' ? 'Add' : 'Teach'}${sent ? ` (${sent})` : ''}`]);
  }
  if (space.visibility === 'open' && can(role, 'review')) {
    const pending = data.entries.filter((e) => e.status === 'pending').length;
    tabs.push(['review', pending ? `Review (${pending})` : 'Review']);
  }
  tabs.push(['library', 'Library']);
  // Open projects: a personal goal lives on Home, which keeps the tabs fewer.
  if (member && space.visibility === 'private') tabs.push(['goal', 'Goal']);
  if (member) tabs.push(['members', 'People']);

  let body;
  const sec = !member && !['library', 'quiz'].includes(section) ? 'library' : section;
  switch (sec) {
    case '':
      body = <SpaceHome {...props} />;
      break;
    case 'today':
      body = <TodayScreen {...props} />;
      break;
    case 'library':
      body = <LibraryScreen {...props} />;
      break;
    case 'teach':
      body = <TeachScreen {...props} />;
      break;
    case 'entry':
      body = <EntryEditor key={`${rest}:${query.get('prompt') ?? ''}`} {...props} entryId={rest === 'new' ? null : rest} promptId={query.get('prompt')} voice={query.get('voice') === '1'} from={query.get('from')} />;
      break;
    case 'import':
      body = <ImportScreen {...props} />;
      break;
    case 'ask':
      body = <AskScreen {...props} rest={rest} query={query} />;
      break;
    case 'review':
      body = <ReviewScreen {...props} />;
      break;
    case 'goal':
      body = rest === 'edit' ? <GoalEditor key={query.get('id') ?? 'new'} {...props} goalId={query.get('id')} personal={query.get('personal') === '1'} /> : <GoalScreen {...props} />;
      break;
    case 'quiz':
      body = <QuizScreen {...props} />;
      break;
    case 'lesson':
      body = <LessonScreen {...props} />;
      break;
    case 'members':
      body = <MembersScreen {...props} invite={query.get('invite')} />;
      break;
    case 'contribute':
      body = <ContributeScreen {...props} />;
      break;
    case 'settings':
      body = <SpaceSettingsScreen {...props} />;
      break;
    default:
      body = <SpaceHome {...props} />;
  }

  // Where the in-app Back arrow goes: the screen this one was opened from.
  const learnTab = tabs.some(([k]) => k === 'today') ? 'today' : 'library';
  const backTo =
    sec === 'entry'
      ? `${base}/${query.get('from') === 'library' ? 'library' : 'teach'}`
      : sec === 'import'
        ? `${base}/teach`
        : sec === 'ask'
          ? `${base}/${rest ? 'ask' : 'teach'}`
          : sec === 'goal' && rest === 'edit'
            ? `${base}/goal`
            : sec === 'quiz' || sec === 'lesson'
              ? `${base}/${learnTab}`
              : sec === 'contribute'
                ? `${base}/settings`
                : sec === 'settings'
                  ? base
                  : '/';
  const activeTab = (key: string) =>
    sec === key ||
    (key === 'teach' && ((sec === 'entry' && query.get('from') !== 'library') || sec === 'import' || sec === 'ask')) ||
    (key === 'library' && sec === 'entry' && query.get('from') === 'library') ||
    (key === learnTab && (sec === 'lesson' || sec === 'quiz'));

  const joinOpen = async () => {
    if (!user.value) {
      // Come back here and join once signed in.
      sessionStorage.setItem('langapp.afterSignIn', `${base}?join=1`);
      return go('/');
    }
    try {
      await api.joinOpen(space.id);
      showToast('Joined ✓ You can now practise and add words.');
      reload();
    } catch (e) {
      showToast(errorText(e));
    }
  };

  return (
    <>
      <div class="sticky-head">
        <Header
          title={space.name}
          sub={[space.variant, space.visibility === 'private' ? 'Private circle' : 'Open project'].filter(Boolean).join(' · ')}
          backTo={backTo}
          right={
            member ? (
              <a class={`icon-btn ${sec === 'settings' ? 'on' : ''}`} href={`#${base}/settings`} aria-label="Settings" title="Settings" data-testid="space-settings">
                ⚙︎
              </a>
            ) : undefined
          }
        />
        {tabs.length > 1 && <SectionTabs tabs={tabs} base={base} active={activeTab} />}
      </div>
      {!member && space.visibility === 'open' && (
        <div class="banner">
          <span>Learn with this project and add your own words.</span>
          <button class="btn btn-small btn-primary" onClick={() => void joinOpen()} data-testid="join-open">
            {user.value ? 'Join project' : 'Sign in to join'}
          </button>
        </div>
      )}
      <Page>{body}</Page>
    </>
  );
}

/** The section tabs: the active one is scrolled into view, and a fade shows when there are more. */
function SectionTabs({ tabs, base, active }: { tabs: [string, string][]; base: string; active: (key: string) => boolean }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const mark = () => nav.classList.toggle('overflows', nav.scrollWidth > nav.clientWidth + 2);
    mark();
    nav.querySelector<HTMLElement>('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    window.addEventListener('resize', mark);
    return () => window.removeEventListener('resize', mark);
  });
  return (
    <nav class="tabs" aria-label="Sections" ref={ref}>
      {tabs.map(([key, label]) => (
        <a key={key} href={`#${base}${key ? `/${key}` : ''}`} class={active(key) ? 'on' : ''} aria-current={active(key) ? 'page' : undefined} data-testid={`tab-${key || 'home'}`}>
          {label}
        </a>
      ))}
    </nav>
  );
}
