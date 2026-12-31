import { Binary, MongoError, ObjectId, type Db } from 'mongodb';
import { isDuplicateKey } from './mongo.js';
import { Problem, textInput } from './policy.js';
import {
 abortMultipartAsset,
 completeMultipartAsset,
 discardAsset,
 r2,
 readAssetRange,
 startMultipartAsset,
 uploadAssetPart,
 type R2Asset
} from './r2.js';
import { storageUsage, withStorage } from './storage.js';
import { withContentLock } from './storage-lock.js';
import { oid, uploadPageUrl, type Store } from './store.js';
import {
 MAX_UPLOAD,
 UPLOAD_BUCKET,
 hasSupportedUploadSignature,
 sanitizeUploadName,
 uploadTypeFromSource,
 type StoredUpload
} from './uploads.js';
import type { ByteSource } from './video-media.js';

// 5 MiB matches S3/R2's minimum multipart part size and divides cleanly into 20 x 256 KiB GridFS chunks.
export const UPLOAD_PART_SIZE = 5 * 1024 * 1024;
export const GRID_CHUNK_SIZE = 256 * 1024;
const SESSION_TTL_MS = 60 * 60_000;
const STALE_COMPLETING_MS = 15 * 60_000;
const MAX_OPEN_SESSIONS_PER_ORG = 8;

type PartRecord = {
 size: number;
 etag?: string;
};

type UploadSessionDoc = {
 _id: ObjectId;
 organizationId: string;
 projectId: string;
 userId: string;
 name: string;
 size: number;
 partSize: number;
 partCount: number;
 backend: 'r2' | 'gridfs';
 r2Key?: string;
 r2UploadId?: string;
 gridfsId?: ObjectId;
 gridChunkSize?: number;
 status: 'open' | 'completing' | 'aborting';
 parts: Record<string, PartRecord>;
 createdAt: Date;
 updatedAt: Date;
 expiresAt: Date;
};

function sessionsCollection(db: Db) {
 return db.collection<UploadSessionDoc>('uploadSessions');
}

function expectedPartSize(totalSize: number, partSize: number, partNumber: number, partCount: number): number {
 return partNumber < partCount ? partSize : totalSize - (partCount - 1) * partSize;
}

function r2ByteSource(asset: R2Asset): ByteSource {
 return {
  size: asset.size,
  async read(offset: number, length: number): Promise<Buffer> {
   if (offset < 0 || offset >= asset.size || length <= 0) return Buffer.alloc(0);
   const end = Math.min(asset.size - 1, offset + length - 1);
   return readAssetRange(asset, offset, end);
  }
 };
}

function gridfsByteSource(db: Db, gridfsId: ObjectId, size: number, chunkSize: number): ByteSource {
 const chunksCol = db.collection(UPLOAD_BUCKET + '.chunks');
 return {
  size,
  async read(offset: number, length: number): Promise<Buffer> {
   if (offset < 0 || offset >= size || length <= 0) return Buffer.alloc(0);
   const end = Math.min(size, offset + length);
   const firstN = Math.floor(offset / chunkSize);
   const lastN = Math.floor((end - 1) / chunkSize);
   const docs = await chunksCol
    .find({ files_id: gridfsId, n: { $gte: firstN, $lte: lastN } }, { projection: { n: 1, data: 1 } })
    .sort({ n: 1 })
    .toArray();
   const byN = new Map<number, Buffer>();
   for (const doc of docs) {
    const raw = doc.data instanceof Binary ? Buffer.from(doc.data.value()) : Buffer.from(doc.data);
    byN.set(doc.n, raw);
   }
   const out: Buffer[] = [];
   let copied = 0;
   for (let n = firstN; n <= lastN; n++) {
    const chunk = byN.get(n);
    if (!chunk) throw new Problem(400, 'Upload data is incomplete.');
    const chunkStart = n * chunkSize;
    const sliceStart = Math.max(0, offset - chunkStart);
    const sliceEnd = Math.min(chunk.length, end - chunkStart);
    if (sliceEnd > sliceStart) {
     out.push(chunk.subarray(sliceStart, sliceEnd));
     copied += sliceEnd - sliceStart;
    }
   }
   return Buffer.concat(out, copied);
  }
 };
}

