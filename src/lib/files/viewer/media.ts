import type { PDFDocumentLoadingTask } from 'pdfjs-dist/legacy/build/pdf.mjs';

export async function createPdfLoadTask(
 source: { data: Uint8Array } | { url: string },
 limit = 64 * 1024 * 1024
): Promise<PDFDocumentLoadingTask> {
 const [{ getDocument, GlobalWorkerOptions }, workerMod] = await Promise.all([
  import('pdfjs-dist/legacy/build/pdf.mjs'),
  import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
 ]);
 GlobalWorkerOptions.workerSrc = workerMod.default;
 const assets = new URL('/pdf-assets/', window.location.origin).href;
 return getDocument({
  ...source,
  maxImageSize: limit,
  canvasMaxAreaInBytes: limit,
  wasmUrl: assets + 'wasm/',
  cMapUrl: assets + 'cmaps/',
  cMapPacked: true,
  standardFontDataUrl: assets + 'standard_fonts/'
 });
}

export function encodeCanvasScreenshot(
 source: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement,
 srcW: number,
 srcH: number
): string | undefined {
 if (!srcW || !srcH) return undefined;
 const shot = document.createElement('canvas');
 for (const limit of [1400, 1000, 700]) {
  const ratio = Math.min(1, limit / Math.max(srcW, srcH));
  shot.width = Math.max(1, Math.round(srcW * ratio));
  shot.height = Math.max(1, Math.round(srcH * ratio));
  const ctx = shot.getContext('2d');
  if (!ctx) return undefined;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, shot.width, shot.height);
  ctx.drawImage(source, 0, 0, shot.width, shot.height);
  const data = shot.toDataURL('image/png');
  if (data.length < 2700000) return data;
 }
 return undefined;
}
