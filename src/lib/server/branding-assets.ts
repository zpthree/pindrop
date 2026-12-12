import { Problem } from './policy.js';

export type BrandAssetKind = 'logo' | 'favicon';

export const MAX_LOGO_BYTES = 1024 * 1024; // 1 MB
export const MAX_FAVICON_BYTES = 256 * 1024; // 256 KB

export function brandAssetLimit(kind: BrandAssetKind): number {
 return kind === 'favicon' ? MAX_FAVICON_BYTES : MAX_LOGO_BYTES;
}

function isSafeSvg(bytes: Buffer): boolean {
 if (bytes.includes(0)) return false;
 const text = bytes.toString('utf8').replace(/^\uFEFF/, '').trim();
 if (!/^(?:<\?xml[\s\S]*?\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text)) return false;
 if (!/<\/svg>\s*$/i.test(text)) return false;
 // Static logos only. Reject processing instructions, encoded characters,
 // namespaced elements and CSS that could hide active or remote content.
 const svg = text.replace(/^<\?xml\s+[^?]*\?>\s*/i, '').replace(/<!--[\s\S]*?-->/g, '');
 if (/<\?|<!|&#|<[\w.-]+:|<style\b|@import|\\|<(?:animate\w*|set|discard)\b/i.test(svg)) return false;
 if (/\b(?:href|src)\s*=\s*["'](?!#[\w.-]+["'])|url\s*\((?!\s*["']?#[\w.-]+["']?\s*\))/i.test(svg)) return false;
 if (/<\s*(?:script|foreignobject|iframe|object|embed|applet|meta|link)\b/i.test(text)) return false;
 if (/\bon[a-z]+\s*=/i.test(text)) return false;
 if (/(?:javascript|vbscript)\s*:|data\s*:\s*text\/html/i.test(text)) return false;
 return true;
}

export function validateBrandAsset(kind: BrandAssetKind, bytes: Buffer): string {
 const limit = brandAssetLimit(kind);
 if (bytes.length === 0) throw new Problem(400, `Choose a ${kind} file`);
 if (bytes.length > limit) {
  throw new Problem(413, kind === 'favicon' ? 'Favicon must be 256 KB or smaller' : 'Logo must be 1 MB or smaller');
 }
 if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
 if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
 if (['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii'))) return 'image/gif';
 if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
 if (kind === 'favicon' && bytes.length >= 22 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return 'image/x-icon';
 if (isSafeSvg(bytes)) return 'image/svg+xml';
 throw new Problem(
  400,
  kind === 'favicon'
   ? 'Choose a valid PNG, ICO, SVG, WebP, GIF, or JPEG favicon (no scripts or external references).'
   : 'Choose a valid PNG, JPEG, WebP, GIF, or SVG logo (no scripts or external references).'
 );
}
