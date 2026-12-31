import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { buffer } from 'node:stream/consumers';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { Store } from '../src/lib/server/store.js';
import { r2, readAsset } from '../src/lib/server/r2.js';
import { storageBreakdown, storageUsage } from '../src/lib/server/storage.js';
import { readVideoMediaFromSource, type ByteSource } from '../src/lib/server/video-media.js';
import { uploadTypeFromSource } from '../src/lib/server/uploads.js';
import {
 UPLOAD_PART_SIZE,
 abortUploadSession,
 completeUploadSession,
 createUploadSession,
 reapExpiredUploadSessions,
 uploadSessionPart
} from '../src/lib/server/chunked-uploads.js';
import { parseUploadSession } from '../src/lib/app/proof-upload.js';

function isoBox(type: string, payload: Buffer): Buffer {
 const header = Buffer.alloc(8);
 header.writeUInt32BE(8 + payload.length, 0);
 Buffer.from(type, 'latin1').copy(header, 4);
 return Buffer.concat([header, payload]);
}

function makeLargeMp4(mdatBytes: number, moovAtEnd = true): Buffer {
 const ftyp = isoBox('ftyp', Buffer.from('isom\x00\x00\x02\x00isomiso2avc1mp41', 'latin1'));
 const hdlrPayload = Buffer.alloc(24);
 Buffer.from('vide', 'latin1').copy(hdlrPayload, 8);
 const moov = isoBox('moov', Buffer.concat([
  isoBox('mvhd', Buffer.alloc(32)),
  isoBox('trak', isoBox('mdia', isoBox('hdlr', hdlrPayload)))
 ]));
 const mdatPayload = Buffer.alloc(mdatBytes);
 // Seed deterministic bytes across part boundaries to verify reassembly integrity.
 for (let i = 0; i < mdatBytes; i += 65536) {
  mdatPayload[i] = (i / 65536) & 0xff;
 }
 const mdat = isoBox('mdat', mdatPayload);
 return moovAtEnd ? Buffer.concat([ftyp, mdat, moov]) : Buffer.concat([ftyp, moov, mdat]);
}

function ebmlVintSize(value: number): Buffer {
 if (value < 0x7f) return Buffer.from([0x80 | value]);
 if (value < 0x3fff) return Buffer.from([0x40 | (value >> 8), value & 0xff]);
 return Buffer.from([0x20 | (value >> 16), (value >> 8) & 0xff, value & 0xff]);
}

function ebmlEl(id: number[], payload: Buffer): Buffer {
 return Buffer.concat([Buffer.from(id), ebmlVintSize(payload.length), payload]);
}

function makeWebmSample(): Buffer {
 const header = ebmlEl([0x1a, 0x45, 0xdf, 0xa3], ebmlEl([0x42, 0x82], Buffer.from('webm', 'latin1')));
 const tracks = ebmlEl([0x16, 0x54, 0xae, 0x6b], ebmlEl([0xae], ebmlEl([0x83], Buffer.from([1]))));
 const cluster = ebmlEl([0x1f, 0x43, 0xb6, 0x75], Buffer.concat([
  ebmlEl([0xe7], Buffer.from([0])),
  ebmlEl([0xa3], Buffer.from([0x81, 0x00, 0x00, 0x80, 0xde, 0xad]))
 ]));
 return Buffer.concat([header, ebmlEl([0x18, 0x53, 0x80, 0x67], Buffer.concat([tracks, cluster]))]);
}

test('paged ByteSource validator skips large mdat payloads and matches sync validation', async () => {
 const mp4 = makeLargeMp4(6 * 1024 * 1024, true);
 let bytesRead = 0;
 const source: ByteSource = {
  size: mp4.length,
  async read(offset, length) {
   const slice = mp4.subarray(offset, Math.min(mp4.length, offset + length));
   bytesRead += slice.length;
   return slice;
  }
 };
 assert.deepEqual(await readVideoMediaFromSource(source), { type: 'video/mp4' });
 assert.ok(bytesRead < 512 * 1024, `expected paged MP4 validation to skip mdat, read ${bytesRead} bytes`);

 const webm = makeWebmSample();
 assert.deepEqual(
  await readVideoMediaFromSource({ size: webm.length, async read(o, l) { return webm.subarray(o, o + l); } }),
  { type: 'video/webm' }
 );

 const pdf = Buffer.from('%PDF-1.7\n' + 'x'.repeat(2048) + '\n%%EOF');
 assert.equal(
  await uploadTypeFromSource({ size: pdf.length, async read(o, l) { return pdf.subarray(o, o + l); } }),
  'application/pdf'
 );

 // Corrupt MP4 with valid ftyp but missing moov fails closed
 const badMp4 = Buffer.concat([
  isoBox('ftyp', Buffer.from('isom\x00\x00\x02\x00isommp41', 'latin1')),
  isoBox('mdat', Buffer.from('no-moov'))
 ]);
 await assert.rejects(
  readVideoMediaFromSource({ size: badMp4.length, async read(o, l) { return badMp4.subarray(o, o + l); } }),
  { status: 400 }
 );

 // parseUploadSession validation
 assert.deepEqual(parseUploadSession({ id: 'abc', partSize: UPLOAD_PART_SIZE, partCount: 2 }), {
  id: 'abc', partSize: UPLOAD_PART_SIZE, partCount: 2
 });
 for (const bad of [null, {}, { id: '', partSize: 1, partCount: 1 }, { id: 'a', partSize: 0, partCount: 1 }, { id: 'a', partSize: 5, partCount: -1 }]) {
  assert.throws(() => parseUploadSession(bad), /Unexpected response/);
 }
});

