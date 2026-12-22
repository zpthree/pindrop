import { readRasterImage } from './raster-images.js';
import { Problem } from './policy.js';

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB

export function avatarUrlFor(id: string | { toString(): string } | undefined | null, version?: string | null): string | null {
 if (!id || typeof version !== 'string' || !version) return null;
 return `/api/users/${String(id)}/avatar?v=${encodeURIComponent(version)}`;
}

export function validateAvatarAsset(bytes: Buffer): string {
 if (bytes.length === 0) throw new Problem(400, 'Choose an image file');
 if (bytes.length > MAX_AVATAR_BYTES) {
  throw new Problem(413, 'Profile picture must be 2 MB or smaller');
 }
 const image = readRasterImage(bytes, 4096, 16_000_000);
 if (image) return image.type;
 throw new Problem(400, 'Choose a valid PNG, JPEG, WebP, or GIF image.');
}
