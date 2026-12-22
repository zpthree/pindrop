import type { FileMediaKind } from '../file-feedback.js';

const MAX_THUMB_DIM = 320;
const MAX_CONCURRENCY = 2;
const MAX_CACHED_URLS = 128;
const MAX_PDF_BYTES = 32 * 1024 * 1024;

export class LocalThumbnailCache {
 private urls = new Map<string, string>();
 private inflight = new Map<string, Promise<string | null>>();
 private active = 0;
 private queue: Array<() => void> = [];
 private destroyed = false;
 private cancelPdf = new Set<() => void>();

 get(fingerprint: string): string | undefined {
  const url = this.urls.get(fingerprint);
  if (url) {
   this.urls.delete(fingerprint);
   this.urls.set(fingerprint, url);
  }
  return url;
 }

 evict(fingerprint: string, expectedUrl?: string) {
  const url = this.urls.get(fingerprint);
  if (expectedUrl !== undefined && url !== expectedUrl) return;
  if (url) URL.revokeObjectURL(url);
  this.urls.delete(fingerprint);
 }

 async generate(
  fingerprint: string,
  mediaKind: FileMediaKind,
  handle: FileSystemFileHandle
 ): Promise<string | null> {
  if (this.destroyed) return null;
  const existing = this.get(fingerprint);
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
     if (this.urls.size >= MAX_CACHED_URLS) this.evict(this.urls.keys().next().value!);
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
  if (file.size > MAX_PDF_BYTES) return null;
  const [{ getDocument, GlobalWorkerOptions }, workerMod] = await Promise.all([
   import('pdfjs-dist/legacy/build/pdf.mjs'),
   import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
  ]);
  GlobalWorkerOptions.workerSrc = workerMod.default;
  const assets = new URL('/pdf-assets/', window.location.origin).href;
  if (this.destroyed) return null;
  const data = new Uint8Array(await file.arrayBuffer());
  if (this.destroyed) return null;
  const loadingTask = getDocument({
   data,
   wasmUrl: assets + 'wasm/',
   cMapUrl: assets + 'cmaps/',
   cMapPacked: true,
   standardFontDataUrl: assets + 'standard_fonts/'
  });
  let render: { cancel(): void } | undefined;
  let destroying: Promise<void> | undefined;
  const cancel = () => {
   render?.cancel();
   destroying ??= loadingTask.destroy().catch(() => {});
  };
  this.cancelPdf.add(cancel);
  try {
   const doc = await loadingTask.promise;
   if (this.destroyed) return null;
   const page = await doc.getPage(1);
   try {
    if (this.destroyed) return null;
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
    const task = page.render({ canvas, canvasContext: ctx, viewport });
    render = task;
    await task.promise;
    render = undefined;
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/webp', 0.82));
    return blob ? URL.createObjectURL(blob) : null;
   } finally {
    page.cleanup();
   }
  } finally {
   this.cancelPdf.delete(cancel);
   cancel();
   await destroying;
  }
 }

 dispose() {
  this.destroyed = true;
  for (const cancel of this.cancelPdf) cancel();
  // Queued jobs return null immediately on disposal, settling waiting callers.
  for (const run of this.queue.splice(0)) run();
  for (const url of this.urls.values()) {
   URL.revokeObjectURL(url);
  }
  this.urls.clear();
  this.inflight.clear();
 }
}
