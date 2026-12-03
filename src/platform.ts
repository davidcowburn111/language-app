/** Small layer over the differences between the website and the Android app (Capacitor). */
import { Capacitor } from '@capacitor/core';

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