test('chunked uploads over HTTP work end-to-end on GridFS with retries, Range streaming, isolation, and cleanup', async () => {
 const origin = 'http://localhost:5296';
 const pepper = 'synthetic-chunked-http-test-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('chunked_uploads_http_test'));
 await store.init();
 process.env.AUTH_CODE_SECRET = pepper;

 const auth = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 await store.organizations.invite(store.organizationId, 'admin@example.test', 'other-admin@example.test', 'admin');
 await store.organizations.accept(store.organizationId, 'other-admin@example.test');
 const teammate = (await store.consumeLogin(await store.issueLogin('other-admin@example.test'), 'other-admin@example.test'))!;
 const project = await store.createProject(auth.user, { name: 'Chunked QA' });
 const projectId = String(project._id);

 const app = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5296', '--strictPort'],
  {
   env: {
    ...process.env,
    APP_ENV: 'development',
    NODE_ENV: 'development',
    AUTH_CODE_SECRET: pepper,
    APP_ORIGIN: origin,
    MONGODB_URI: mongo.getUri(),
    MONGODB_DATABASE: 'chunked_uploads_http_test',
    R2_ENDPOINT: '',
    R2_BUCKET: '',
    R2_ACCESS_KEY_ID: '',
    R2_SECRET_ACCESS_KEY: ''
   },
   stdio: 'ignore'
  }
 );

 const jsonHeaders = { Cookie: 'feedback_session=' + auth.token, Origin: origin, 'Content-Type': 'application/json' };
 const binHeaders = { Cookie: 'feedback_session=' + auth.token, Origin: origin, 'Content-Type': 'application/octet-stream' };

 try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
   try { ready = (await fetch(origin + '/api/me')).status === 401; } catch {}
   if (ready) break;
   await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'dev server became ready');

  // 1. Upload a 6.2 MiB MP4 (moov at end) across 2 parts (5 MiB + 1.2 MiB)
  const mp4 = makeLargeMp4(6 * 1024 * 1024 + 200_000, true);
  const startRes = await fetch(origin + '/api/uploads/sessions', {
   method: 'POST',
   headers: jsonHeaders,
   body: JSON.stringify({ projectId, name: 'Captioned Demo.mp4', size: mp4.length })
  });
  assert.equal(startRes.status, 201);
  const session = await startRes.json();
  assert.equal(session.partSize, UPLOAD_PART_SIZE);
  assert.equal(session.partCount, 2);

  // Another admin cannot touch this user's session
  const hijackRes = await fetch(origin + `/api/uploads/sessions/${session.id}/parts/1`, {
   method: 'PUT',
   headers: { Cookie: 'feedback_session=' + teammate.token, Origin: origin, 'Content-Type': 'application/octet-stream' },
   body: new Uint8Array(mp4.subarray(0, UPLOAD_PART_SIZE))
  });
  assert.equal(hijackRes.status, 404);

  // Upload part 1 (and retry part 1 idempotently!)
  const part1 = mp4.subarray(0, UPLOAD_PART_SIZE);
  for (let attempt = 0; attempt < 2; attempt++) {
   const p1 = await fetch(origin + `/api/uploads/sessions/${session.id}/parts/1`, {
    method: 'PUT',
    headers: binHeaders,
    body: new Uint8Array(part1)
   });
   assert.equal(p1.status, 200);
   assert.deepEqual(await p1.json(), { part: 1, size: part1.length });
  }

  // Completing before part 2 returns 400 and leaves session open
  const earlyComplete = await fetch(origin + `/api/uploads/sessions/${session.id}/complete`, {
   method: 'POST',
   headers: jsonHeaders,
   body: '{}'
  });
  assert.equal(earlyComplete.status, 400);

  // Upload part 2 and complete
  const part2 = mp4.subarray(UPLOAD_PART_SIZE);
  const p2 = await fetch(origin + `/api/uploads/sessions/${session.id}/parts/2`, {
   method: 'PUT',
   headers: binHeaders,
   body: new Uint8Array(part2)
  });
  assert.equal(p2.status, 200);

  const completeRes = await fetch(origin + `/api/uploads/sessions/${session.id}/complete`, {
   method: 'POST',
   headers: jsonHeaders,
   body: '{}'
  });
  assert.equal(completeRes.status, 201);
  const saved = await completeRes.json();
  assert.equal(saved.type, 'video/mp4');
  assert.equal(saved.size, mp4.length);
  assert.equal(saved.name, 'Captioned Demo.mp4');

  // Verify Range streaming across the 5 MiB part boundary matches original bytes exactly
  const boundaryStart = UPLOAD_PART_SIZE - 128;
  const boundaryEnd = UPLOAD_PART_SIZE + 127;
  const rangeRes = await fetch(origin + `/files/${saved.id}/content`, {
   headers: { Cookie: 'feedback_session=' + auth.token, Range: `bytes=${boundaryStart}-${boundaryEnd}` }
  });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get('content-range'), `bytes ${boundaryStart}-${boundaryEnd}/${mp4.length}`);
  const rangeBytes = Buffer.from(await rangeRes.arrayBuffer());
  assert.ok(rangeBytes.equals(mp4.subarray(boundaryStart, boundaryEnd + 1)), 'boundary range matches original video');

  // Full download matches byte-for-byte
  const fullRes = await fetch(origin + `/files/${saved.id}/content`, {
   headers: { Cookie: 'feedback_session=' + auth.token }
  });
  assert.equal(fullRes.status, 200);
  assert.ok(Buffer.from(await fullRes.arrayBuffer()).equals(mp4));

  const breakdown = await storageBreakdown(store);
  assert.equal(breakdown.media.videos.count, 1);
  assert.equal(breakdown.media.videos.bytes, mp4.length);

  // 2. Unsupported file fails fast on part 1 and DELETE cleans up session
  const badStart = await (await fetch(origin + '/api/uploads/sessions', {
   method: 'POST',
   headers: jsonHeaders,
   body: JSON.stringify({ projectId, name: 'not-video.bin', size: UPLOAD_PART_SIZE + 100 })
  })).json();
  const badPart = await fetch(origin + `/api/uploads/sessions/${badStart.id}/parts/1`, {
   method: 'PUT',
   headers: binHeaders,
   body: new Uint8Array(Buffer.alloc(UPLOAD_PART_SIZE, 0x7a))
  });
  assert.equal(badPart.status, 400);
  const delRes = await fetch(origin + `/api/uploads/sessions/${badStart.id}`, {
   method: 'DELETE',
   headers: { Cookie: 'feedback_session=' + auth.token, Origin: origin }
  });
  assert.equal(delRes.status, 200);
  assert.equal(await store.db.collection('uploadSessions').countDocuments({}), 0);

  // 3. Corrupt MP4 (valid ftyp header on part 1, missing moov on complete) cleans up staged GridFS chunks
  const corruptMp4 = Buffer.concat([
   isoBox('ftyp', Buffer.from('isom\x00\x00\x02\x00isommp41', 'latin1')),
   isoBox('mdat', Buffer.alloc(UPLOAD_PART_SIZE + 100))
  ]);
  const cStart = await (await fetch(origin + '/api/uploads/sessions', {
   method: 'POST',
   headers: jsonHeaders,
   body: JSON.stringify({ projectId, name: 'corrupt.mp4', size: corruptMp4.length })
  })).json();
  assert.equal((await fetch(origin + `/api/uploads/sessions/${cStart.id}/parts/1`, {
   method: 'PUT', headers: binHeaders, body: new Uint8Array(corruptMp4.subarray(0, UPLOAD_PART_SIZE))
  })).status, 200);
  assert.equal((await fetch(origin + `/api/uploads/sessions/${cStart.id}/parts/2`, {
   method: 'PUT', headers: binHeaders, body: new Uint8Array(corruptMp4.subarray(UPLOAD_PART_SIZE))
  })).status, 200);
  const cComplete = await fetch(origin + `/api/uploads/sessions/${cStart.id}/complete`, {
   method: 'POST', headers: jsonHeaders, body: '{}'
  });
  assert.equal(cComplete.status, 400);
  // Only the first valid upload's chunks remain; no leaked chunks or extra quota
  const validChunkCount = Math.ceil(mp4.length / (256 * 1024));
  assert.equal(await store.db.collection('uploadFiles.chunks').countDocuments({}), validChunkCount);
  assert.equal((await storageUsage(store)).usedBytes, mp4.length);

  // 4. Expired session reaper removes abandoned staged GridFS chunks without touching live files
  const abandoned = await createUploadSession(store, {
   projectId, name: 'abandoned.mp4', size: UPLOAD_PART_SIZE + 100, userId: String(auth.user._id)
  });
  await uploadSessionPart(store, {
   sessionId: abandoned.id,
   userId: String(auth.user._id),
   partNumber: 1,
   bytes: mp4.subarray(0, UPLOAD_PART_SIZE)
  });
  assert.ok((await store.db.collection('uploadFiles.chunks').countDocuments({})) > validChunkCount);
  await store.db.collection('uploadSessions').updateMany({}, { $set: { expiresAt: new Date(0) } });
  await reapExpiredUploadSessions(store.db);
  assert.equal(await store.db.collection('uploadSessions').countDocuments({}), 0);
  assert.equal(await store.db.collection('uploadFiles.chunks').countDocuments({}), validChunkCount);
 } finally {
  app.kill('SIGTERM');
  await client.close();
  await mongo.stop();
 }
});