async function cleanupStagedSession(db: Db, session: UploadSessionDoc, mayHaveCompletedR2 = false) {
 if (session.backend === 'r2' && session.r2Key) {
  if (session.r2UploadId) {
   await abortMultipartAsset(session.r2Key, session.r2UploadId);
  }
  if (mayHaveCompletedR2) {
   const live = await db.collection('uploads').findOne(
    { organizationId: session.organizationId, 'bytes.r2Key': session.r2Key },
    { projection: { _id: 1 } }
   );
   if (!live) {
    await discardAsset({ r2Key: session.r2Key, size: session.size });
   }
  }
 } else if (session.backend === 'gridfs' && session.gridfsId) {
  const [liveUpload, liveFile] = await Promise.all([
   db.collection('uploads').findOne({ $or: [{ gridfsId: session.gridfsId }, { retiredGridfsId: session.gridfsId }] }, { projection: { _id: 1 } }),
   db.collection(UPLOAD_BUCKET + '.files').findOne({ _id: session.gridfsId }, { projection: { _id: 1 } })
  ]);
  if (!liveUpload && !liveFile) {
   await db.collection(UPLOAD_BUCKET + '.chunks').deleteMany({ files_id: session.gridfsId }).catch(() => {});
  }
 }
}

export async function reapExpiredUploadSessions(db: Db, organizationId?: string) {
 const sessions = sessionsCollection(db);
 const now = new Date();
 const staleBefore = new Date(now.getTime() - STALE_COMPLETING_MS);
 const baseScope = organizationId ? { organizationId } : {};
 for (let i = 0; i < 25; i++) {
  const session = await sessions.findOneAndUpdate(
   {
    ...baseScope,
    $or: [
     { status: 'open', expiresAt: { $lte: now } },
     { status: 'completing', updatedAt: { $lte: staleBefore } }
    ]
   },
   { $set: { status: 'aborting', updatedAt: now } }
  );
  if (!session) break;
  try {
   await cleanupStagedSession(db, session, session.status === 'completing');
  } finally {
   await sessions.deleteOne({ _id: session._id }).catch(() => {});
  }
 }
}

export async function abortSessionsForScope(db: Db, filter: Record<string, unknown>) {
 const sessions = sessionsCollection(db);
 const docs = await sessions.find(filter).toArray();
 for (const doc of docs) {
  await cleanupStagedSession(db, doc, doc.status === 'completing').catch(() => {});
 }
 if (docs.length) {
  await sessions.deleteMany({ _id: { $in: docs.map(doc => doc._id) } });
 }
}

