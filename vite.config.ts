import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json' with { type: 'json' };

// `vite build` → website for GitHub Pages (/language-app/, with a service worker).
// `vite build --mode app` → files bundled into the Android app (served from the app itself, no service worker).
export default defineConfig(({ mode }) => {
  const app = mode === 'app';
  const BASE = app ? '/' : '/language-app/';
  return {
    base: BASE,
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_NUMBER__: JSON.stringify(process.env.BUILD_NUMBER ?? ''),
      // Commit time of the web code (set by CI): live updates compare it to know what's newer.
      __WEB_BUILD__: JSON.stringify(Number(process.env.WEB_BUILD ?? 0)),
    },
    plugins: [
      preact(),
      VitePWA({
        disable: app || process.env.VITE_BACKEND === 'memory',
        strategies: 'injectManifest',
        srcDir: 'src',
        filename: 'sw.ts',
        registerType: 'prompt',
        injectRegister: false,
        injectManifest: {
          globPatterns: ['**/*.{js,mjs,css,html,png,svg,webmanifest,txt}'],
          // The Android app's live-update files and the APK are downloaded on demand, never precached.
          globIgnores: ['app-update/**', '*.apk'],
        },
        manifest: {
          name: 'Language App: learn from people you know',
          short_name: 'Language App',
          description: 'Learn a niche language or dialect from someone you know, or build an open library for it together.',
          start_url: BASE,
          scope: BASE,
          display: 'standalone',
          orientation: 'portrait',
          background_color: '#f7f4ee',
          theme_color: '#7a3e2b',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        devOptions: { enabled: false },
      }),
    ],
    build: {
      target: 'es2022',
      outDir: app ? 'dist-app' : 'dist',
    },
  };
});
