import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { Binary, GridFSBucket, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Store, uploadPageUrl } from '../src/lib/server/store.js';
import { applyCleanup, previewCleanup } from '../src/lib/server/storage-cleanup.js';
import { storageList } from '../src/lib/server/storage-inventory.js';
import { withContentLock } from '../src/lib/server/storage-lock.js';
import { drainRemovals, stageRemovals } from '../src/lib/server/storage-removals.js';
import { storageBreakdown, storageUsage } from '../src/lib/server/storage.js';
import { noopBillingAdapter, setBillingAdapter } from '../src/lib/server/billing-adapter.js';
import { r2 } from '../src/lib/server/r2.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=', 'base64');
const screenshot = 'data:image/png;base64,' + png.toString('base64');
const oid = () => String(new ObjectId());
const old = new Date(Date.now() - 2 * 86_400_000);

async function setup(t: TestContext) {
 for (const key of ['R2_ENDPOINT','R2_BUCKET','R2_ACCESS_KEY_ID','R2_SECRET_ACCESS_KEY','BILLING_ADAPTER']) delete process.env[key];
 process.env.AUTH_CODE_SECRET = 'test-storage-cleanup-private-secret';
 process.env.BOOTSTRAP_ADMIN_EMAIL = 'admin@example.test';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await MongoClient.connect(mongo.getUri());
 t.after(async () => { setBillingAdapter(null); await client.close(); await mongo.stop(); });
 const db = client.db('cleanup'), store = new Store(db);
 await store.init();
 const email = process.env.BOOTSTRAP_ADMIN_EMAIL;
 const { user, token } = (await store.consumeLogin(await store.issueLogin(email), email))!;
 const projectId = String((await store.createProject(user, { name: 'Website' }))._id);
 const issue = async (title: string) => String((await store.createReport(user, {
  title, projectId, page: 'https://example.test/', environment: 'production', screenshot
 }))._id);
 const preview = (kind: string, id = '', mode = 'assets') => previewCleanup(store, user, { ...store.scope, kind, id, mode });
 const apply = (plan: Awaited<ReturnType<typeof preview>>) => applyCleanup(store, user, { ...store.scope, ...plan });
 return { db, store, user, projectId, issue, preview, apply, token };
}

test('storage sorts the complete filtered list by size, creation or activity before pagination', async t => {
 const { db, store, projectId } = await setup(t);
 const day = (n: number) => new Date(Date.UTC(2026, 0, n));
 const issues = Array.from({ length: 12 }, (_, i) => ({
  ...store.scope, projectId, title: 'Example ' + (i + 1), createdAt: day(i + 1), updatedAt: day(23 - i),
  screenshot: new Binary(Buffer.alloc(i === 5 ? 200 : i + 1))
 }));
 await db.collection('reports').insertMany(issues);
 const list = (query: string) => storageList(store, new URLSearchParams('kind=issue&' + query));
 assert.equal((await list('')).items[0].title, 'Example 6');
 assert.equal((await list('sort=size&direction=asc')).items[0].bytes, 1);
 const newest = await list('sort=created');
 assert.equal(newest.items[0].title, 'Example 12');
 assert.equal(newest.items[0].createdAt, +day(12));
 assert.deepEqual((await list('sort=created&page=2')).items.map(r => r.title), ['Example 2', 'Example 1']);
 assert.equal((await list('sort=created&direction=asc')).items[0].title, 'Example 1');
 const active = await list('sort=activity');
 assert.equal(active.items[0].title, 'Example 1');
 assert.equal(active.items[0].lastActivityAt, +day(23));
 const filtered = await list('sort=activity&direction=asc&q=example+1');
 assert.deepEqual(filtered.items.map(r => r.title), ['Example 12', 'Example 11', 'Example 10', 'Example 1']);
 await assert.rejects(list('sort=title'), /Invalid sort field/);
 await assert.rejects(list('direction=wrong'), /Invalid sort direction/);
});

