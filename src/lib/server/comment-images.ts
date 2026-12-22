import { readRasterImage, type RasterImage } from './raster-images.js';
import { Problem } from './policy.js';

export const MAX_COMMENT_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_COMMENT_IMAGE_DIMENSION = 1600;

export type ValidatedCommentImage = RasterImage;

export function commentImageUrlFor(id: string | { toString(): string }): string {
 return `/api/comment-images/${String(id)}`;
}

export function validateCommentImage(bytes: Buffer): ValidatedCommentImage {
 if (bytes.length === 0) throw new Problem(400, 'Choose an image file');
 if (bytes.length > MAX_COMMENT_IMAGE_BYTES) {
  throw new Problem(413, 'Comment images must be 2 MB or smaller');
 }

 const image = readRasterImage(bytes, MAX_COMMENT_IMAGE_DIMENSION);
 if (!image) throw new Problem(400, 'Choose a valid PNG, JPEG, WebP, or GIF image.');
 return image;
}
