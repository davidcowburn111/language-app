/**
 * Turning a chosen PDF or set of photos into groups of pages to send to Claude. PDFs are split with
 * pdf-lib (loaded only when needed); photos are shrunk to the size Claude reads best (1,568 px).
 */
import type { ContentBlockParam } from '@anthropic-ai/sdk/resources/messages/messages';

/** Requests are limited to 32 MB; stay well under it after base64 (×4/3). */
export const MAX_CHUNK_BYTES = 18 * 1024 * 1024;
export const MAX_PDF_PAGES = 2000;
const IMAGE_EDGE = 1568;

export class TooLargeError extends Error {}

export interface PageSource {
  kind: 'pdf' | 'images';
  name: string;
  pages: number;
  /** Content blocks for pages from..to (1-based, inclusive). Throws TooLargeError if they won't fit in one request. */
  blocks(from: number, to: number): Promise<ContentBlockParam[]>;
}

export async function base64Of(data: Blob | Uint8Array): Promise<string> {
  const blob = data instanceof Blob ? data : new Blob([data as Uint8Array<ArrayBuffer>]);
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error ?? new Error('Couldn’t read the file.'));
    r.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(',') + 1);
}

async function pdfSource(file: File): Promise<PageSource> {
  const { PDFDocument } = await import('pdf-lib');
  let doc: Awaited<ReturnType<typeof PDFDocument.load>>;
  try {
    doc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
  } catch {
    throw new Error('That PDF couldn’t be opened. If it’s password-protected, save an unprotected copy first.');
  }
  const pages = doc.getPageCount();
  if (!pages) throw new Error('That PDF has no pages.');
  if (pages > MAX_PDF_PAGES) throw new Error(`That PDF has ${pages.toLocaleString()} pages. Choose up to ${MAX_PDF_PAGES.toLocaleString()} at a time.`);
  return {
    kind: 'pdf',
    name: file.name,
    pages,
    async blocks(from, to) {
      const part = await PDFDocument.create();
      const copied = await part.copyPages(
        doc,
        Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i),
      );
      for (const p of copied) part.addPage(p);
      const bytes = await part.save();
      if (bytes.byteLength > MAX_CHUNK_BYTES) throw new TooLargeError(`Pages ${from}–${to} are too large to send together.`);
      return [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: await base64Of(bytes) } }];
    },
  };
}

async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`“${file.name}” isn’t a picture this device can open. Use JPEG or PNG photos.`);
  });
  const scale = Math.min(1, IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Couldn’t prepare the photo.'))), 'image/jpeg', 0.85));
}

function imageSource(files: File[]): PageSource {
  // Phone photos are named in the order they were taken (IMG_0012, IMG_0013…).
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return {
    kind: 'images',
    name: sorted.length === 1 ? sorted[0]!.name : `${sorted.length} photos`,
    pages: sorted.length,
    async blocks(from, to) {
      const out: ContentBlockParam[] = [];
      let size = 0;
      for (const f of sorted.slice(from - 1, to)) {
        const small = await shrink(f);
        size += small.size;
        if (size > MAX_CHUNK_BYTES) throw new TooLargeError(`Photos ${from}–${to} are too large to send together.`);
        out.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await base64Of(small) } });
      }
      return out;
    },
  };
}

/** One PDF, or one or more photos of pages. */
export async function openPages(files: File[]): Promise<PageSource> {
  if (!files.length) throw new Error('Choose a PDF or photos of the pages.');
  const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  if (pdfs.length) {
    if (files.length > 1) throw new Error('Choose one PDF at a time (or only photos).');
    return pdfSource(pdfs[0]!);
  }
  const images = files.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif)$/i.test(f.name));
  if (images.length !== files.length) throw new Error('Choose a PDF, or photos (JPEG or PNG) of the pages.');
  return imageSource(images);
}
