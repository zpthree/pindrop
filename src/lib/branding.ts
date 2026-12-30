export type PublicBranding = {
 appName: string;
 workspaceLabel: string;
 loginHeadline: string;
 loginSubtitle: string;
 accentColor: string;
 logoIncludesName: boolean;
 logoUrl: string | null;
 faviconUrl: string | null;
 updatedAt: string | null;
};

export const DEFAULT_BRANDING: PublicBranding = {
 appName: 'pindrop',
 workspaceLabel: 'Internal workspace',
 loginHeadline: 'Small observations.\nBetter experiences.',
 loginSubtitle: 'Capture what needs attention. Keep the page, the people, and the conversation together.',
 accentColor: '#ed020a',
 logoIncludesName: false,
 logoUrl: null,
 faviconUrl: null,
 updatedAt: null
};

export const BRAND_COLOR_PRESETS = [
 { name: 'Red (Default)', value: DEFAULT_BRANDING.accentColor },
 { name: 'Blue', value: '#2563eb' },
 { name: 'Indigo', value: '#4f46e5' },
 { name: 'Violet', value: '#7c3aed' },
 { name: 'Emerald', value: '#059669' },
 { name: 'Teal', value: '#0d9488' },
 { name: 'Amber', value: '#d97706' },
 { name: 'Slate', value: '#18181b' }
] as const;

export const DEFAULT_AVATAR_COLORS: readonly string[] = BRAND_COLOR_PRESETS.map((preset) => preset.value);

export function fallbackAvatarColor(seed: string | null | undefined): string {
 const key = (seed || '').trim();
 if (!key) return DEFAULT_AVATAR_COLORS[0];
 let hash = 2166136261;
 for (let i = 0; i < key.length; i++) {
  hash ^= key.charCodeAt(i);
  hash = Math.imul(hash, 16777619);
 }
 return DEFAULT_AVATAR_COLORS[(hash >>> 0) % DEFAULT_AVATAR_COLORS.length];
}

export function resolveAvatarColor(
 user?: {
  _id?: string | { toString(): string };
  avatarColor?: string | null;
  email?: string;
  username?: string;
  name?: string;
 } | null
): string | null {
 const explicit = normalizeHexColor(user?.avatarColor);
 if (explicit) return explicit;
 const seed =
  (user?._id ? String(user._id) : '') ||
  user?.email ||
  user?.username ||
  user?.name ||
  '';
 return seed ? fallbackAvatarColor(seed) : null;
}

type RGB = { r: number; g: number; b: number };
type HSL = { h: number; s: number; l: number };

export function normalizeHexColor(value: unknown): string | null {
 if (typeof value !== 'string') return null;
 const trimmed = value.trim().toLowerCase();
 if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
 if (/^#[0-9a-f]{3}$/.test(trimmed)) {
  return '#' + trimmed[1] + trimmed[1] + trimmed[2] + trimmed[2] + trimmed[3] + trimmed[3];
 }
 return null;
}

