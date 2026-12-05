/** Routes. Hash based (#/s/<id>/teach), so links work on GitHub Pages and inside the Android app. */
import { useEffect } from 'preact/hooks';
import { authReady, go, passwordRecovery, route, user } from './state';
import { Spinner, ToastHost } from './ui/components/common';
import { UpdateBanner } from './ui/components/Updates';
import { AuthScreen, NewPasswordScreen } from './ui/screens/AuthScreen';
import { CreateSpaceScreen } from './ui/screens/CreateSpaceScreen';
import { ExploreScreen } from './ui/screens/ExploreScreen';
import { HomeScreen } from './ui/screens/HomeScreen';
import { InstallScreen } from './ui/screens/InstallScreen';
import { JoinScreen, pendingInvite } from './ui/screens/JoinScreen';
import { SettingsScreen } from './ui/screens/SettingsScreen';
import { SpeakerScreen } from './ui/screens/SpeakerScreen';
import { SpaceScreen } from './ui/space/SpaceScreen';

function parse(r: string) {
  const [path = '/', qs = ''] = r.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { parts, query: new URLSearchParams(qs) };
}

function Screen() {
  const { parts, query } = parse(route.value);
  const signedIn = !!user.value;
  const [first, second, third, ...rest] = parts;

  // Pages anyone can open, signed in or not.
  if (first === 'explore') return <ExploreScreen />;
  if (first === 'get') return <InstallScreen />;
  if (first === 's' && second) return <SpaceScreen key={second} id={second} section={third ?? ''} rest={rest.join('/')} query={query} />;
  if (first === 'join') return <JoinScreen key={second ?? ''} code={second} />;
  // A native speaker answering a teacher's link: no account, no app chrome.
  if (first === 'r' && second) return <SpeakerScreen key={second} token={second} />;

  if (!signedIn) return <AuthScreen />;
  if (first === 'new') return <CreateSpaceScreen />;
  if (first === 'settings') return <SettingsScreen />;
  return <HomeScreen />;
}

export function App() {
  // Signed up from an invite link and confirmed by email: go back to the invite.
  useEffect(() => {
    const code = pendingInvite();
    const atStart = route.value === '/' || route.value === '/signin';
    if (user.value && code && atStart) go(`/join/${code}`, true);
    // Signed in from an open project's "Sign in to join": go back and join it.
    const after = sessionStorage.getItem('langapp.afterSignIn');
    if (user.value && after && atStart && !code) {
      sessionStorage.removeItem('langapp.afterSignIn');
      go(after, true);
    }
  }, [user.value?.id]);

  if (!authReady.value) return <Spinner label="Starting…" />;
  if (passwordRecovery.value && user.value) return <NewPasswordScreen />;
  return (
    <>
      {!route.value.startsWith('/r/') && <UpdateBanner />}
      <Screen />
      <ToastHost />
    </>
  );
}