test('project activity includes its issues, proofs, uploads and settings changes', async t => {
 const { db, store, projectId, user } = await setup(t);
 const day = (n: number) => new Date(Date.UTC(2025, 0, n));
 const other = new ObjectId();
 await db.collection('projects').updateOne({ _id: new ObjectId(projectId) }, { $set: { createdAt: day(1) } });
 await db.collection('projects').insertOne({ ...store.scope, _id: other, name: 'Other', createdAt: day(2) });
 await db.collection('reports').insertOne({ ...store.scope, projectId, title: 'Issue', createdAt: day(3), updatedAt: day(5) });
 await db.collection('proofs').insertMany([
  { ...store.scope, projectId, title: 'Earlier', createdAt: day(2), updatedAt: day(6) },
  { ...store.scope, projectId: String(other), title: 'Later', createdAt: day(4) }
 ]);
 const first = async (kind: string, sort: string) => (await storageList(store, new URLSearchParams({ kind, sort }))).items[0];
 assert.equal((await first('proof', 'created')).title, 'Later');
 assert.equal((await first('proof', 'activity')).title, 'Earlier');
 assert.equal((await first('project', 'created')).id, String(other));
 assert.equal((await first('project', 'activity')).lastActivityAt, +day(6));
 await db.collection('uploads').insertOne({ ...store.scope, projectId: String(other), createdAt: day(7), size: 123 });
 assert.equal((await first('project', 'activity')).id, String(other));
 await db.collection('reports').updateOne({ projectId }, { $set: { updatedAt: day(8) } });
 assert.equal((await first('project', 'activity')).lastActivityAt, +day(8));
 await store.updateProject(user, String(other), { visitorFeedback: true });
 assert.equal((await first('project', 'activity')).id, String(other));
});

test('issue cleanup preserves shared images, history text and other organizations, and rejects stale previews', async t => {
 const { db, store, user, issue, preview, apply } = await setup(t);
 const first = await issue('Large'), second = await issue('Small');
 await store.updateScreenshot(user, first, { screenshot }, 'mcp');
 const a = await store.saveCommentImage(user, png), b = await store.saveCommentImage(user, png);
 const comment = await store.addComment(user, first, 'Keep this ![one](' + a.url + ') and ![two](' + b.url + ')');
 const stale = await preview('issue', first);
 assert.equal(stale.count, 4);
 await store.addComment(user, second, '![reuse](' + b.url + ')');
 await assert.rejects(apply(stale), /Storage changed/);
 const plan = await preview('issue', first);
 assert.equal(plan.shared, 1);
 assert.equal(plan.count, 3);
 const list = await storageList(store, new URLSearchParams('kind=issue'));
 assert.equal(list.items[0].id, first);
 assert.equal(list.items[0].bytes, 3 * png.length);
 await assert.rejects(preview('issue', oid()), /no longer exists/);
 await assert.rejects(previewCleanup(store, { ...user, email: 'someone@example.test' }, { ...store.scope, kind: 'issue', id: first, mode: 'assets' }), /admin required/);
 await withContentLock(store, false, () => assert.rejects(apply(plan), /being updated/));
 await withContentLock(store, true, () => assert.rejects(store.addComment(user, second, 'race'), /being updated/));
 const other = { organizationId: oid(), reportId: first, body: 'different organization' };
 await db.collection('comments').insertOne(other);
 await apply(plan);
 assert.equal((await storageUsage(store)).usedBytes, 2 * png.length);
 assert.equal((await storageBreakdown(store)).mediaBytes, 2 * png.length);
 assert.equal(await store.screenshot(first), null);
 assert.equal((await store.report(first)).hasScreenshot, false);
 assert.equal(await db.collection('screenshotHistory').countDocuments(), 0);
 assert.ok(await db.collection('reportActivity').countDocuments({ reportId: first }));
 assert.equal((await db.collection('comments').findOne({ _id: comment._id }))!.body, 'Keep this [Attachment removed] and [Attachment removed]');
 assert.deepEqual((await store.getCommentImage(b.id))?.bytes, png);
 await apply(await preview('issue', first, 'delete'));
 assert.equal(await db.collection('reports').countDocuments(store.scope), 1);
 assert.equal(await db.collection('comments').countDocuments(other), 1);
 assert.equal(await db.collection('reportActivity').countDocuments({ reportId: first }), 0);
});

