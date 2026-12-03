/**
 * The lesson narrator: reads prompts aloud with the phone's or browser's text-to-speech. On Android it
 * uses the system voice through a native plugin (the web view has no speech synthesis there); on the
 * website it uses the browser's. If no voice is available it waits about as long as reading would
 * take, and the lesson shows the words on screen instead.
 */
import { signal } from '@preact/signals';
import { isNative } from '../platform';

/** Common "explain in" languages → speech language codes. Anything else falls back to English. */
const LANGS: Record<string, string> = {
  english: 'en-US',
  hindi: 'hi-IN',
  marathi: 'mr-IN',
  bengali: 'bn-IN',
  bangla: 'bn-IN',
  gujarati: 'gu-IN',
  punjabi: 'pa-IN',
  tamil: 'ta-IN',
  telugu: 'te-IN',
  kannada: 'kn-IN',
  malayalam: 'ml-IN',
  urdu: 'ur-PK',
  nepali: 'ne-NP',
  spanish: 'es-ES',
  french: 'fr-FR',
  portuguese: 'pt-BR',
  german: 'de-DE',
  italian: 'it-IT',
  dutch: 'nl-NL',
  russian: 'ru-RU',
  polish: 'pl-PL',
  turkish: 'tr-TR',
  arabic: 'ar-SA',
  persian: 'fa-IR',
  farsi: 'fa-IR',
  chinese: 'zh-CN',
  mandarin: 'zh-CN',
  cantonese: 'zh-HK',
  japanese: 'ja-JP',
  korean: 'ko-KR',
  vietnamese: 'vi-VN',
  thai: 'th-TH',
  indonesian: 'id-ID',
  malay: 'ms-MY',
  tagalog: 'fil-PH',
  filipino: 'fil-PH',
  swahili: 'sw-KE',
};

export function speechLang(explainIn: string): string {
  const key = explainIn.trim().toLowerCase().split(/[\s(,]/)[0] ?? '';
  return LANGS[key] ?? 'en-US';
}

/** False once we know there's no voice to speak with (the lesson then shows the words instead). */
export const canSpeak = signal(true);

/** About how long reading `text` aloud takes, in seconds. */
export const readingSeconds = (text: string) => 0.8 + text.split(/\s+/).filter(Boolean).length * 0.42;

let run = 0;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function nativeSpeak(text: string, lang: string, rate: number): Promise<boolean> {
  try {
    const { TextToSpeech } = await import('@capacitor-community/text-to-speech');
    await TextToSpeech.speak({ text, lang, rate, category: 'playback' });
    return true;
  } catch {
    return false;
  }
}

function webSpeak(text: string, lang: string, rate: number, mine: number): Promise<boolean> {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return Promise.resolve(false);
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = rate;
    const voices = synth.getVoices();
    const voice = voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang.startsWith(lang.slice(0, 2)));
    if (voice) u.voice = voice;
    let started = false;
    const finish = (ok: boolean) => {
      clearTimeout(guard);
      clearTimeout(noStart);
      resolve(ok);
    };
    u.onstart = () => (started = true);
    u.onend = () => finish(true);
    u.onerror = () => finish(started);
    // Some browsers never fire "end", or never start when there's no voice installed.
    const guard = setTimeout(() => finish(started), (readingSeconds(text) * 2.5 + 4) * 1000);
    const noStart = setTimeout(() => {
      if (!started && run === mine) {
        synth.cancel();
        finish(false);
      }
    }, 2500);
    synth.speak(u);
  });
}

/** Languages the device turned out to have no voice for (prompts in them are shown, not read). */
const noVoice = new Set<string>();
let cancel: (() => void) | null = null;

/**
 * Say `text` and resolve when it's finished, or as soon as stopSpeaking() is called. `pace` stretches
 * the fallback wait (when there's no voice) the same way the lesson's pauses are stretched.
 */
export async function speak(text: string, { lang = 'en-US', rate = 1, pace = 1 } = {}): Promise<void> {
  const mine = ++run;
  cancel?.();
  const stopped = new Promise<'stopped'>((r) => (cancel = () => r('stopped')));
  const english = lang.startsWith('en');
  if (canSpeak.value && !noVoice.has(lang)) {
    // A guard in case the engine never reports back.
    const tooLong = wait((readingSeconds(text) * 3 + 6) * 1000).then(() => 'timeout' as const);
    const result = await Promise.race([isNative ? nativeSpeak(text, lang, rate) : webSpeak(text, lang, rate, mine), stopped, tooLong]);
    if (result !== false || run !== mine) return;
    if (english) canSpeak.value = false;
    else noVoice.add(lang);
  }
  await Promise.race([wait((readingSeconds(text) * 1000) / pace), stopped]);
}

export function stopSpeaking() {
  run++;
  cancel?.();
  cancel = null;
  if (isNative) {
    void import('@capacitor-community/text-to-speech').then(({ TextToSpeech }) => TextToSpeech.stop()).catch(() => undefined);
  } else if (typeof window !== 'undefined') {
    window.speechSynthesis?.cancel();
  }
}
