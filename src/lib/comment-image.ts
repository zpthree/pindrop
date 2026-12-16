import { responseData } from './app/api.js';

export const MAX_COMMENT_IMAGE_DIMENSION = 1600;
export const MAX_COMMENT_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB

const PASSTHROUGH_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const QUALITY_STEPS = [0.85, 0.75, 0.65, 0.55];

export function fitImageDimensions(
 width: number,
 height: number,
 maxDimension = MAX_COMMENT_IMAGE_DIMENSION
): { width: number; height: number } {
 if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
  throw new Error('Could not read the image.');
 }
 const longest = Math.max(width, height);
 if (longest <= maxDimension) {
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
 }
 const scale = maxDimension / longest;
 return {
  width: Math.max(1, Math.round(width * scale)),
  height: Math.max(1, Math.round(height * scale))
 };
}

export function commentImageAlt(filename?: string | null): string {
 const base = (filename || '')
  .replace(/\.[^.\/\\]+$/, '')
  .replace(/[\r\n\t]+/g, ' ')
  .replace(/[\[\]()\\]/g, '')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 100);
 return base || 'Image';
}

type DecodedImage = {
 source: CanvasImageSource;
 width: number;
 height: number;
 close: () => void;
};

async function decodeImage(file: Blob): Promise<DecodedImage> {
 if (typeof createImageBitmap === 'function') {
  try {
   const bitmap = await createImageBitmap(file);
   return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    close: () => bitmap.close()
   };
  } catch {
   // Fall back to HTMLImageElement below.
  }
 }
 const url = URL.createObjectURL(file);
 try {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
   const el = new Image();
   el.onload = () => resolve(el);
   el.onerror = () => reject(new Error('Could not read the image file.'));
   el.src = url;
  });
  return {
   source: img,
   width: img.naturalWidth || img.width,
   height: img.naturalHeight || img.height,
   close: () => URL.revokeObjectURL(url)
  };
 } catch (error) {
  URL.revokeObjectURL(url);
  throw error;
 }
}

function encodeCanvas(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
 return new Promise(resolve => canvas.toBlob(resolve, type, quality));
}

export async function compressCommentImage(
 file: Blob,
 options: { maxDimension?: number; maxBytes?: number } = {}
): Promise<{ blob: Blob; width: number; height: number }> {
 const maxDimension = options.maxDimension ?? MAX_COMMENT_IMAGE_DIMENSION;
 const maxBytes = options.maxBytes ?? MAX_COMMENT_IMAGE_BYTES;

 if (file.type === 'image/svg+xml' || (file.type && !file.type.startsWith('image/'))) {
  throw new Error('Choose a PNG, JPEG, WebP, or GIF image.');
 }

 const decoded = await decodeImage(file);
 try {
  const { width: srcWidth, height: srcHeight, source } = decoded;
  const target = fitImageDimensions(srcWidth, srcHeight, maxDimension);

  const canReturnOriginal = srcWidth <= maxDimension && srcHeight <= maxDimension &&
   PASSTHROUGH_TYPES.has(file.type) && file.size <= maxBytes;
  // Preserve animated GIFs that already fit within both dimension and byte limits.
  if (file.type === 'image/gif' && canReturnOriginal) {
   return { blob: file, width: srcWidth, height: srcHeight };
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not process the image.');

  let width = target.width;
  let height = target.height;
  let webpSupported = true;
  const compressed = (blob: Blob) => canReturnOriginal && file.size < blob.size
   ? { blob: file, width: srcWidth, height: srcHeight }
   : { blob, width, height };

  for (let step = 0; step < 5; step++) {
   canvas.width = width;
   canvas.height = height;
   ctx.clearRect(0, 0, width, height);
   ctx.imageSmoothingEnabled = true;
   ctx.imageSmoothingQuality = 'high';
   // Try lossy WebP first (supports alpha and compresses well).
   if (webpSupported) {
    ctx.drawImage(source, 0, 0, width, height);
    for (const quality of QUALITY_STEPS) {
     const blob = await encodeCanvas(canvas, 'image/webp', quality);
     if (!blob || blob.type !== 'image/webp') {
      webpSupported = false;
      break;
     }
     if (blob.size <= maxBytes) return compressed(blob);
    }
   }

   // Flatten transparency onto white for browsers without a WebP encoder.
   if (!webpSupported) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    for (const quality of QUALITY_STEPS) {
     const blob = await encodeCanvas(canvas, 'image/jpeg', quality);
     if (blob?.type === 'image/jpeg' && blob.size <= maxBytes) return compressed(blob);
    }
   }

   width = Math.max(1, Math.round(width * 0.8));
   height = Math.max(1, Math.round(height * 0.8));
  }

  throw new Error('Could not compress the image within the 2 MB upload limit.');
 } finally {
  decoded.close();
 }
}

export type UploadedCommentImage = {
 id: string;
 url: string;
 alt: string;
 type: string;
 size: number;
 width: number;
 height: number;
};

export async function uploadCommentImage(file: File): Promise<UploadedCommentImage> {
 const { blob } = await compressCommentImage(file);
 const params = file.name ? '?' + new URLSearchParams({ name: file.name }) : '';
 const response = await fetch('/api/comment-images' + params, {
  method: 'POST',
  headers: { 'Content-Type': blob.type || 'application/octet-stream' },
  body: blob
 });
 const data = await responseData(response);
 if (!response.ok) throw new Error(data.error || 'Could not upload image.');
 return {
  id: data.id,
  url: data.url,
  alt: commentImageAlt(file.name),
  type: data.type,
  size: data.size,
  width: data.width,
  height: data.height
 };
}
