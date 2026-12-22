import { randomUUID } from 'node:crypto';
import { MongoError, type Db } from 'mongodb';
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

// Count the bytes kept in Mongo, including versions that are no longer current.
// References to existing uploads add no bytes.
async function measure({ db, organizationId }: Workspace) {
 async function sum(collection: string, field: string) {
  const total = await db.collection(collection).aggregate<{ bytes: number }>([
   { $match: { organizationId, [field]: { $type: 'binData' } } },
   { $group: { _id: null, bytes: { $sum: { $binarySize: '$' + field } } } }
  ]).next();
  return total?.bytes ?? 0;
 }
 const gridfs = db.collection('uploadFiles.files').aggregate<{ bytes: number }>([
  { $match: { 'metadata.organizationId': organizationId, length: { $type: 'number' } } },
  { $group: { _id: null, bytes: { $sum: '$length' } } }
 ]).next().then(total => total?.bytes ?? 0);
 const sizes = await Promise.all([
  sum('uploads', 'bytes'), gridfs, sum('commentImages', 'bytes'),
  sum('reports', 'screenshot'), sum('screenshotHistory', 'screenshot')
 ]);
 return sizes.reduce((a, b) => a + b, 0);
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
