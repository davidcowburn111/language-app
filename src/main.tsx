import { render } from 'preact';
import { App } from './app';
import { isNative } from './platform';
import { startAuth } from './state';
import './styles.css';

startAuth();
render(<App />, document.getElementById('app')!);

if (!isNative && import.meta.env.PROD && import.meta.env.VITE_BACKEND !== 'memory') {
  void import('./pwa').then((m) => m.setupPwa());
}
