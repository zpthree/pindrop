// Offline migration, also runnable inside the production image without tsx.
import { existsSync } from 'node:fs';
import { buffer } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import { Binary, type Db, GridFSBucket, MongoClient } from 'mongodb';
import { r2, readAsset, withAsset } from './r2.ts';

const sources = [
 ['uploads', 'bytes'], ['commentImages', 'bytes'], ['reports', 'screenshot'],
 ['screenshotHistory', 'screenshot'], ['avatars', 'bytes'],
 ['settings', 'logo.bytes'], ['settings', 'favicon.bytes']
] as const;

export async function migrateR2(db: Db, apply: boolean) {
 if (!r2()) throw new Error('Configure R2 before migrating');
 const uploads = db.collection('uploads');
 const bucket = new GridFSBucket(db, { bucketName: 'uploadFiles' });
 let count = 0;
 for (const [name, field] of sources) {
  const collection = db.collection(name);
  const query = { [field]: { $type: 'binData' } };
  if (!apply) {
   count += await collection.countDocuments(query);
   continue;
  }
  for await (const doc of collection.find(query)) {
   const owner = name === 'settings' ? doc[field.split('.')[0]] : doc;
   const original: Binary = field === 'screenshot' ? doc.screenshot : owner.bytes;
   const body = Buffer.from(original.value());
   const type = field === 'screenshot' ? 'image/png' : owner.type;
   const prefix = name === 'avatars' ? 'avatars/' + doc._id : name === 'settings' ? 'branding/' + doc._id : doc.organizationId + '/' + name;
   await withAsset(prefix, type, body, async asset => {
    if (!(await readAsset(asset)).equals(body)) throw new Error('R2 verification failed');
    const result = await collection.updateOne({ _id: doc._id, [field]: original }, { $set: { [field]: asset } });
    if (!result.matchedCount) throw new Error('Asset changed during migration. Stop all writers and retry.');
   });
   count++;
  }
 }

 const files = db.collection('uploadFiles.files');
 const legacy = { $or: [{ gridfsId: { $exists: true } }, { retiredGridfsId: { $exists: true } }] };
 if (!apply) return count + await uploads.countDocuments(legacy);
 for await (const file of uploads.find(legacy)) {
  const gridfsId = file.gridfsId ?? file.retiredGridfsId;
  const source = await files.findOne({ _id: gridfsId });
  if (source && (source.metadata?.organizationId !== file.organizationId || source.length !== file.size)) {
   throw new Error('Inconsistent GridFS file ' + file._id);
  }
  const body = source ? await buffer(bucket.openDownloadStream(gridfsId)) : null;
  if (body && body.length !== file.size) throw new Error('Incomplete GridFS file ' + file._id);
  if (file.retiredGridfsId) {
   // A previous run published the reference. Recheck it before deleting any
   // remaining data, in case this run is pointing to a different bucket.
   const saved = await readAsset(file.bytes);
   if (saved.length !== file.size || (body && !saved.equals(body))) throw new Error('R2 verification failed');
  } else {
   if (!body) throw new Error('Missing GridFS file ' + file._id);
   await withAsset(file.organizationId + '/uploads', file.type, body, async asset => {
    if (!(await readAsset(asset)).equals(body)) throw new Error('R2 verification failed');
    const result = await uploads.updateOne({ _id: file._id, gridfsId }, {
     $set: { bytes: asset, retiredGridfsId: gridfsId }, $unset: { gridfsId: '' }
    });
    if (!result.matchedCount) throw new Error('File changed during migration. Stop all writers and retry.');
   });
  }
  // Delete the header first. Any remaining header always has complete chunks.
  await files.deleteOne({ _id: gridfsId, 'metadata.organizationId': file.organizationId });
  await db.collection('uploadFiles.chunks').deleteMany({ files_id: gridfsId });
  await uploads.updateOne({ _id: file._id, retiredGridfsId: gridfsId }, { $unset: { retiredGridfsId: '' } });
  count++;
 }
 return count;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
 if (existsSync('.env')) process.loadEnvFile('.env');
 if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI for the database to migrate');
 const client = new MongoClient(process.env.MONGODB_URI);
 const apply = process.argv.includes('--apply');
 try {
  const db = client.db(process.env.MONGODB_DATABASE || 'internal_feedback');
  const count = await migrateR2(db, apply);
  const label = count === 1 ? 'asset' : 'assets';
  console.log(apply ? `Moved and verified ${count} ${label}.` : `Found ${count} ${label} to migrate. No writes made.`);
 } finally {
  await client.close();
  r2()?.client.destroy();
 }
}