test('proof revisions, shared uploads and linked issues survive only where referenced', async t => {
 const { db, store, user, projectId, issue, preview, apply } = await setup(t);
 const uploads = db.collection('uploads');
 const create = async () => String((await uploads.insertOne({ ...store.scope, projectId, type: 'image/png', name: 'design.png', bytes: new Binary(png), createdAt: old })).insertedId);
 const a = await create(), b = await create();
 const id = String((await store.createProof(user, { projectId, title: 'Iteration', pages: [uploadPageUrl(a)] }))._id);
 await store.addProofFileRevision(user, id, { source: 'upload', currentFileId: a, fileId: b });
 const shared = String((await store.createProof(user, { projectId, title: 'Shared', pages: [uploadPageUrl(a)] }))._id);
 const linked = await issue('Linked');
 await store.updateReport(user, linked, { proofId: id });
 await store.addProofComment(user, id, 'Keep this text');
 const plan = await preview('proof', id);
 assert.equal(plan.shared, 1);
 assert.equal(plan.count, 1);
 await apply(plan);
 assert.equal(await uploads.countDocuments(), 1);
 assert.equal(await db.collection('proofComments').countDocuments(), 1);
 assert.deepEqual((await store.proof(id)).pages, []);
 assert.deepEqual((await store.proof(shared)).pages, [uploadPageUrl(a)]);
 await apply(await preview('proof', id, 'delete'));
 assert.equal((await store.report(linked)).proofId, null);
 assert.equal(await db.collection('proofComments').countDocuments(), 0);
 await apply(await preview('project', projectId, 'delete'));
 for (const col of ['projects','proofs','reports','uploads']) assert.equal(await db.collection(col).countDocuments(), 0);
 assert.equal((await storageUsage(store)).usedBytes, 0);
});

test('removing a file from an issue keeps the proof and its copy of the file usable', async t => {
 const { db, store, user, projectId, preview, apply } = await setup(t);
 const upload = await db.collection('uploads').insertOne({ ...store.scope, projectId, name: 'art.png',
  type: 'image/png', bytes: new Binary(png), createdAt: old });
 const fileId = String(upload.insertedId);
 const proof = await store.createProof(user, { title: 'Review', projectId, pages: [uploadPageUrl(fileId)] });
 const report = await store.createReport(user, { projectId, title: 'Pinned comment',
  fileFeedback: { source: 'upload', fileId, pin: { x: 0.5, y: 0.4 } } });
 const plan = await preview('issue', String(report._id));
 assert.equal(plan.count, 0);
 assert.equal(plan.shared, 1);
 await apply(plan);
 const updated = await store.report(String(report._id));
 assert.equal(updated.fileRemoved, true);
 assert.equal(updated.fileFeedback, undefined);
 assert.deepEqual((await store.proof(String(proof._id))).pages, [uploadPageUrl(fileId)]);
 assert.equal((await preview('unused')).count, 0);
 assert.equal((await storageUsage(store)).usedBytes, png.length);
});

