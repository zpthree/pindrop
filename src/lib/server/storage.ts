import { randomUUID } from 'node:crypto';
import { MongoError, type Db, type Document } from 'mongodb';
import type { Store } from './store.js';
import type { StorageUsage } from '../billing.js';
import { loadBillingAdapter } from './billing-adapter.js';
import { isDuplicateKey, retryUpsert } from './mongo.js';
import { Problem } from './policy.js';

type Workspace = { db: Db; organizationId: string };
type Counter = {
 _id: string;
 usedBytes: number;
 pending: number;
 reservations: string[];
 revision: number;
 updatedAt: Date;
};

function counters(db: Db) {
 return db.collection<Counter>('organizationStorage');
}

type Amount = { count: number; bytes: number };
const empty = (): Amount => ({ count: 0, bytes: 0 });
function sum(...items: Amount[]) {
 return items.reduce((total, item) => ({ count: total.count + item.count, bytes: total.bytes + item.bytes }), empty());
}

// Count each stored version once, regardless of how many places reference it.
// No object listing or remote reads are needed to measure R2 assets.
function assetBytes(field: string) {
 return { $cond: [
  { $eq: [{ $type: '$' + field }, 'binData'] },
  { $binarySize: '$' + field }, { $ifNull: ['$' + field + '.size', 0] }
 ] };
}

async function aggregate(db: Db, collection: string, match: Document, bytes: Document, exclude?: string): Promise<Amount> {
 const result = await db.collection(collection).aggregate<Amount>([
  { $match: match },
  ...(exclude ? [{ $unset: exclude }] : []),
  { $group: { _id: null, count: { $sum: 1 }, bytes: { $sum: bytes } } },
  { $unset: '_id' }
 ]).next();
 return result ?? empty();
}

async function assets({ db, organizationId }: Workspace) {
 const binary = (collection: string, field: string) => aggregate(db, collection,
  { organizationId, [field]: { $type: ['binData', 'object'] } }, assetBytes(field));
 const [files, large, comments, screenshots, history] = await Promise.all([
  db.collection('uploads').aggregate<Amount & { _id: string }>([
   { $match: { organizationId, bytes: { $type: ['binData', 'object'] } } },
   { $group: { _id: '$type', count: { $sum: 1 }, bytes: { $sum: assetBytes('bytes') } } }
  ]).toArray(),
  db.collection('uploadFiles.files').aggregate<Amount & { _id: string }>([
   { $match: { 'metadata.organizationId': organizationId, length: { $type: 'number' } } },
   { $lookup: { from: 'uploads', localField: '_id', foreignField: '_id', as: 'upload',
    pipeline: [{ $match: { organizationId } }, { $project: { type: 1, retiredGridfsId: 1 } }] } },
   // A migrated upload is already counted above, even if cleanup was interrupted.
   { $match: { 'upload.retiredGridfsId': { $exists: false } } },
   { $group: { _id: { $first: '$upload.type' }, count: { $sum: 1 }, bytes: { $sum: '$length' } } }
  ]).toArray(),
  binary('commentImages', 'bytes'), binary('reports', 'screenshot'), binary('screenshotHistory', 'screenshot')
 ]);
 const uploads = { images: empty(), pdfs: empty(), videos: empty(), other: empty() };
 for (const file of [...files, ...large]) {
  const group = file._id === 'application/pdf'
   ? 'pdfs'
   : file._id?.startsWith('image/')
     ? 'images'
     : file._id?.startsWith('video/')
       ? 'videos'
       : 'other';
  uploads[group] = sum(uploads[group], file);
 }
 return { ...uploads, comments, screenshots, history };
}

async function measure(workspace: Workspace) {
 return sum(...Object.values(await assets(workspace))).bytes;
}