export async function createUploadSession(
 store: Store,
 options: { projectId: unknown; name: unknown; size: unknown; userId: string }
) {
 const projectId = textInput(options.projectId, 'project', 24);
 await store.project(projectId);
 const name = sanitizeUploadName(options.name);
 const size = typeof options.size === 'number' ? options.size : Number(options.size);
 if (!Number.isSafeInteger(size) || size <= 0) throw new Problem(400, 'Choose a file');
 if (size > MAX_UPLOAD) throw new Problem(413, 'Files must be 100 MB or smaller');

 const { usedBytes, limitBytes } = await storageUsage(store);
 if (limitBytes !== null && usedBytes + size > limitBytes) {
  throw new Problem(409, 'This file would exceed your organization’s storage limit. Contact an organization admin.', 'STORAGE_LIMIT_EXCEEDED');
 }

 const sessions = sessionsCollection(store.db);
 const now = new Date();
 let openCount = await sessions.countDocuments({ organizationId: store.organizationId, status: { $in: ['open', 'completing'] }, expiresAt: { $gt: now } });
 if (openCount >= MAX_OPEN_SESSIONS_PER_ORG) {
  await reapExpiredUploadSessions(store.db, store.organizationId);
  openCount = await sessions.countDocuments({ organizationId: store.organizationId, status: { $in: ['open', 'completing'] }, expiresAt: { $gt: now } });
  if (openCount >= MAX_OPEN_SESSIONS_PER_ORG) {
   throw new Problem(429, 'Too many uploads are already in progress. Try again shortly.');
  }
 }

 const partSize = UPLOAD_PART_SIZE;
 const partCount = Math.ceil(size / partSize);
 const sessionId = new ObjectId();
 const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);

 let backendFields: Pick<UploadSessionDoc, 'backend' | 'r2Key' | 'r2UploadId' | 'gridfsId' | 'gridChunkSize'>;
 if (r2()) {
  const { r2Key, uploadId } = await startMultipartAsset(store.organizationId + '/uploads');
  backendFields = { backend: 'r2', r2Key, r2UploadId: uploadId };
 } else {
  const gridfsId = new ObjectId();
  await store.db.collection(UPLOAD_BUCKET + '.chunks').createIndex({ files_id: 1, n: 1 }, { unique: true });
  backendFields = { backend: 'gridfs', gridfsId, gridChunkSize: GRID_CHUNK_SIZE };
 }

 const doc: UploadSessionDoc = {
  _id: sessionId,
  organizationId: store.organizationId,
  projectId,
  userId: options.userId,
  name,
  size,
  partSize,
  partCount,
  ...backendFields,
  status: 'open',
  parts: {},
  createdAt: now,
  updatedAt: now,
  expiresAt
 };

 try {
  await sessions.insertOne(doc);
 } catch (cause) {
  await cleanupStagedSession(store.db, doc);
  throw cause;
 }

 return { id: String(sessionId), partSize, partCount };
}

export async function uploadSessionPart(
 store: Store,
 options: { sessionId: string; userId: string; partNumber: number; bytes: Buffer }
) {
 const sessionOid = oid(options.sessionId);
 const sessions = sessionsCollection(store.db);
 const now = new Date();
 const session = await sessions.findOne({
  ...store.scope,
  _id: sessionOid,
  userId: options.userId,
  status: 'open',
  expiresAt: { $gt: now }
 });
 if (!session) throw new Problem(404, 'Upload session not found or expired');

 const { partNumber, bytes } = options;
 if (!Number.isSafeInteger(partNumber) || partNumber < 1 || partNumber > session.partCount) {
  throw new Problem(400, 'Invalid upload part number');
 }
 const expected = expectedPartSize(session.size, session.partSize, partNumber, session.partCount);
 if (bytes.length !== expected) {
  throw new Problem(400, 'Upload part size does not match expected length');
 }
 if (partNumber === 1 && !hasSupportedUploadSignature(bytes)) {
  throw new Problem(400, 'Choose a PNG, JPEG, GIF, WebP image, PDF, or MP4, WebM, or MOV video.');
 }

 let record: PartRecord;
 if (session.backend === 'r2') {
  if (!session.r2Key || !session.r2UploadId) throw new Problem(503, 'Upload storage is unavailable');
  const { etag } = await uploadAssetPart(session.r2Key, session.r2UploadId, partNumber, bytes);
  record = { size: bytes.length, etag };
 } else {
  const gridfsId = session.gridfsId;
  const gridChunkSize = session.gridChunkSize || GRID_CHUNK_SIZE;
  if (!gridfsId) throw new Problem(503, 'Upload storage is unavailable');
  const baseN = (partNumber - 1) * Math.floor(session.partSize / gridChunkSize);
  const ops = [];
  for (let offset = 0, i = 0; offset < bytes.length; offset += gridChunkSize, i++) {
   const slice = bytes.subarray(offset, Math.min(bytes.length, offset + gridChunkSize));
   const n = baseN + i;
   ops.push({
    replaceOne: {
     filter: { files_id: gridfsId, n },
     replacement: { files_id: gridfsId, n, data: new Binary(slice) },
     upsert: true
    }
   });
  }
  if (ops.length) {
   await store.db.collection(UPLOAD_BUCKET + '.chunks').bulkWrite(ops, { ordered: true });
  }
  record = { size: bytes.length };
 }

 const updated = await sessions.updateOne(
  { ...store.scope, _id: sessionOid, userId: options.userId, status: 'open' },
  {
   $set: {
    ['parts.' + partNumber]: record,
    updatedAt: new Date(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS)
   }
  }
 );
 if (!updated.matchedCount) {
  throw new Problem(409, 'Upload session is no longer open');
 }
 return { part: partNumber, size: bytes.length };
}