test('unused cleanup skips drafts, deletes old GridFS chunks, and refreshes quota', async t => {
 const { db, store, user, projectId, preview, apply } = await setup(t);
 const stream = new GridFSBucket(db, { bucketName: 'uploadFiles' }).openUploadStream('design.pdf', { metadata: store.scope });
 stream.end(png);
 await finished(stream);
 await db.collection('uploads').insertOne({ ...store.scope, _id: stream.id, gridfsId: stream.id, projectId, size: png.length, createdAt: old });
 await store.saveCommentImage(user, png);
 const abandoned = await store.saveCommentImage(user, png);
 await db.collection('commentImages').updateOne({ _id: new ObjectId(abandoned.id) }, { $set: { createdAt: old } });
 const orphan = new GridFSBucket(db, { bucketName: 'uploadFiles' }).openUploadStream('orphan.pdf', { metadata: store.scope });
 orphan.end(png);
 await finished(orphan);
 await db.collection('uploadFiles.files').updateOne({ _id: orphan.id }, { $set: { uploadDate: old } });
 const plan = await preview('unused');
 assert.equal(plan.count, 3);
 assert.equal(plan.bytes, png.length * 3);
 await apply(plan);
 assert.equal((await storageUsage(store)).usedBytes, png.length);
 assert.equal(await db.collection('uploadFiles.chunks').countDocuments(), 0);
 assert.equal(await db.collection('uploadFiles.files').countDocuments(), 0);
 assert.equal(await db.collection('commentImages').countDocuments(), 1);
});

test('organization deletion requires confirmation, checks billing, revokes access and keeps personal accounts', async t => {
 const { db, store, user, issue, preview, apply, token } = await setup(t);
 await issue('Remove');
 await store.setUserAvatar(user, png);
 await store.setBrandingAsset(user, 'logo', png);
 await apply(await preview('organization'));
 assert.equal(await db.collection('reports').countDocuments(), 1);
 assert.equal((await storageBreakdown(store)).content.branding.count, 0);
 const plan = await preview('organization', '', 'delete');
 await assert.rejects(apply({ ...plan, confirmation: '' }), /Confirmation/);
 setBillingAdapter({ ...noopBillingAdapter, requiresSubscription: () => true,
  async loadBillingPage() { return { billing: { configured: true, status: 'active' } } as any; } });
 await assert.rejects(apply(plan), /Billing/);
 setBillingAdapter(null);
 await apply(plan);
 assert.equal(await store.identity(token), null);
 await store.init();
 for (const col of ['organizations', 'reports', 'projects', 'sessions', 'organizationStorage']) assert.equal(await db.collection(col).countDocuments(), 0);
 assert.equal(await db.collection('avatars').countDocuments(), 1);
 assert.equal(await db.collection('users').countDocuments(), 1);
});

test('persisted R2 retries survive failures and never remove a still-live asset', async t => {
 const { store, db, issue, preview, apply } = await setup(t);
 const deleted: string[] = [];
 let fail = true;
 const s3 = createServer((request, response) => {
  if (request.method === 'DELETE') {
   if (fail) return response.writeHead(403).end();
   deleted.push(request.url!.split('?')[0]);
  }
  request.resume();
  response.writeHead(200).end();
 });
 s3.listen(0, '127.0.0.1');
 await once(s3, 'listening');
 t.after(() => { r2()?.client.destroy(); s3.close(); });
 Object.assign(process.env, { R2_ENDPOINT: 'http://127.0.0.1:' + (s3.address() as {port:number}).port,
  R2_BUCKET: 'private', R2_ACCESS_KEY_ID: 'fixture', R2_SECRET_ACCESS_KEY: 'fixture' });
 const id = await issue('Remote');
 const key = (await db.collection('reports').findOne({ _id: new ObjectId(id) }))!.screenshot.r2Key;
 const jobs = db.collection('storageRemovals');
 await stageRemovals(db, store.organizationId, [{ source: id, field: 'screenshot', collection: 'reports', key }]);
 await jobs.updateMany({}, { $set: { due: new Date(0) } });
 await drainRemovals(db);
 assert.equal(await jobs.countDocuments(), 0);
 const result = await apply(await preview('issue', id));
 assert.equal(result.pending, 1);
 assert.equal((await storageUsage(store)).usedBytes, 0);
 fail = false;
 await jobs.updateMany({}, { $set: { due: new Date(0) } });
 await drainRemovals(db);
 assert.equal(await jobs.countDocuments(), 0);
 assert.deepEqual(deleted, ['/private/' + key]);
});
