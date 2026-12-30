import { randomUUID } from 'node:crypto';
import type { Db } from 'mongodb';
import { isDuplicateKey, retryUpsert } from './mongo.js';
import { Problem } from './policy.js';

type Workspace = { db: Db; organizationId: string };
type Lock = { _id: string; cleanup?: string; writers: { id: string; until: Date }[]; until?: Date };

// Standalone Mongo has no multi-document transactions. Normal content edits can
// overlap each other, but not the final reference scan and deletion of a cleanup.
export async function withContentLock<T>(workspace: Workspace, exclusive: boolean, task: () => Promise<T>) {
 const locks = workspace.db.collection<Lock>('contentLocks');
 const _id = workspace.organizationId, id = randomUUID(), now = new Date();
 const until = new Date(+now + 10 * 60_000);
 const idle = { _id, $or: [{ cleanup: { $exists: false } }, { until: { $lte: now } }] };
 try {
  if (exclusive) {
   await locks.updateOne({ ...idle, 'writers.until': { $not: { $gt: now } } },
    { $set: { cleanup: id, until, writers: [] } }, { upsert: true });
  } else {
   // Two initial writers may race to create the document.
   await retryUpsert(() => locks.findOneAndUpdate(idle,
    { $push: { writers: { id, until } } }, { upsert: true, projection: { _id: 1 } }));
  }
 } catch (error) {
  if (!isDuplicateKey(error)) throw error;
  throw new Problem(409, 'Storage is being updated. Try again in a moment.');
 }
 // Large organizations can take longer than one lease to clear.
 const heartbeat = exclusive ? setInterval(() => {
  void locks.updateOne({ _id, cleanup: id }, { $set: { until: new Date(Date.now() + 10 * 60_000) } })
   .catch(() => console.error('Could not renew storage cleanup lock'));
 }, 60_000).unref() : undefined;
 try { return await task(); }
 finally {
  clearInterval(heartbeat);
  if (exclusive) await locks.updateOne({ _id, cleanup: id }, { $unset: { cleanup: '', until: '' } });
  else await locks.updateOne({ _id }, { $pull: { writers: { id } } });
 }
}

export function contentWrite<T extends Workspace, A extends unknown[], R>(method: (this: T, ...args: A) => Promise<R>) {
 return function(this: T, ...args: A) {
  return withContentLock(this, false, () => method.apply(this, args));
 };
}
