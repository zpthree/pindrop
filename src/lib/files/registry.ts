import { fileExtensionOf, type FileMediaKind } from '../file-feedback.js';

export type MediaTypeDescriptor = {
 kind: FileMediaKind;
 label: string;
 pluralLabel: string;
 extensions: readonly string[];
 mimePrefixes: readonly string[];
 exactMimes: readonly string[];
 supportsSpatialPins: boolean;
 supportsPages: boolean;
 supportsTimeline: boolean;
 supportsThumbnail: boolean;
 viewerMode: 'image' | 'pdf' | 'video' | 'audio' | 'unsupported';
};

// Extensible viewer & media registry. Adding rich support for video, audio,
// 3D models, CAD, or office docs only requires registering or extending an entry.
const registry: MediaTypeDescriptor[] = [
 {
  kind: 'image',
  label: 'Image',
  pluralLabel: 'Images',
  extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif', 'bmp', 'ico'],
  mimePrefixes: ['image/'],
  exactMimes: [],
  supportsSpatialPins: true,
  supportsPages: false,
  supportsTimeline: false,
  supportsThumbnail: true,
  viewerMode: 'image'
 },
 {
  kind: 'pdf',
  label: 'PDF',
  pluralLabel: 'PDFs',
  extensions: ['pdf'],
  mimePrefixes: [],
  exactMimes: ['application/pdf'],
  supportsSpatialPins: true,
  supportsPages: true,
  supportsTimeline: false,
  supportsThumbnail: true,
  viewerMode: 'pdf'
 },
 {
  kind: 'video',
  label: 'Video',
  pluralLabel: 'Videos',
  extensions: ['mp4', 'webm', 'mov', 'ogv', 'm4v'],
  mimePrefixes: ['video/'],
  exactMimes: [],
  supportsSpatialPins: false,
  supportsPages: false,
  supportsTimeline: true,
  supportsThumbnail: false,
  viewerMode: 'video'
 },
 {
  kind: 'audio',
  label: 'Audio',
  pluralLabel: 'Audio',
  extensions: ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'],
  mimePrefixes: ['audio/'],
  exactMimes: [],
  supportsSpatialPins: false,
  supportsPages: false,
  supportsTimeline: true,
  supportsThumbnail: false,
  viewerMode: 'audio'
 },
 {
  kind: 'other',
  label: 'File',
  pluralLabel: 'Other files',
  extensions: [],
  mimePrefixes: [],
  exactMimes: [],
  supportsSpatialPins: false,
  supportsPages: false,
  supportsTimeline: false,
  supportsThumbnail: false,
  viewerMode: 'unsupported'
 }
];

const MIME_BY_EXTENSION: Record<string, string> = {
 png: 'image/png',
 jpg: 'image/jpeg',
 jpeg: 'image/jpeg',
 webp: 'image/webp',
 gif: 'image/gif',
 svg: 'image/svg+xml',
 avif: 'image/avif',
 bmp: 'image/bmp',
 ico: 'image/x-icon',
 pdf: 'application/pdf',
 mp4: 'video/mp4',
 webm: 'video/webm',
 mov: 'video/quicktime',
 ogv: 'video/ogg',
 m4v: 'video/x-m4v',
 mp3: 'audio/mpeg',
 wav: 'audio/wav',
 ogg: 'audio/ogg',
 m4a: 'audio/mp4',
 flac: 'audio/flac',
 aac: 'audio/aac'
};

export function inferMimeType(nameOrPath: string, providedMime?: string): string {
 const clean = typeof providedMime === 'string' ? providedMime.trim().toLowerCase().split(';')[0].trim() : '';
 if (clean && clean !== 'application/octet-stream' && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(clean)) {
  return clean;
 }
 const ext = fileExtensionOf(nameOrPath);
 return Object.hasOwn(MIME_BY_EXTENSION, ext) ? MIME_BY_EXTENSION[ext] : 'application/octet-stream';
}

export function classifyFile(nameOrPath: string, mimeType?: string): MediaTypeDescriptor {
 const mime = inferMimeType(nameOrPath, mimeType);
 const ext = fileExtensionOf(nameOrPath);
 for (const descriptor of registry) {
  if (descriptor.kind === 'other') continue;
  if (descriptor.exactMimes.includes(mime)) return descriptor;
  if (descriptor.mimePrefixes.some(prefix => mime.startsWith(prefix))) return descriptor;
 }
 for (const descriptor of registry) {
  if (ext && descriptor.extensions.includes(ext)) return descriptor;
 }
 return registry[registry.length - 1];
}

export function mediaDescriptor(kind: FileMediaKind): MediaTypeDescriptor {
 return registry.find(item => item.kind === kind) ?? registry[registry.length - 1];
}

export function mediaKinds(): readonly MediaTypeDescriptor[] {
 return registry;
}

export function isMediaKind(value: unknown): value is FileMediaKind {
 return typeof value === 'string' && registry.some(item => item.kind === value);
}
