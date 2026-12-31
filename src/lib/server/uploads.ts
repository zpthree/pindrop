import { withContentLock } from './storage-lock';
import { readRasterImage } from './raster-images.js';
import {
 hasVideoHeaderSignature,
 readVideoMedia,
 readVideoMediaFromSource,
 type ByteSource
} from './video-media.js';
import { checkAsset, openAsset, r2, withAsset } from './r2.js';
import { isDuplicateKey } from './mongo.js';
import { GridFSBucket, MongoError, ObjectId, type Document } from 'mongodb';
import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { error, redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { getStore } from './db';
import { readBoundedBody } from './asset-http';
import { withStorage } from './storage';
import { Problem, textInput, requireAdmin } from './policy';
import { oid, uploadPageUrl, type Store } from './store';
export { uploadPageUrl };
export const UPLOAD_BUCKET = 'uploadFiles';
export const MAX_UPLOAD = 100 * 1024 * 1024;
export const INLINE_UPLOAD_LIMIT = 10 * 1024 * 1024;

export function sanitizeUploadName(raw: unknown, label = 'filename') {
 const name = textInput(raw, label, 200).replace(/[\x00-\x1f\x7f]/g, '').trim();
 if (!name) throw new Problem(400, `Invalid ${label}`);
 return name;
}

export function uploadType(bytes: Buffer) {
 const image = readRasterImage(bytes, 20000, 64_000_000);
 if (image) return image.type;
 if (bytes.subarray(0, 5).toString() === '%PDF-' && bytes.subarray(-1024).includes(Buffer.from('%%EOF'))) return 'application/pdf';
 const video = readVideoMedia(bytes);
 if (video) return video.type;
 throw new Problem(400, 'Choose a PNG, JPEG, GIF, WebP image, PDF, or MP4, WebM, or MOV video.');
}

export function hasSupportedUploadSignature(head: Buffer): boolean {
 if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47 &&
     head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a) return true;
 if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return true;
 if (head.length >= 6 && (head.subarray(0, 6).toString('latin1') === 'GIF87a' || head.subarray(0, 6).toString('latin1') === 'GIF89a')) return true;
 if (head.length >= 12 && head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP') return true;
 if (head.length >= 5 && head.subarray(0, 5).toString('latin1') === '%PDF-') return true;
 return hasVideoHeaderSignature(head);
}

export async function uploadTypeFromSource(source: ByteSource): Promise<string> {
 const head = await source.read(0, Math.min(16, source.size));
 if (
  (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47 &&
   head[4] === 0x0d && head[5] === 0x0a && head[6] === 0x1a && head[7] === 0x0a) ||
  (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) ||
  (head.length >= 6 && (head.subarray(0, 6).toString('latin1') === 'GIF87a' || head.subarray(0, 6).toString('latin1') === 'GIF89a')) ||
  (head.length >= 12 && head.subarray(0, 4).toString('latin1') === 'RIFF' && head.subarray(8, 12).toString('latin1') === 'WEBP')
 ) {
  const bytes = await source.read(0, source.size);
  const image = readRasterImage(bytes, 20000, 64_000_000);
  if (image) return image.type;
  throw new Problem(400, 'Choose a PNG, JPEG, GIF, WebP image, PDF, or MP4, WebM, or MOV video.');
 }
 if (head.length >= 5 && head.subarray(0, 5).toString('latin1') === '%PDF-') {
  const tailLen = Math.min(1024, source.size);
  const tail = await source.read(source.size - tailLen, tailLen);
  if (tail.includes(Buffer.from('%%EOF'))) return 'application/pdf';
  throw new Problem(400, 'Choose a PNG, JPEG, GIF, WebP image, PDF, or MP4, WebM, or MOV video.');
 }
 const video = await readVideoMediaFromSource(source);
 if (video) return video.type;
 throw new Problem(400, 'Choose a PNG, JPEG, GIF, WebP image, PDF, or MP4, WebM, or MOV video.');
}

export function videoUploadType(bytes: Buffer) {
 const video = readVideoMedia(bytes);
 if (video) return video.type;
 throw new Problem(400, 'Choose an MP4, WebM, or MOV video.');
}

export type StoredUpload = { id: string; name: string; type: string; size: number; page: string };

export async function storeUploadWithCallback<T = undefined>(
 store: Store,
 options: {
  projectId: string;
  name: string;
  bytes: Buffer;
  createdBy: string;
  videoOnly?: boolean;
  beforeStore?: () => Promise<{ shortCircuit: true; result: T } | { shortCircuit: false }>;
  afterInsert?: (uploaded: StoredUpload) => Promise<{ keep: boolean; result: T }>;
 }
): Promise<{ uploaded: StoredUpload | null; result?: T }> {
 const projectId = textInput(options.projectId, 'project', 24);
 await store.project(projectId);
 const name = sanitizeUploadName(options.name);
 const bytes = options.bytes;
 if (!bytes.length) throw new Problem(400, 'Choose a file');
 if (bytes.length > MAX_UPLOAD) throw new Problem(413, 'Files must be 100 MB or smaller');
 const size = bytes.length;
 const type = options.videoOnly ? videoUploadType(bytes) : uploadType(bytes);
 const base = { ...store.scope, projectId, name, type, size, createdBy: options.createdBy, createdAt: new Date() };
 return withContentLock(store, false, async () => {
  await store.project(projectId);
  if (options.beforeStore) {
   const pre = await options.beforeStore();
   if (pre.shortCircuit) return { uploaded: null, result: pre.result };
  }
  let extra: T | undefined;
  const uploaded = await withStorage<StoredUpload | null>(store, size, async () => {
   if (r2() || size <= INLINE_UPLOAD_LIMIT) {
    return withAsset<StoredUpload | null>(store.organizationId + '/uploads', type, bytes, async asset => {
     const inserted = await store.db.collection('uploads').insertOne({ ...base, bytes: asset });
     const id = String(inserted.insertedId);
     const saved: StoredUpload = { id, name, type, size, page: uploadPageUrl(id) };
     if (!options.afterInsert) return saved;
     try {
      const hook = await options.afterInsert(saved);
      extra = hook.result;
      if (!hook.keep) {
       // Only refund quota and discard R2 if the upload record deletion actually succeeds.
       await store.db.collection('uploads').deleteOne({ ...store.scope, _id: inserted.insertedId });
       return null;
      }
      return saved;
     } catch (cause) {
      // Match withAsset/withStorage: only roll back on non-Mongo errors or duplicate-key errors.
      // Ambiguous MongoDB write/network errors may have committed the reference; keep the upload intact.
      if (!(cause instanceof MongoError) || isDuplicateKey(cause)) {
       await store.db.collection('uploads').deleteOne({ ...store.scope, _id: inserted.insertedId });
      }
      throw cause;
     }
    });
   }
   const fileId = new ObjectId();
   const bucket = new GridFSBucket(store.db, { bucketName: UPLOAD_BUCKET });
   const cleanupGrid = async () => {
    await store.db.collection('uploads').deleteOne({ ...store.scope, _id: fileId });
    await bucket.delete(fileId);
   };
   let metadataWriteStarted = false;
   try {
    const stream = bucket.openUploadStreamWithId(fileId, name, {
     metadata: { organizationId: store.organizationId }
    });
    const done = finished(stream);
    stream.end(bytes);
    await done;
    metadataWriteStarted = true;
    await store.db.collection('uploads').insertOne({ ...base, _id: fileId, gridfsId: fileId });
    const id = String(fileId);
    const saved: StoredUpload = { id, name, type, size, page: uploadPageUrl(id) };
    if (!options.afterInsert) return saved;
    const hook = await options.afterInsert(saved);
    extra = hook.result;
    if (!hook.keep) {
     await cleanupGrid();
     return null;
    }
    return saved;
   } catch (cause) {
    if (!metadataWriteStarted) {
     // GridFS stream write failed before uploads metadata insert was sent; best-effort chunk cleanup.
     await bucket.delete(fileId).catch(() =>
      store.db.collection(UPLOAD_BUCKET + '.chunks').deleteMany({ files_id: fileId }).catch(() => {})
     );
    } else if (!(cause instanceof MongoError) || isDuplicateKey(cause)) {
     // Definitive failure after metadata write started; only refund quota if cleanup succeeds.
     // Ambiguous MongoError during insertOne or afterInsert preserves both metadata and GridFS bytes.
     await cleanupGrid();
    }
    throw cause;
   }
  });
  return { uploaded, result: extra };
 });
}

export async function storeUploadBytes(
 store: Store,
 options: { projectId: string; name: string; bytes: Buffer; createdBy: string; videoOnly?: boolean }
): Promise<StoredUpload> {
 const { uploaded } = await storeUploadWithCallback(store, options);
 if (!uploaded) throw new Problem(503, 'Could not store upload');
 return uploaded;
}

export async function workspaceUser(event: RequestEvent) {
 const root = await getStore(), identity = await root.identity(event.cookies.get('feedback_session') || '');
 if (!identity?.active) {
  if (event.request.method === 'GET' && event.route.id === '/files/[id]') redirect(303, '/login?next=' + encodeURIComponent(event.url.pathname + event.url.search));
  error(401, 'Sign in to an organization.');
 }
 if (!await root.organizations.hasAccess(identity.active.id)) {
  if (event.route.id === '/files/[id]') redirect(303, '/billing?next=' + encodeURIComponent(event.url.pathname + event.url.search));
  if (event.route.id?.startsWith('/api/')) throw new Problem(402, 'An active subscription is required.', 'SUBSCRIPTION_REQUIRED');
  error(402, 'An active subscription is required.');
 }
 return { store: root.forOrganization(identity.active.id), user: identity.user, organization: identity.active };
}
export async function saveUpload(event: RequestEvent) {
 const { store, user } = await workspaceUser(event); requireAdmin(user);
 await store.rate(`upload:${user._id}`, 30, 60 * 60e3);
 const projectId = textInput(event.url.searchParams.get('projectId'), 'project', 24); await store.project(projectId);
 const name = sanitizeUploadName(event.url.searchParams.get('name'));
 const bytes = await readBoundedBody(event.request, MAX_UPLOAD, 'Files must be 100 MB or smaller', 'Choose a file');
 return storeUploadBytes(store, { projectId, name, bytes, createdBy: String(user._id) });
}
export async function readUpload(event: RequestEvent, withBytes = false) {
 const id = event.params.id || '';
 if (!/^[a-f0-9]{24}$/.test(id)) error(404, 'File not found');
 const token = event.url.searchParams.get('review');
 let context, reviewLabel: string | undefined;
 if (token) {
  const root = await getStore();
  const invite = /^[A-Za-z0-9_-]{43}$/.test(token) ? await root.invitation(token) : null;
  const page = uploadPageUrl(id);
  if (!invite || invite.kind !== 'review' || !invite.reviewPages?.includes(page)) error(410, 'This file review has expired or is not available.');
  reviewLabel = invite.fileLabels?.[id];
  context = { store: root.forOrganization(invite.organizationId), user: null, organization: null, projectId: invite.projectId };
 } else context = { ...await workspaceUser(event), projectId: null };
 const { store, user, organization, projectId } = context;
 const file = await store.db.collection('uploads').findOne({ ...store.scope, _id: oid(id), ...(token ? { projectId } : {}) }, { projection: withBytes ? {} : { bytes: 0 } });
 if (!file) error(404, 'File not found');
 return { store, file, token, user, organization, reviewLabel };
}

type ByteRange = { start: number; end: number };

function parseByteRange(header: string | null, size: number): ByteRange | 'invalid' | null {
 if (!header || !size) return null;
 const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
 if (!match) return null;
 const [, rawStart, rawEnd] = match;
 if (!rawStart && !rawEnd) return 'invalid';
 let start: number;
 let end: number;
 if (!rawStart) {
  const suffix = Number(rawEnd);
  if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid';
  start = Math.max(0, size - suffix);
  end = size - 1;
 } else {
  start = Number(rawStart);
  end = rawEnd ? Number(rawEnd) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return 'invalid';
  end = Math.min(end, size - 1);
 }
 return { start, end };
}

export async function streamUploadContent(
 request: Request,
 store: Store,
 file: Document,
 displayName?: string,
 extraHeaders?: Record<string, string>
): Promise<Response> {
 const head = request.method === 'HEAD';
 const filename = encodeURIComponent(displayName || file.name).replace(
  /['()*]/g,
  char => '%' + char.charCodeAt(0).toString(16).toUpperCase()
 );
 const size = Number(file.size);
 const baseHeaders: Record<string, string> = {
  ...extraHeaders,
  'Content-Type': file.type,
  'Accept-Ranges': 'bytes',
  'Content-Disposition': `inline; filename*=UTF-8''${filename}`,
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'X-Robots-Tag': 'noindex, nofollow'
 };

 const range = parseByteRange(request.headers.get('range'), size);
 if (range === 'invalid') {
  return new Response(null, {
   status: 416,
   headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` }
  });
 }

 const headers = range
  ? {
     ...baseHeaders,
     'Content-Length': String(range.end - range.start + 1),
     'Content-Range': `bytes ${range.start}-${range.end}/${size}`
    }
  : { ...baseHeaders, 'Content-Length': String(size) };
 const status = range ? 206 : 200;

 if (file.gridfsId) {
  const stored = await store.db.collection(UPLOAD_BUCKET + '.files').findOne(
   { _id: file.gridfsId, 'metadata.organizationId': store.organizationId },
   { projection: { _id: 1 } }
  );
  if (!stored) throw new Problem(404, 'File not found');
  if (head) return new Response(null, { status, headers });
  const bucket = new GridFSBucket(store.db, { bucketName: UPLOAD_BUCKET });
  const stream = range
   ? bucket.openDownloadStream(file.gridfsId, { start: range.start, end: range.end + 1 })
   : bucket.openDownloadStream(file.gridfsId);
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers });
 }

 if (!file.bytes) throw new Problem(404, 'File not found');
 if (file.bytes.r2Key) {
  try {
   if (head) {
    await checkAsset(file.bytes);
    return new Response(null, { status, headers });
   }
   const stream = await openAsset(file.bytes, range);
   return new Response(stream.transformToWebStream(), { status, headers });
  } catch {
   throw new Problem(503, 'File storage is unavailable');
  }
 }
 if (head) return new Response(null, { status, headers });
 const raw = new Uint8Array(file.bytes.buffer, file.bytes.buffer.byteOffset, file.bytes.length());
 const body = range ? raw.subarray(range.start, range.end + 1) : raw;
 return new Response(body, { status, headers });
}
