import { Problem } from './policy.js';

export const MAX_COMMENT_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_COMMENT_IMAGE_DIMENSION = 1600;

export type ValidatedCommentImage = {
 type: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
 width: number;
 height: number;
};

function pngDimensions(bytes: Buffer): { width: number; height: number } | null {
 if (bytes.length < 24) return null;
 // IHDR must be the first chunk right after the 8-byte PNG signature.
 if (bytes.readUInt32BE(8) !== 13 || bytes.subarray(12, 16).toString('ascii') !== 'IHDR') return null;
 const width = bytes.readUInt32BE(16);
 const height = bytes.readUInt32BE(20);
 return width > 0 && height > 0 ? { width, height } : null;
}

function gifDimensions(bytes: Buffer): { width: number; height: number } | null {
 if (bytes.length < 10) return null;
 const width = bytes.readUInt16LE(6);
 const height = bytes.readUInt16LE(8);
 return width > 0 && height > 0 ? { width, height } : null;
}

function jpegDimensions(bytes: Buffer): { width: number; height: number } | null {
 let offset = 2;
 while (offset + 4 <= bytes.length) {
  if (bytes[offset] !== 0xff) return null;
  while (offset < bytes.length && bytes[offset] === 0xff) offset++;
  if (offset >= bytes.length) return null;
  const marker = bytes[offset++];
  if (marker === 0xd9) return null; // EOI before any SOF
  // Standalone markers without length field (SOI, TEM, RST0..RST7)
  if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
  if (marker === 0xda) return null; // Start of Scan before any SOF
  if (offset + 2 > bytes.length) return null;
  const length = bytes.readUInt16BE(offset);
  if (length < 2 || offset + length > bytes.length) return null;
  const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
  if (isSof) {
   if (length < 7) return null;
   const height = bytes.readUInt16BE(offset + 3);
   const width = bytes.readUInt16BE(offset + 5);
   return width > 0 && height > 0 ? { width, height } : null;
  }
  offset += length;
 }
 return null;
}

function webpDimensions(bytes: Buffer): { width: number; height: number } | null {
 if (bytes.length < 16) return null;
 const chunk = bytes.subarray(12, 16).toString('ascii');
 if (chunk === 'VP8 ') {
  if (bytes.length < 30 || (bytes[20] & 1) !== 0) return null;
  if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
  const width = bytes.readUInt16LE(26) & 0x3fff;
  const height = bytes.readUInt16LE(28) & 0x3fff;
  return width > 0 && height > 0 ? { width, height } : null;
 }
 if (chunk === 'VP8L') {
  if (bytes.length < 25 || bytes[20] !== 0x2f) return null;
  const bits = bytes.readUInt32LE(21);
  const width = (bits & 0x3fff) + 1;
  const height = ((bits >> 14) & 0x3fff) + 1;
  return width > 0 && height > 0 ? { width, height } : null;
 }
 if (chunk === 'VP8X') {
  if (bytes.length < 30) return null;
  const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
  const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
  return width > 0 && height > 0 ? { width, height } : null;
 }
 return null;
}

export function commentImageUrlFor(id: string | { toString(): string }): string {
 return `/api/comment-images/${String(id)}`;
}

export function validateCommentImage(bytes: Buffer): ValidatedCommentImage {
 if (bytes.length === 0) throw new Problem(400, 'Choose an image file');
 if (bytes.length > MAX_COMMENT_IMAGE_BYTES) {
  throw new Problem(413, 'Comment images must be 2 MB or smaller');
 }

 let type: ValidatedCommentImage['type'] | null = null;
 let dims: { width: number; height: number } | null = null;

 if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
  type = 'image/png';
  dims = pngDimensions(bytes);
 } else if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
  type = 'image/jpeg';
  dims = jpegDimensions(bytes);
 } else if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) {
  type = 'image/gif';
  dims = gifDimensions(bytes);
 } else if (
  bytes.length >= 12 &&
  bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
  bytes.subarray(8, 12).toString('ascii') === 'WEBP'
 ) {
  type = 'image/webp';
  dims = webpDimensions(bytes);
 } else {
  throw new Problem(400, 'Choose a valid PNG, JPEG, WebP, or GIF image.');
 }

 if (!dims) {
  throw new Problem(400, 'Could not read image dimensions.');
 }
 if (dims.width > MAX_COMMENT_IMAGE_DIMENSION || dims.height > MAX_COMMENT_IMAGE_DIMENSION) {
  throw new Problem(400, `Comment images must be ${MAX_COMMENT_IMAGE_DIMENSION}×${MAX_COMMENT_IMAGE_DIMENSION} pixels or smaller.`);
 }

 return { type, width: dims.width, height: dims.height };
}
