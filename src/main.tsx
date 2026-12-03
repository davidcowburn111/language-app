import { render } from 'preact';
import { App } from './app';
import { isNative } from './platform';
import { startAuth } from './state';
import './styles.css';

startAuth();
render(<App />, document.getElementById('app')!);

// Automatic updates: the Android app updates its code from the website; the website through its service worker.
if (isNative) void import('./native/updater').then((m) => m.setupNative());
else if (import.meta.env.PROD && import.meta.env.VITE_BACKEND !== 'memory') void import('./pwa').then((m) => m.setupPwa());
