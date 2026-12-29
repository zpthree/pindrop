import { withContentLock } from './storage-lock';
import { readRasterImage } from './raster-images.js';
import { r2, withAsset } from './r2.js';
import { GridFSBucket, ObjectId } from 'mongodb';
import { finished } from 'node:stream/promises';
import { error, redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import { getStore } from './db';
import { readBoundedBody } from './asset-http';
import { withStorage } from './storage';
import { Problem, textInput, requireAdmin } from './policy';
import { oid, uploadPageUrl } from './store';
export { uploadPageUrl };
export const UPLOAD_BUCKET = 'uploadFiles';
export const MAX_UPLOAD = 100 * 1024 * 1024;
export const INLINE_UPLOAD_LIMIT = 10 * 1024 * 1024;

export function uploadType(bytes: Buffer) {
 const image = readRasterImage(bytes, 20000, 64_000_000);
 if (image) return image.type;
 if (bytes.subarray(0, 5).toString() === '%PDF-' && bytes.subarray(-1024).includes(Buffer.from('%%EOF'))) return 'application/pdf';
 throw new Problem(400, 'Choose a PNG, JPEG, GIF, WebP image or PDF.');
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
 const name = textInput(event.url.searchParams.get('name'), 'filename', 200).replace(/[\x00-\x1f\x7f]/g, '').trim();
 if (!name.trim()) throw new Problem(400, 'Invalid filename');
 const bytes = await readBoundedBody(event.request, MAX_UPLOAD, 'Files must be 100 MB or smaller', 'Choose a file');
 const size = bytes.length, type = uploadType(bytes);
 const base = { ...store.scope, projectId, name, type, size, createdBy: String(user._id), createdAt: new Date() };
 const id = await withContentLock(store, false, async () => {
  await store.project(projectId);
  return withStorage(store, size, async () => {
   if (r2() || size <= INLINE_UPLOAD_LIMIT) {
    return withAsset(store.organizationId + '/uploads', type, bytes, async asset => {
     const result = await store.db.collection('uploads').insertOne({ ...base, bytes: asset });
     return String(result.insertedId);
    });
   }
   const fileId = new ObjectId();
   const bucket = new GridFSBucket(store.db, { bucketName: UPLOAD_BUCKET });
   try {
    const stream = bucket.openUploadStreamWithId(fileId, name, {
     metadata: { organizationId: store.organizationId }
    });
    const done = finished(stream);
    stream.end(bytes);
    await done;
    await store.db.collection('uploads').insertOne({ ...base, _id: fileId, gridfsId: fileId });
    return String(fileId);
   } catch (cause) {
    await bucket.delete(fileId).catch(() =>
     store.db.collection(UPLOAD_BUCKET + '.chunks').deleteMany({ files_id: fileId }).catch(() => {})
    );
    throw cause;
   }
  });
 });
 return { id, name, type, size, page: uploadPageUrl(id) };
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
