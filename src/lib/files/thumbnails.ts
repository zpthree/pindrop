import type { FileMediaKind } from '../file-feedback.js';

const MAX_THUMB_DIM = 320;
const MAX_CONCURRENCY = 2;

export class LocalThumbnailCache {
 private urls = new Map<string, string>();
 private inflight = new Map<string, Promise<string | null>>();
 private active = 0;
 private queue: Array<() => void> = [];
 private destroyed = false;

 get(fingerprint: string): string | undefined {
  return this.urls.get(fingerprint);
 }

 async generate(
  fingerprint: string,
  mediaKind: FileMediaKind,
  handle: FileSystemFileHandle
 ): Promise<string | null> {
  if (this.destroyed) return null;
  const existing = this.urls.get(fingerprint);
  if (existing) return existing;
  const running = this.inflight.get(fingerprint);
  if (running) return running;

  const task = this.enqueue(async () => {
   if (this.destroyed) return null;
   try {
    const file = await handle.getFile();
    if (this.destroyed) return null;
    let url: string | null = null;
    if (mediaKind === 'image') {
     url = await this.renderImageThumbnail(file);
    } else if (mediaKind === 'pdf') {
     url = await this.renderPdfThumbnail(file);
    }
    if (url) {
     if (this.destroyed) {
      URL.revokeObjectURL(url);
      return null;
     }
     this.urls.set(fingerprint, url);
    }
    return url;
   } catch {
    return null;
   } finally {
    this.inflight.delete(fingerprint);
   }
  });

  this.inflight.set(fingerprint, task);
  return task;
 }

 private enqueue<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
   const run = () => {
    this.active++;
    fn()
     .then(resolve, reject)
     .finally(() => {
      this.active--;
      const next = this.queue.shift();
      if (next) next();
     });
   };
   if (this.active < MAX_CONCURRENCY) run();
   else this.queue.push(run);
  });
 }

 private async renderImageThumbnail(file: File): Promise<string | null> {
  // SVGs render cleanly and fast directly via object URL without rasterizing.
  if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
   return URL.createObjectURL(file);
  }
  if (typeof createImageBitmap === 'function') {
   const bitmap = await createImageBitmap(file);
   try {
    const scale = Math.min(1, MAX_THUMB_DIM / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return URL.createObjectURL(file);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.82));
    return blob ? URL.createObjectURL(blob) : URL.createObjectURL(file);
   } finally {
    bitmap.close();
   }
  }
  return URL.createObjectURL(file);
 }

 private async renderPdfThumbnail(file: File): Promise<string | null> {
  const [{ getDocument, GlobalWorkerOptions }, workerMod] = await Promise.all([
   import('pdfjs-dist/legacy/build/pdf.mjs'),
   import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
  ]);
  GlobalWorkerOptions.workerSrc = workerMod.default;
  const assets = new URL('/pdf-assets/', window.location.origin).href;
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = getDocument({
   data,
   wasmUrl: assets + 'wasm/',
   cMapUrl: assets + 'cmaps/',
   cMapPacked: true,
   standardFontDataUrl: assets + 'standard_fonts/'
  });
  try {
   const doc = await loadingTask.promise;
   const page = await doc.getPage(1);
   try {
    const natural = page.getViewport({ scale: 1 });
    const scale = Math.min(1.5, MAX_THUMB_DIM / Math.max(natural.width, natural.height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.82));
    return blob ? URL.createObjectURL(blob) : null;
   } finally {
    page.cleanup();
   }
  } finally {
   await loadingTask.destroy().catch(() => {});
  }
 }

 dispose() {
  this.destroyed = true;
  this.queue.length = 0;
  for (const url of this.urls.values()) {
   URL.revokeObjectURL(url);
  }
  this.urls.clear();
  this.inflight.clear();
 }
}
