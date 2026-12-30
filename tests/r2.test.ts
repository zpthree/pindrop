import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { buffer } from 'node:stream/consumers';
import { finished } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { Binary, GridFSBucket, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Store } from '../src/lib/server/store.js';
import { storageUsage, storageBreakdown } from '../src/lib/server/storage.js';
import { migrateR2 } from '../src/lib/server/migrate-r2.ts';
import { r2, withAsset } from '../src/lib/server/r2.js';
import { loginDestination } from '../src/lib/app/api.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=', 'base64');
const screenshot = 'data:image/png;base64,' + png.toString('base64');

test('R2 preserves private assets, version history and quota across migration and new writes', async t => {
 const objects = new Map<string, Buffer>();
 let failPut = false, corruptRead = false, reads = 0, probes = 0;
 let pauseDelete: (() => Promise<void>) | undefined;
 const s3 = createServer(async (req, res) => {
  const key = req.url!.split('?')[0];
  if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 ') || !key.startsWith('/private/')) {
   res.writeHead(403).end();
   return;
  }
  if (req.method === 'PUT') {
   const body = await buffer(req);
   if (failPut) return res.writeHead(403).end();
   objects.set(key, body);
   return res.writeHead(200).end();
  }
  if (req.method === 'DELETE') {
   await pauseDelete?.();
   objects.delete(key);
   return res.writeHead(204).end();
  }
  const data = objects.get(key);
  if (req.method === 'HEAD') probes++;
  else reads++;
  if (!data) return res.writeHead(404).end();
  if (req.method === 'HEAD') return res.writeHead(200, { 'Content-Length': data.length }).end();
  const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
  if (range) {
   res.statusCode = 206;
   res.setHeader('Content-Range', 'bytes ' + range[1] + '-' + range[2] + '/' + data.length);
   return res.end(data.subarray(+range[1], +range[2] + 1));
  }
  res.end(corruptRead ? Buffer.alloc(data.length) : data);
 });
 s3.listen(0, '127.0.0.1');
 await once(s3, 'listening');
 t.after(() => { r2()?.client.destroy(); s3.close(); });
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 t.after(async () => { await client.close(); await mongo.stop(); });
 const db = client.db('storage');
 const store = new Store(db);
 const origin = 'http://127.0.0.1:5249';
 process.env.APP_ORIGIN = origin;
 process.env.AUTH_CODE_SECRET = 'synthetic-r2-test-secret-at-least-32-bytes';
 for (const name of ['R2_ENDPOINT','R2_BUCKET','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY']) delete process.env[name];
 await store.init();
 const { user, token } = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 const projectId = String((await store.createProject(user, { name: 'Example' }))._id);
 const report = await store.createReport(user, { title: 'First', projectId, screenshot, page: 'https://example.test', environment: 'test' });
 const id = String(report._id);
 await store.updateScreenshot(user, id, { screenshot }, 'mcp');
 const comment = await store.saveCommentImage(user, png);
 await store.setUserAvatar(user, png);
 await store.setBrandingAsset(user, 'logo', png);
 await store.setBrandingAsset(user, 'favicon', png);
 const pdf = Buffer.from('%PDF-1.7\n%%EOF');
 const bucket = new GridFSBucket(db, { bucketName: 'uploadFiles' });
 const stream = bucket.openUploadStream('test.pdf', { metadata: store.scope });
 stream.end(pdf);
 await finished(stream);
 await db.collection('uploads').insertOne({ ...store.scope, _id: stream.id, gridfsId: stream.id, projectId, type: 'application/pdf', name: 'test.pdf', size: pdf.length });
 await db.collection('uploads').insertOne({ ...store.scope, projectId, bytes: new Binary(png), type: 'image/png', size: png.length });
 await db.collection('reports').insertOne({ organizationId: String(new ObjectId()), title: 'Private' });
 await db.collection('organizationStorage').deleteMany({});
 const before = await storageBreakdown(store);
 assert.equal(before.content.issues.count, 1);
 assert.equal(before.content.avatars.bytes, png.length);
 assert.equal(before.content.branding.bytes, 2 * png.length);
 assert.equal(before.mediaBytes, 4 * png.length + pdf.length);
 assert.equal(before.quota.usedBytes, before.mediaBytes);
 assert.deepEqual(before.media.pdfs, { bytes: pdf.length, count: 1 });

 process.env.R2_ENDPOINT = 'http://127.0.0.1:' + (s3.address() as {port:number}).port;
 assert.throws(() => r2(), /all four/);
 Object.assign(process.env, { R2_BUCKET: 'private', R2_ACCESS_KEY_ID: 'synthetic', R2_SECRET_ACCESS_KEY: 'test-secret' });
 assert.equal(await migrateR2(db, false), 8);
 assert.equal(objects.size, 0);
 corruptRead = true;
 await assert.rejects(migrateR2(db, true), /verification failed/);
 assert.equal(objects.size, 0);
 corruptRead = false;
 assert.deepEqual((await store.screenshot(id))?.bytes, png);
 assert.equal(await migrateR2(db, true), 8);
 assert.equal(await migrateR2(db, true), 0);
 assert.equal(objects.size, 8);
 assert.equal(await db.collection('uploadFiles.chunks').countDocuments(), 0);
 // Simulate a stop after publishing the pointer and before retiring its GridFS copy.
 const leftover = bucket.openUploadStreamWithId(stream.id, 'test.pdf', { metadata: store.scope });
 leftover.end(pdf);
 await finished(leftover);
 await db.collection('uploads').updateOne({ _id: stream.id }, { $set: { retiredGridfsId: stream.id } });
 // Rebuilding the quota before cleanup must not charge for both copies.
 await db.collection('organizationStorage').deleteMany({});
 assert.deepEqual(await storageBreakdown(store), before);
 assert.equal(await migrateR2(db, false), 1);
 corruptRead = true;
 await assert.rejects(migrateR2(db, true), /verification failed/);
 assert.equal(await db.collection('uploadFiles.chunks').countDocuments(), 1);
 corruptRead = false;
 assert.equal(await migrateR2(db, true), 1);
 assert.equal(await db.collection('uploadFiles.chunks').countDocuments(), 0);
 assert.equal(objects.size, 8);
 assert.deepEqual(await storageUsage(store), before.quota);
 await db.collection('organizationStorage').deleteMany({});
 assert.deepEqual(await storageBreakdown(store), before);
 assert.deepEqual((await store.screenshot(id, 1))?.bytes, png);
 assert.deepEqual((await store.getCommentImage(comment.id))?.bytes, png);
 assert.deepEqual((await store.getBrandingAsset('logo'))?.bytes, png);
 assert.deepEqual((await store.getUserAvatar(String(user._id)))?.bytes, png);
 await store.setBrandingAsset(user, 'logo', png);
 await store.setUserAvatar(user, png);
 assert.equal(objects.size, 8);
 await store.deleteBrandingAsset(user, 'favicon');
 await store.resetBranding(user);
 // A slow remote delete must not clear a newer profile picture.
 const deleting = Promise.withResolvers<void>();
 const resume = Promise.withResolvers<void>();
 pauseDelete = () => { deleting.resolve(); return resume.promise; };
 const removing = store.deleteUserAvatar(user);
 await Promise.race([deleting.promise, removing.then(() => assert.fail('Expected an R2 delete'))]);
 pauseDelete = undefined;
 try {
  await store.setUserAvatar(user, png);
 } finally {
  resume.resolve();
  await removing;
 }
 const currentAvatar = await store.getUserAvatar(String(user._id));
 assert.ok(currentAvatar);
 assert.equal((await db.collection('users').findOne({ _id: user._id }))?.avatarVersion, currentAvatar.version);
 await store.deleteUserAvatar(user);
 assert.equal(objects.size, 5);
 await withAsset('lost', 'image/png', png, async () => null);
 assert.equal(objects.size, 5);
 failPut = true;
 await assert.rejects(store.saveCommentImage(user, png));
 assert.deepEqual(await storageUsage(store), before.quota);
 failPut = false;
 await store.updateScreenshot(user, id, { screenshot }, 'mcp');
 assert.equal((await storageBreakdown(store)).media.history.count, 2);
 assert.equal((await storageUsage(store)).usedBytes, before.mediaBytes + png.length);
 assert.equal((await db.collection('reports').findOne({ _id: report._id }))?.screenshot.size, png.length);
 assert.ok(!('screenshot' in await store.report(id)));

 const app = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5249', '--strictPort'],
  { env: { ...process.env, NODE_ENV: 'development', APP_ENV: 'development', MONGODB_URI: mongo.getUri(), MONGODB_DATABASE: 'storage' }, stdio: 'ignore' });
 t.after(() => { app.kill('SIGTERM'); });
 for (let i = 0; i < 150; i++) {
  if (await fetch(origin + '/api/me').then(r => r.status === 401, () => false)) break;
  await new Promise(resolve => setTimeout(resolve, 100));
 }
 const headers = { Cookie: 'feedback_session=' + token };
 const content = origin + '/files/' + stream.id + '/content';
 const start = reads;
 assert.equal((await fetch(content)).status, 401);
 assert.equal((await fetch(content + '?review=invalid')).status, 410);
 assert.equal((await fetch(origin + '/api/storage/breakdown')).status, 401);
 assert.equal((await fetch(content, { method: 'HEAD' })).status, 401);
 assert.equal((await fetch(content + '?review=invalid', { method: 'HEAD' })).status, 410);
 assert.equal(probes, 0);
 const head = await fetch(content, { method: 'HEAD', headers });
 assert.equal(head.status, 200);
 assert.equal(head.headers.get('content-length'), String(pdf.length));
 assert.equal(head.headers.get('accept-ranges'), 'bytes');
 assert.equal(head.headers.get('content-type'), 'application/pdf');
 assert.equal(probes, 1);
 assert.equal(reads, start);
 const range = await fetch(content, { headers: { ...headers, Range: 'bytes=0-4' } });
 assert.equal(range.status, 206);
 assert.equal(await range.text(), '%PDF-');
 assert.deepEqual(Buffer.from(await (await fetch(content, { headers })).arrayBuffer()), pdf);
 const upload = await fetch(origin + '/api/uploads?projectId=' + projectId + '&name=new.png', {
  method: 'POST', headers: { ...headers, Origin: origin, 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(png)
 });
 assert.equal(upload.status, 201);
 const file = await upload.json();
 assert.equal((await db.collection('uploads').findOne({ _id: new ObjectId(file.id) }))?.bytes.size, png.length);
 const review = await store.createReviewRequest(user, { projectId, pages: [file.page], recipients: ['client@example.test'], hours: 24 });
 const shared = await fetch(file.page + '/content?review=' + review.token);
 assert.equal(shared.status, 200);
 assert.deepEqual(Buffer.from(await shared.arrayBuffer()), png);
 assert.equal((await fetch(content + '?review=' + review.token)).status, 410);
 assert.equal(loginDestination('/storage'), '/storage');
 const redirect = await fetch(origin + '/folders', { redirect: 'manual' });
 assert.equal(redirect.headers.get('location'), '/storage');
 const page = await fetch(origin + '/storage', { headers });
 assert.equal(page.status, 200);
 const html = await page.text();
 assert.match(html, /Earlier screenshots/);
 assert.doesNotMatch(html, /r2Key|test-secret/);
});