function hexToRgb(hex: string): RGB {
 const n = parseInt(hex.slice(1), 16);
 return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgbToHex({ r, g, b }: RGB): string {
 const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
 return '#' + clamp(r) + clamp(g) + clamp(b);
}

function rgbToHsl({ r, g, b }: RGB): HSL {
 const rn = r / 255, gn = g / 255, bn = b / 255;
 const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
 const l = (max + min) / 2;
 if (max === min) return { h: 0, s: 0, l: l * 100 };
 const d = max - min;
 const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
 let h = 0;
 if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
 else if (max === gn) h = ((bn - rn) / d + 2) / 6;
 else h = ((rn - gn) / d + 4) / 6;
 return { h: h * 360, s: s * 100, l: l * 100 };
}

function hslToRgb({ h, s, l }: HSL): RGB {
 const hn = ((h % 360) + 360) % 360 / 360;
 const sn = Math.max(0, Math.min(100, s)) / 100;
 const ln = Math.max(0, Math.min(100, l)) / 100;
 if (sn === 0) {
  const v = Math.round(ln * 255);
  return { r: v, g: v, b: v };
 }
 const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
 const p = 2 * ln - q;
 const channel = (t: number) => {
  let c = t;
  if (c < 0) c += 1;
  if (c > 1) c -= 1;
  if (c < 1 / 6) return p + (q - p) * 6 * c;
  if (c < 1 / 2) return q;
  if (c < 2 / 3) return p + (q - p) * (2 / 3 - c) * 6;
  return p;
 };
 return {
  r: Math.round(channel(hn + 1 / 3) * 255),
  g: Math.round(channel(hn) * 255),
  b: Math.round(channel(hn - 1 / 3) * 255)
 };
}

function hslHex(h: number, s: number, l: number): string {
 return rgbToHex(hslToRgb({ h, s, l }));
}

function linearize(channel: number): number {
 const v = channel / 255;
 return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
 const { r, g, b } = hexToRgb(hex);
 return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

export function contrastRatio(hexA: string, hexB: string): number {
 const l1 = relativeLuminance(hexA);
 const l2 = relativeLuminance(hexB);
 return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function accentContrastColor(accentHex: string): string {
 const normalized = normalizeHexColor(accentHex) || DEFAULT_BRANDING.accentColor;
 if (contrastRatio(normalized, '#ffffff') >= 4.5) return '#ffffff';
 return contrastRatio(normalized, '#141416') >= 4.5 ? '#141416' : '#000000';
}

function accessibleLightInk(hsl: HSL, bgHex: string): string {
 const sat = hsl.s < 8 ? 0 : Math.min(hsl.s, 82);
 for (let l = Math.min(Math.round(hsl.l), 46); l >= 12; l -= 2) {
  const candidate = hslHex(hsl.h, sat, l);
  if (contrastRatio(candidate, bgHex) >= 4.5) return candidate;
 }
 return hslHex(hsl.h, sat, 12);
}

function accessibleDarkInk(hsl: HSL, bgHex: string): string {
 const sat = hsl.s < 8 ? 0 : Math.min(hsl.s, 92);
 for (let l = Math.max(Math.round(hsl.l), 66); l <= 92; l += 2) {
  const candidate = hslHex(hsl.h, sat, l);
  if (contrastRatio(candidate, bgHex) >= 4.5) return candidate;
 }
 return hslHex(hsl.h, sat, 92);
}

function accessibleLinkColor(accent: string, hsl: HSL, bgHex: string, direction: 'darker' | 'lighter'): string {
 if (contrastRatio(accent, bgHex) >= 4.5) return accent;
 const sat = hsl.s < 8 ? 0 : hsl.s;
 if (direction === 'darker') {
  for (let l = Math.round(hsl.l) - 1; l >= 12; l -= 1) {
   const candidate = hslHex(hsl.h, sat, l);
   if (contrastRatio(candidate, bgHex) >= 4.5) return candidate;
  }
  return hslHex(hsl.h, sat, 12);
 }
 for (let l = Math.round(hsl.l) + 1; l <= 92; l += 1) {
  const candidate = hslHex(hsl.h, sat, l);
  if (contrastRatio(candidate, bgHex) >= 4.5) return candidate;
 }
 return hslHex(hsl.h, sat, 92);
}

export type BrandPalette = {
 light: Record<string, string>;
 dark: Record<string, string>;
};

export function deriveBrandPalette(accentHex: string): BrandPalette {
 const accent = normalizeHexColor(accentHex) || DEFAULT_BRANDING.accentColor;
 const hsl = rgbToHsl(hexToRgb(accent));
 const factor = hsl.s < 8 ? 0 : Math.min(hsl.s, 75) / 75;
 const neutralFactor = factor * 0.6;
 const darkNeutralFactor = factor * 0.2;
 const contrast = accentContrastColor(accent);

 const lightSurface = '#ffffff';
 const lightSoft = hslHex(hsl.h, 72 * neutralFactor, 95);
 const lightAccentInk = accessibleLightInk(hsl, lightSoft);
 const lightLink = accessibleLinkColor(accent, hsl, lightSurface, 'darker');
 const lightFocus = contrastRatio(accent, lightSurface) >= 3 ? accent : lightAccentInk;

 const darkSurface = hslHex(hsl.h, 12 * darkNeutralFactor, 7.5);
 const darkSoft = hslHex(hsl.h, 16 * darkNeutralFactor, 12);
 const darkAccentInk = accessibleDarkInk(hsl, darkSoft);
 const darkLink = accessibleLinkColor(accent, hsl, darkSurface, 'lighter');
 const darkFocus = contrastRatio(accent, darkSurface) >= 3 ? accent : darkAccentInk;

 return {
  light: {
   '--fn-sidebar': hslHex(hsl.h, 65 * factor, 24),
   '--fn-sidebar-border': hslHex(hsl.h, 60 * factor, 32),
   '--fn-canvas': hslHex(hsl.h, 18 * neutralFactor, 98.5),
   '--fn-surface': lightSurface,
   '--fn-soft': lightSoft,
   '--fn-border': hslHex(hsl.h, 24 * neutralFactor, 89),
   '--fn-ink': hslHex(hsl.h, 14 * neutralFactor, 15),
   '--fn-body': hslHex(hsl.h, 10 * neutralFactor, 36),
   '--fn-muted': hslHex(hsl.h, 8 * neutralFactor, 44),
   '--fn-scroll': hslHex(hsl.h, 20 * neutralFactor, 78),
   '--fn-accent': accent,
   '--fn-accent-ink': lightAccentInk,
   '--fn-link': lightLink,
   '--fn-accent-contrast': contrast,
   '--fn-focus': lightFocus
  },
  dark: {
   '--fn-sidebar': hslHex(hsl.h, 24 * factor, 8),
   '--fn-sidebar-border': hslHex(hsl.h, 20 * factor, 14),
   '--fn-canvas': hslHex(hsl.h, 12 * darkNeutralFactor, 4.5),
   '--fn-surface': darkSurface,
   '--fn-soft': darkSoft,
   '--fn-border': hslHex(hsl.h, 14 * darkNeutralFactor, 20.5),
   '--fn-ink': hslHex(hsl.h, 12 * darkNeutralFactor, 94.5),
   '--fn-body': hslHex(hsl.h, 8 * darkNeutralFactor, 80.5),
   '--fn-muted': hslHex(hsl.h, 6 * darkNeutralFactor, 66),
   '--fn-scroll': hslHex(hsl.h, 10 * darkNeutralFactor, 29.5),
   '--fn-accent': accent,
   '--fn-accent-ink': darkAccentInk,
   '--fn-link': darkLink,
   '--fn-accent-contrast': contrast,
   '--fn-focus': darkFocus
  }
 };
}

function serializeVars(vars: Record<string, string>): string {
 return Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';');
}

export function brandingThemeCss(accentHex: string): string {
 const accent = normalizeHexColor(accentHex);
 if (!accent || accent === DEFAULT_BRANDING.accentColor) return '';
 const { light, dark } = deriveBrandPalette(accent);
 const lightRule = serializeVars(light);
 const darkRule = serializeVars(dark);
 return (
  `:root:root{${lightRule}}` +
  `@media(prefers-color-scheme:dark){:root:root:not([data-theme="light"]){${darkRule}}}` +
  `:root:root[data-theme="dark"]{${darkRule}}` +
  `:root:root[data-theme="light"],:root:root:has(.visitor-sidebar){${lightRule}}`
 );
}
