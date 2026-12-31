import { Binary, ObjectId, type Db, type Document } from 'mongodb';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { r2, type Asset } from './r2.js';

export type Removal = {
 collection: 'reports' | 'screenshotHistory' | 'uploads' | 'commentImages' | 'settings' | 'avatars';
 field: string;
 source: string;
 key?: string;
 grid?: string;
};
type Job = Removal & { organizationId: string; due: Date; attempts: number };

// Save a durable intent before detaching any pointer. A crash before the
// detach must never make a live file eligible for deletion.
export async function stageRemovals(db: Db, organizationId: string, files: Removal[]) {
 const due = new Date(Date.now() + 10 * 60_000);
 const jobs = files.filter(f => f.key || f.grid).map(({ collection, field, source, key, grid }) =>
  ({ collection, field, source, key, grid, due, organizationId, attempts: 0 }));
 if (!jobs.length) return [];
 const result = await db.collection<Job>('storageRemovals').insertMany(jobs);
 return Object.values(result.insertedIds);
}

async function remove(db: Db, job: Job) {
 const { collection, source, field, organizationId, key, grid } = job;
 const filter = collection === 'settings' ? { _id: source }
  : collection === 'avatars' ? { _id: new ObjectId(source) } : { _id: new ObjectId(source), organizationId };
 if (key) {
  const live = await db.collection<Document & { _id: string | ObjectId }>(collection)
   .findOne({ ...filter, [field + '.r2Key']: key }, { projection: { _id: 1 } });
  if (live) return;
  // A screenshot can also have been published to the version history.
  if (collection === 'reports' || collection === 'screenshotHistory') {
   const other = collection === 'reports' ? 'screenshotHistory' : 'reports';
   if (await db.collection(other).findOne({ organizationId, 'screenshot.r2Key': key }, { projection: { _id: 1 } })) return;
  }
  const storage = r2();
  if (!storage) throw new Error('R2 is not configured');
  await storage.client.send(new DeleteObjectCommand({ Bucket: storage.bucket, Key: key }));
 }
 if (grid) {
  const _id = new ObjectId(grid);
  if (await db.collection('uploads').findOne({ $or: [{ gridfsId: _id }, { retiredGridfsId: _id }] }, { projection: { _id: 1 } })) return;
  const files = db.collection('uploadFiles.files');
  const file = await files.findOne({ _id });
  if (file && file.metadata?.organizationId !== organizationId) throw new Error('GridFS owner mismatch');
  await files.deleteOne({ _id, 'metadata.organizationId': organizationId });
  await db.collection('uploadFiles.chunks').deleteMany({ files_id: _id });
 }
}

export async function drainRemovals(db: Db, ids?: ObjectId[]) {
 const queue = db.collection<Job>('storageRemovals');
 const filter = ids ? { _id: { $in: ids } } : {};
 let failed = 0;
 for (let i = 0; i < 50; i++) {
  const job = await queue.findOneAndUpdate({ ...filter, due: { $lte: new Date() } },
   { $set: { due: new Date(Date.now() + 120_000) } }, { sort: { due: 1 } });
  if (!job) break;
  try {
   await remove(db, job);
   await queue.deleteOne({ _id: job._id });
  } catch {
   failed++;
   await queue.updateOne({ _id: job._id }, {
    $inc: { attempts: 1 }, $set: { due: new Date(Date.now() + Math.min(3600, 30 * 2 ** job.attempts) * 1000) }
   });
  }
 }
 return failed;
}

// Profile and branding changes already detached the old pointer. Preserve
// the completed change even if object storage is temporarily unavailable.
export async function removeReplaced(db: Db, organizationId: string, collection: 'avatars' | 'settings',
 source: string, field: string, asset?: Asset) {
 if (!asset || asset instanceof Binary) return;
 try {
  const { insertedId } = await db.collection<Job>('storageRemovals').insertOne({
   collection, organizationId, source, field, key: asset.r2Key, due: new Date(), attempts: 0
  });
  await drainRemovals(db, [insertedId]);
 } catch {
  console.error('Could not process replaced image');
 }
}

export function startRemovalWorker(db: Db, onTick?: (db: Db) => Promise<void>) {
 let stopped = false, timer: ReturnType<typeof setTimeout>;
 async function run() {
  try {
   await drainRemovals(db);
   await onTick?.(db);
  }
  catch { console.error('Could not process pending storage deletions'); }
  if (!stopped) timer = setTimeout(run, 15_000).unref();
 }
 void run();
 return () => { stopped = true; clearTimeout(timer); };
}
