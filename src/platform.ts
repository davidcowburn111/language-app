/** Small layer over the differences between the website and the Android app (Capacitor). */
import { Capacitor } from '@capacitor/core';
import { signal } from '@preact/signals';
import { SITE_URL } from './config/backend';

export const isNative = Capacitor.isNativePlatform();

/** Share a link or text with the system share sheet. Returns false if it was copied to the clipboard instead. */
export async function shareText(opts: { title?: string; text?: string; url?: string }): Promise<boolean> {
  if (isNative) {
    const { Share } = await import('@capacitor/share');
    await Share.share(opts);
    return true;
  }
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share(opts);
      return true;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return true;
    }
  }
  await navigator.clipboard?.writeText([opts.text, opts.url].filter(Boolean).join('\n'));
  return false;
}

/** Download a file (exports). */
export function downloadFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------------- installing (website only)

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
export const isAndroid = /Android/i.test(ua);
export const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);
/** Opened from the home screen as an installed web app. */
export const isStandalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);
/** The browser's own "Install app" prompt, when it offers one (Chrome on Android and desktop). */
export const installPrompt = signal<BeforeInstallPromptEvent | null>(null);
/** The Android app, served next to the website (the publish workflow copies it there). */
export const APK_URL = isNative ? `${SITE_URL}language-app.apk` : `${import.meta.env.BASE_URL}language-app.apk`;

if (!isNative && typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installPrompt.value = e as BeforeInstallPromptEvent;
  });
  window.addEventListener('appinstalled', () => (installPrompt.value = null));
}

export async function promptInstall(): Promise<boolean> {
  const p = installPrompt.value;
  if (!p) return false;
  await p.prompt();
  const { outcome } = await p.userChoice;
  installPrompt.value = null;
  return outcome === 'accepted';
}