export async function storageBreakdown(store: Store) {
 const { db, scope } = store;
 const records = (collection: string, exclude?: string) => aggregate(db, collection, scope, { $bsonSize: '$$ROOT' }, exclude);
 const avatars = async () => {
  const emails = await store.memberEmails();
  const ids = await db.collection('users').distinct('_id', { email: { $in: emails }, guest: { $ne: true } });
  return aggregate(db, 'avatars', { _id: { $in: ids } }, assetBytes('bytes'));
 };
 const branding = (kind: string) => aggregate(db, 'settings',
  { _id: store.brandingId, [kind + '.bytes']: { $exists: true } }, assetBytes(kind + '.bytes'));
 const [quota, media, issues, proofs, projects, comments, proofComments, events, proofEvents, pictures, logo, favicon] =
  await Promise.all([
   storageUsage(store), assets(store), records('reports', 'screenshot'), records('proofs'), records('projects'),
   records('comments'), records('proofComments'), records('reportActivity'), records('proofActivity'),
   avatars(), branding('logo'), branding('favicon')
  ]);
 const content = { issues, proofs, projects, comments: sum(comments, proofComments), activity: sum(events, proofEvents),
  avatars: pictures, branding: sum(logo, favicon) };
 const mediaBytes = sum(...Object.values(media)).bytes;
 const contentBytes = sum(...Object.values(content)).bytes;
 return { quota, media, content, mediaBytes, contentBytes, totalBytes: mediaBytes + contentBytes };
}

async function counter(workspace: Workspace): Promise<Counter> {
 const { db, organizationId: _id } = workspace;
 const collection = counters(db);
 const record = await collection.findOne({ _id });
 if (!record) {
  // No write can reserve space until the first reader finishes counting legacy data.
  const usedBytes = await measure(workspace);
  return (await retryUpsert(() => collection.findOneAndUpdate({ _id }, { $setOnInsert: {
   usedBytes, pending: 0, reservations: [], revision: 0, updatedAt: new Date()
  } }, { upsert: true, returnDocument: 'after' })))!;
 }
 if (!record.pending || record.updatedAt.getTime() > Date.now() - 5 * 60_000) return record;

 // A worker may have stopped between reserving space and finishing its write.
 // Reconcile only after an idle period and discard a scan raced by another write.
 const usedBytes = await measure(workspace);
 return await collection.findOneAndUpdate({ _id, revision: record.revision }, {
  $set: { usedBytes, pending: 0, reservations: [] }, $inc: { revision: 1 }, $currentDate: { updatedAt: true }
 }, { returnDocument: 'after' }) ?? counter(workspace);
}

export async function storageUsage(workspace: Workspace): Promise<StorageUsage> {
 const { db, organizationId } = workspace;
 const adapter = await loadBillingAdapter();
 const [{ usedBytes }, allowance] = await Promise.all([
  counter(workspace),
  adapter.storageAllowance(db, organizationId)
 ]);
 return { usedBytes, limitBytes: allowance.limitBytes, planName: allowance.planName };
}

// Reserve in a single conditional update so independent app instances cannot
// spend the last bytes twice, even on standalone MongoDB. A null result means
// that the caller lost an optimistic update and didn't store the new bytes.
export async function withStorage<T>(workspace: Workspace, bytes: number, write: () => Promise<T>): Promise<T> {
 if (!bytes) return write();
 const { limitBytes } = await storageUsage(workspace);
 const collection = counters(workspace.db);
 const _id = workspace.organizationId;
 const reservationId = randomUUID();
 const reserved = await collection.updateOne({
  _id, ...(limitBytes === null ? {} : { usedBytes: { $lte: limitBytes - bytes } })
 }, { $push: { reservations: reservationId }, $inc: { usedBytes: bytes, pending: 1, revision: 1 }, $currentDate: { updatedAt: true } });
 if (!reserved.matchedCount) {
  throw new Problem(409, 'This file would exceed your organization’s storage limit. Contact an organization admin.', 'STORAGE_LIMIT_EXCEEDED');
 }
 async function settle(saved: boolean) {
  await collection.updateOne({ _id, reservations: reservationId }, {
   $pull: { reservations: reservationId },
   $inc: { usedBytes: saved ? 0 : -bytes, pending: -1, revision: 1 }, $currentDate: { updatedAt: true }
  });
 }
 let result: T;
 try {
  result = await write();
 } catch (error) {
  // A database error can arrive after an insert was persisted (including
  // during proof validation). Keep ambiguous reservations for reconciliation.
  if (!(error instanceof MongoError) || isDuplicateKey(error)) await settle(false);
  throw error;
 }
 await settle(result !== null);
 return result;
}

// Called under the exclusive content lock, after the logical references have
// changed. A retry also corrects counters left by interrupted upload requests.
export async function recountStorage(workspace: Workspace) {
 const usedBytes = await measure(workspace);
 await counters(workspace.db).updateOne({ _id: workspace.organizationId }, {
  $set: { usedBytes, pending: 0, reservations: [], updatedAt: new Date() },
  $inc: { revision: 1 }
 }, { upsert: true });
}
