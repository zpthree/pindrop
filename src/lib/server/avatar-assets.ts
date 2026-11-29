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
 if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
 if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
 if (bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif';
 if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
 throw new Problem(400, 'Choose a valid PNG, JPEG, WebP, or GIF image.');
}