export async function completeUploadSession(
 store: Store,
 options: { sessionId: string; userId: string }
): Promise<StoredUpload> {
 const sessionOid = oid(options.sessionId);
 const sessions = sessionsCollection(store.db);
 const now = new Date();
 const session = await sessions.findOneAndUpdate(
  { ...store.scope, _id: sessionOid, userId: options.userId, status: 'open', expiresAt: { $gt: now } },
  { $set: { status: 'completing', updatedAt: now } },
  { returnDocument: 'after' }
 );
 if (!session) throw new Problem(404, 'Upload session not found or expired');

 const orderedParts: { partNumber: number; size: number; etag?: string }[] = [];
 let totalBytes = 0;
 for (let partNumber = 1; partNumber <= session.partCount; partNumber++) {
  const part = session.parts?.[String(partNumber)];
  const expected = expectedPartSize(session.size, session.partSize, partNumber, session.partCount);
  if (!part || part.size !== expected || (session.backend === 'r2' && !part.etag)) {
   await sessions.updateOne(
    { _id: session._id, status: 'completing' },
    { $set: { status: 'open', updatedAt: new Date() } }
   );
   throw new Problem(400, 'Upload is incomplete. Please try again.');
  }
  orderedParts.push({ partNumber, size: part.size, etag: part.etag });
  totalBytes += part.size;
 }
 if (totalBytes !== session.size) {
  await sessions.updateOne(
   { _id: session._id, status: 'completing' },
   { $set: { status: 'open', updatedAt: new Date() } }
  );
  throw new Problem(400, 'Upload size mismatch. Please try again.');
 }

 if (session.backend === 'r2') {
  if (!session.r2Key || !session.r2UploadId) {
   await sessions.deleteOne({ _id: session._id }).catch(() => {});
   throw new Problem(503, 'Upload storage is unavailable');
  }
  let asset: R2Asset;
  try {
   asset = await completeMultipartAsset(
    session.r2Key,
    session.r2UploadId,
    orderedParts.map(p => ({ partNumber: p.partNumber, etag: p.etag! })),
    session.size
   );
  } catch (cause) {
   await abortMultipartAsset(session.r2Key, session.r2UploadId);
   await sessions.deleteOne({ _id: session._id }).catch(() => {});
   throw cause;
  }

  let type: string;
  try {
   type = await uploadTypeFromSource(r2ByteSource(asset));
  } catch (cause) {
   await discardAsset(asset);
   await sessions.deleteOne({ _id: session._id }).catch(() => {});
   throw cause;
  }

  const base = {
   ...store.scope,
   projectId: session.projectId,
   name: session.name,
   type,
   size: session.size,
   createdBy: options.userId,
   createdAt: new Date()
  };

  let metadataWriteStarted = false;
  try {
   const saved = await withContentLock(store, false, async () => {
    await store.project(session.projectId);
    return withStorage<StoredUpload>(store, session.size, async () => {
     metadataWriteStarted = true;
     const inserted = await store.db.collection('uploads').insertOne({ ...base, bytes: asset });
     const id = String(inserted.insertedId);
     return { id, name: session.name, type, size: session.size, page: uploadPageUrl(id) };
    });
   });
   await sessions.deleteOne({ _id: session._id }).catch(() => {});
   return saved;
  } catch (cause) {
   if (!metadataWriteStarted || !(cause instanceof MongoError) || isDuplicateKey(cause)) {
    await discardAsset(asset);
    await sessions.deleteOne({ _id: session._id }).catch(() => {});
   } else {
    // Ambiguous MongoError during uploads.insertOne may have committed the reference; preserve R2 object.
    await sessions.deleteOne({ _id: session._id }).catch(() => {});
   }
   throw cause;
  }
 }

 // GridFS backend: chunks are already staged in uploadFiles.chunks.
 const gridfsId = session.gridfsId;
 const gridChunkSize = session.gridChunkSize || GRID_CHUNK_SIZE;
 if (!gridfsId) {
  await sessions.deleteOne({ _id: session._id }).catch(() => {});
  throw new Problem(503, 'Upload storage is unavailable');
 }

 const expectedChunks = Math.ceil(session.size / gridChunkSize);
 const actualChunks = await store.db.collection(UPLOAD_BUCKET + '.chunks').countDocuments({ files_id: gridfsId });
 if (actualChunks !== expectedChunks) {
  await cleanupStagedSession(store.db, session);
  await sessions.deleteOne({ _id: session._id }).catch(() => {});
  throw new Problem(400, 'Upload data is incomplete. Please try again.');
 }

 let type: string;
 try {
  type = await uploadTypeFromSource(gridfsByteSource(store.db, gridfsId, session.size, gridChunkSize));
 } catch (cause) {
  await cleanupStagedSession(store.db, session);
  await sessions.deleteOne({ _id: session._id }).catch(() => {});
  throw cause;
 }

 const base = {
  ...store.scope,
  projectId: session.projectId,
  name: session.name,
  type,
  size: session.size,
  createdBy: options.userId,
  createdAt: new Date()
 };

 let metadataWriteStarted = false;
 try {
  const saved = await withContentLock(store, false, async () => {
   await store.project(session.projectId);
   return withStorage<StoredUpload>(store, session.size, async () => {
    metadataWriteStarted = true;
    await store.db.collection(UPLOAD_BUCKET + '.files').insertOne({
     _id: gridfsId,
     length: session.size,
     chunkSize: gridChunkSize,
     uploadDate: new Date(),
     filename: session.name,
     metadata: { organizationId: store.organizationId }
    });
    await store.db.collection('uploads').insertOne({ ...base, _id: gridfsId, gridfsId });
    const id = String(gridfsId);
    return { id, name: session.name, type, size: session.size, page: uploadPageUrl(id) };
   });
  });
  await sessions.deleteOne({ _id: session._id }).catch(() => {});
  return saved;
 } catch (cause) {
  if (!metadataWriteStarted) {
   await store.db.collection(UPLOAD_BUCKET + '.chunks').deleteMany({ files_id: gridfsId }).catch(() => {});
  } else if (!(cause instanceof MongoError) || isDuplicateKey(cause)) {
   await store.db.collection('uploads').deleteOne({ ...store.scope, _id: gridfsId });
   await store.db.collection(UPLOAD_BUCKET + '.files').deleteOne({ _id: gridfsId });
   await store.db.collection(UPLOAD_BUCKET + '.chunks').deleteMany({ files_id: gridfsId });
  }
  await sessions.deleteOne({ _id: session._id }).catch(() => {});
  throw cause;
 }
}

export async function abortUploadSession(
 store: Store,
 options: { sessionId: string; userId: string }
) {
 const sessionOid = oid(options.sessionId);
 const sessions = sessionsCollection(store.db);
 const session = await sessions.findOneAndUpdate(
  { ...store.scope, _id: sessionOid, userId: options.userId, status: 'open' },
  { $set: { status: 'aborting', updatedAt: new Date() } }
 );
 if (!session) return { aborted: false };
 try {
  await cleanupStagedSession(store.db, session);
 } finally {
  await sessions.deleteOne({ _id: session._id }).catch(() => {});
 }
 return { aborted: true };
}
