import { readRasterImage } from './raster-images.js';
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
 if (/<use\b|\bstyle\s*=|image-set\s*\(|\bxmlns\s*:/i.test(svg)) return false;
 if (/\bxmlns\s*=(?!\s*(["'])http:\/\/www\.w3\.org\/2000\/svg\1)/.test(svg)) return false;
 if (/\b(?:href|src)\s*=(?!\s*(["'])#[\w.-]+\1)|url\s*\((?!\s*(["']?)#[\w.-]+\2\s*\))/i.test(svg)) return false;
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
 const image = readRasterImage(bytes, kind === 'favicon' ? 1024 : 4096, 16_000_000);
 if (image) return image.type;
 if (kind === 'favicon' && bytes.length >= 22 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return 'image/x-icon';
 if (isSafeSvg(bytes)) return 'image/svg+xml';
 throw new Problem(
  400,
  kind === 'favicon'
   ? 'Choose a valid PNG, ICO, SVG, WebP, GIF, or JPEG favicon (no scripts or external references).'
   : 'Choose a valid PNG, JPEG, WebP, GIF, or SVG logo (no scripts or external references).'
 );
}
