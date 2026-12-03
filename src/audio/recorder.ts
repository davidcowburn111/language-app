/**
 * Microphone recording with MediaRecorder. Chrome and the Android app record webm/opus; Safari records
 * mp4/aac. In the Android app, Capacitor turns the microphone request into Android's permission prompt.
 */
export const MAX_RECORDING_MS = 30_000;

const PREFERRED = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

let active = 0;
/** Something is being recorded right now (automatic updates wait for it to finish). */
export const isRecording = () => active > 0;

export function canRecord(): boolean {
  return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

export interface Recording {
  /** Stop and get the clip. */
  stop(): Promise<{ blob: Blob; mime: string }>;
  cancel(): void;
}

export async function startRecording(onAutoStop: () => void, maxMs = MAX_RECORDING_MS): Promise<Recording> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const mime = PREFERRED.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise<{ blob: Blob; mime: string }>((resolve) => {
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const type = rec.mimeType || mime || 'audio/webm';
      resolve({ blob: new Blob(chunks, { type }), mime: type });
    };
  });
  rec.start(250);
  active++;
  let ended = false;
  const end = () => {
    if (!ended) active--;
    ended = true;
  };
  const timer = setTimeout(() => {
    if (rec.state !== 'inactive') {
      rec.stop();
      end();
      onAutoStop();
    }
  }, maxMs);
  return {
    stop() {
      clearTimeout(timer);
      end();
      if (rec.state !== 'inactive') rec.stop();
      return done;
    },
    cancel() {
      clearTimeout(timer);
      end();
      if (rec.state !== 'inactive') rec.stop();
    },
  };
}

export function micErrorText(e: unknown): string {
  const name = (e as Error)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Microphone access was blocked. Allow the microphone for this app in your browser or phone settings, then try again.';
  if (name === 'NotFoundError') return 'No microphone was found.';
  return (e as Error)?.message ?? 'Could not start recording.';
}
