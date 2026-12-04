/** A space (private circle or open project): loads its data and shows the right section. */
import { api } from '../../api';
import type { Review } from '../../api/types';
import { ROLE_LABEL, can } from '../../domain/permissions';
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

async function loadSpace(id: string): Promise<SpaceData | 'missing'> {
  const space = await api.getSpace(id);
  if (!space) return 'missing';
  const member = !!space.my_role;
  const [entries, goals, settings, reviews, members] = await Promise.all([
    api.entries(id),
    member ? api.goals(id) : Promise.resolve([]),
    member ? api.studySettings(id) : Promise.resolve([]),
    member ? api.reviews(id) : Promise.resolve([]),
    member ? api.members(id) : Promise.resolve([]),
  ]);
  return { space, entries, goals, settings, reviews, members };
}

export interface SectionProps {
  data: SpaceData;
  reload: () => void;
  setData: (d: SpaceData) => void;
  /** Keep the space's data up to date after saving progress, so other sections don't use stale reviews. */
  keepReview: (r: Review) => void;
}

export function SpaceScreen({ id, section, rest, query }: { id: string; section: string; rest: string; query: URLSearchParams }) {
  const { data, error, reload, setData } = useLoad(() => loadSpace(id), [id, user.value?.id]);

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
  const props: SectionProps = { data, reload, setData: (d) => setData(d), keepReview };
  const base = `/s/${space.id}`;

  const tabs: [string, string][] = [];
  if (member) tabs.push(['', 'Home']);
  // Teachers in a private circle teach; their students practise.
  if (member && can(role, 'learn') && !(space.visibility === 'private' && role === 'teacher')) tabs.push(['today', 'Practice']);
  if (can(role, 'addEntry')) tabs.push(['teach', space.visibility === 'open' ? 'Add' : 'Teach']);
  if (space.visibility === 'open' && can(role, 'review')) {
    const pending = data.entries.filter((e) => e.status === 'pending').length;
    tabs.push(['review', pending ? `Review (${pending})` : 'Review']);
  }
  tabs.push(['library', 'Library']);
  if (member) tabs.push(['goal', 'Goal']);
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
      body = <EntryEditor key={`${rest}:${query.get('prompt') ?? ''}`} {...props} entryId={rest === 'new' ? null : rest} promptId={query.get('prompt')} voice={query.get('voice') === '1'} />;
      break;
    case 'import':
      body = <ImportScreen {...props} />;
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
      body = <MembersScreen {...props} />;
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

  const joinOpen = async () => {
    if (!user.value) return go('/signin');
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
      <Header
        title={space.name}
        sub={[space.variant, space.visibility === 'private' ? 'Private circle' : 'Open project', role && `you: ${ROLE_LABEL[role].toLowerCase()}`].filter(Boolean).join(' · ')}
        backTo="/"
        right={
          member ? (
            <a class="icon-btn" href={`#${base}/settings`} aria-label="Space settings">
              ⋯
            </a>
          ) : undefined
        }
      />
      <nav class="tabs" aria-label="Sections">
        {tabs.map(([key, label]) => (
          <a key={key} href={`#${base}${key ? `/${key}` : ''}`} class={sec === key || (key === 'teach' && (sec === 'entry' || sec === 'import')) || (key === 'today' && sec === 'lesson') ? 'on' : ''} data-testid={`tab-${key || 'home'}`}>
            {label}
          </a>
        ))}
      </nav>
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