test('chunked uploads on R2 use multipart upload, Range validation, and abort cleanup', async t => {
 const objects = new Map<string, Buffer>();
 const multiparts = new Map<string, { key: string; parts: Map<number, { etag: string; body: Buffer }> }>();
 let uploadCounter = 0;
 let rangeGets = 0;
 let fullGets = 0;
 let aborts = 0;

 const s3 = createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://127.0.0.1');
  const key = url.pathname;
  if (!req.headers.authorization?.startsWith('AWS4-HMAC-SHA256 ') || !key.startsWith('/private/')) {
   res.writeHead(403).end();
   return;
  }
  if (req.method === 'POST' && url.searchParams.has('uploads')) {
   const uploadId = 'mp-' + (++uploadCounter);
   multiparts.set(uploadId, { key, parts: new Map() });
   const xml = `<InitiateMultipartUploadResult><Bucket>private</Bucket><Key>${key.slice('/private/'.length)}</Key><UploadId>${uploadId}</UploadId></InitiateMultipartUploadResult>`;
   res.writeHead(200, { 'Content-Type': 'application/xml' }).end(xml);
   return;
  }
  if (req.method === 'PUT' && url.searchParams.has('uploadId') && url.searchParams.has('partNumber')) {
   const uploadId = url.searchParams.get('uploadId')!;
   const partNumber = Number(url.searchParams.get('partNumber'));
   const mp = multiparts.get(uploadId);
   if (!mp || mp.key !== key) return res.writeHead(404).end();
   const body = await buffer(req);
   const etag = `"etag-${uploadId}-${partNumber}-${body.length}"`;
   mp.parts.set(partNumber, { etag, body });
   res.writeHead(200, { ETag: etag }).end();
   return;
  }
  if (req.method === 'POST' && url.searchParams.has('uploadId')) {
   const uploadId = url.searchParams.get('uploadId')!;
   const mp = multiparts.get(uploadId);
   if (!mp || mp.key !== key) return res.writeHead(404).end();
   const xmlBody = (await buffer(req)).toString('utf8');
   const partNums = [...xmlBody.matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map(m => Number(m[1]));
   const combined = Buffer.concat(partNums.map(n => mp.parts.get(n)!.body));
   objects.set(key, combined);
   multiparts.delete(uploadId);
   const xml = `<CompleteMultipartUploadResult><Bucket>private</Bucket><Key>${key.slice('/private/'.length)}</Key><ETag>"final-${uploadId}"</ETag></CompleteMultipartUploadResult>`;
   res.writeHead(200, { 'Content-Type': 'application/xml' }).end(xml);
   return;
  }
  if (req.method === 'DELETE' && url.searchParams.has('uploadId')) {
   const uploadId = url.searchParams.get('uploadId')!;
   multiparts.delete(uploadId);
   aborts++;
   res.writeHead(204).end();
   return;
  }
  if (req.method === 'DELETE') {
   objects.delete(key);
   res.writeHead(204).end();
   return;
  }
  const data = objects.get(key);
  if (!data) return res.writeHead(404).end();
  if (req.method === 'HEAD') {
   res.writeHead(200, { 'Content-Length': String(data.length) }).end();
   return;
  }
  const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
  if (range) {
   rangeGets++;
   const start = Number(range[1]);
   const end = Number(range[2]);
   const slice = data.subarray(start, end + 1);
   res.writeHead(206, {
    'Content-Length': String(slice.length),
    'Content-Range': `bytes ${start}-${end}/${data.length}`
   }).end(slice);
   return;
  }
  fullGets++;
  res.writeHead(200, { 'Content-Length': String(data.length) }).end(data);
 });
 s3.listen(0, '127.0.0.1');
 await once(s3, 'listening');

 const savedEnv = {
  R2_ENDPOINT: process.env.R2_ENDPOINT,
  R2_BUCKET: process.env.R2_BUCKET,
  R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY
 };
 process.env.R2_ENDPOINT = 'http://127.0.0.1:' + (s3.address() as { port: number }).port;
 process.env.R2_BUCKET = 'private';
 process.env.R2_ACCESS_KEY_ID = 'synthetic';
 process.env.R2_SECRET_ACCESS_KEY = 'test-secret';

 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 t.after(async () => {
  r2()?.client.destroy();
  s3.close();
  for (const [k, v] of Object.entries(savedEnv)) {
   if (v === undefined) delete process.env[k];
   else process.env[k] = v;
  }
  await client.close();
  await mongo.stop();
 });

 const store = new Store(client.db('chunked_r2_test'));
 await store.init();
 process.env.AUTH_CODE_SECRET = 'synthetic-chunked-r2-secret-32-bytes';
 const auth = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 const project = await store.createProject(auth.user, { name: 'R2 Video QA' });
 const projectId = String(project._id);
 const userId = String(auth.user._id);

 // 1. Valid 6.1 MiB MP4 uploads via R2 multipart and validates via Range GETs (no full GET!)
 const mp4 = makeLargeMp4(6 * 1024 * 1024 + 100_000, true);
 const session = await createUploadSession(store, { projectId, name: 'r2-demo.mp4', size: mp4.length, userId });
 assert.equal(session.partCount, 2);
 await uploadSessionPart(store, { sessionId: session.id, userId, partNumber: 1, bytes: mp4.subarray(0, UPLOAD_PART_SIZE) });
 await uploadSessionPart(store, { sessionId: session.id, userId, partNumber: 2, bytes: mp4.subarray(UPLOAD_PART_SIZE) });
 const saved = await completeUploadSession(store, { sessionId: session.id, userId });
 assert.equal(saved.type, 'video/mp4');
 assert.equal(saved.size, mp4.length);
 assert.equal(objects.size, 1);
 assert.equal(multiparts.size, 0);
 assert.equal(fullGets, 0, 'MP4 validation should use Range GETs instead of downloading the whole file');
 assert.ok(rangeGets > 0 && rangeGets <= 6, `expected a handful of Range GETs, saw ${rangeGets}`);

 const doc = await store.db.collection('uploads').findOne({ _id: { $exists: true } });
 assert.ok(doc?.bytes?.r2Key);
 assert.ok((await readAsset(doc.bytes)).equals(mp4));
 assert.equal((await storageUsage(store)).usedBytes, mp4.length);

 // 2. Corrupt MP4 completed on R2 is discarded cleanly
 const corrupt = Buffer.concat([
  isoBox('ftyp', Buffer.from('isom\x00\x00\x02\x00isommp41', 'latin1')),
  isoBox('mdat', Buffer.alloc(UPLOAD_PART_SIZE + 50))
 ]);
 const badSession = await createUploadSession(store, { projectId, name: 'bad.mp4', size: corrupt.length, userId });
 await uploadSessionPart(store, { sessionId: badSession.id, userId, partNumber: 1, bytes: corrupt.subarray(0, UPLOAD_PART_SIZE) });
 await uploadSessionPart(store, { sessionId: badSession.id, userId, partNumber: 2, bytes: corrupt.subarray(UPLOAD_PART_SIZE) });
 await assert.rejects(completeUploadSession(store, { sessionId: badSession.id, userId }), { status: 400 });
 assert.equal(objects.size, 1, 'corrupt R2 object was discarded');
 assert.equal((await storageUsage(store)).usedBytes, mp4.length);

 // 3. Aborting an open R2 session calls AbortMultipartUpload
 const aborted = await createUploadSession(store, { projectId, name: 'cancel.mp4', size: UPLOAD_PART_SIZE + 50, userId });
 await uploadSessionPart(store, { sessionId: aborted.id, userId, partNumber: 1, bytes: mp4.subarray(0, UPLOAD_PART_SIZE) });
 assert.equal(multiparts.size, 1);
 await abortUploadSession(store, { sessionId: aborted.id, userId });
 assert.equal(multiparts.size, 0);
 assert.equal(aborts, 1);
});
