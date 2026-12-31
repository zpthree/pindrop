import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, MongoError } from 'mongodb';
import { Store, oid } from '../src/lib/server/store.js';
import { storeUploadWithCallback, uploadType } from '../src/lib/server/uploads.js';
import { readVideoMedia } from '../src/lib/server/video-media.js';
import { storageBreakdown, storageUsage } from '../src/lib/server/storage.js';
import { applyCleanup, previewCleanup } from '../src/lib/server/storage-cleanup.js';
import { withContentLock } from '../src/lib/server/storage-lock.js';
import { noopBillingAdapter, setBillingAdapter } from '../src/lib/server/billing-adapter.js';
import { parseUploadResult } from '../src/lib/app/proof-upload.js';
import { readBoundedBody } from '../src/lib/server/asset-http.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { addTeammate } from './team-fixture.js';

function isoBox(type: string, payload: Buffer, options?: { extendedSize?: boolean; toEof?: boolean }): Buffer {
 const fourcc = Buffer.from(type, 'latin1');
 if (options?.toEof) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(0, 0);
  fourcc.copy(header, 4);
  return Buffer.concat([header, payload]);
 }
 if (options?.extendedSize) {
  const header = Buffer.alloc(16);
  header.writeUInt32BE(1, 0);
  fourcc.copy(header, 4);
  header.writeBigUInt64BE(BigInt(16 + payload.length), 8);
  return Buffer.concat([header, payload]);
 }
 const header = Buffer.alloc(8);
 header.writeUInt32BE(8 + payload.length, 0);
 fourcc.copy(header, 4);
 return Buffer.concat([header, payload]);
}

function ftypPayload(major: string, compatible: string[] = []): Buffer {
 const minor = Buffer.alloc(4);
 return Buffer.concat([
  Buffer.from(major, 'latin1'),
  minor,
  ...compatible.map(brand => Buffer.from(brand, 'latin1'))
 ]);
}

function makeHdlr(handlerType: string): Buffer {
 const payload = Buffer.alloc(24);
 Buffer.from(handlerType, 'latin1').copy(payload, 8);
 return isoBox('hdlr', payload);
}

function makeMoov(handlerTypes: string[] = ['vide'], options?: { extendedSize?: boolean }): Buffer {
 const traks = handlerTypes.map(handler => isoBox('trak', isoBox('mdia', makeHdlr(handler))));
 return isoBox('moov', Buffer.concat([isoBox('mvhd', Buffer.alloc(32)), ...traks]), options);
}

function makeMp4(major = 'isom', compatible = ['iso2', 'avc1', 'mp41'], extraBoxes?: Buffer[]): Buffer {
 return Buffer.concat([
  isoBox('ftyp', ftypPayload(major, compatible)),
  ...(extraBoxes ?? [makeMoov(['vide']), isoBox('mdat', Buffer.from('video-frame'))])
 ]);
}

function ebmlVintSize(value: number): Buffer {
 if (value < 0x7f) return Buffer.from([0x80 | value]);
 if (value < 0x3fff) return Buffer.from([0x40 | (value >> 8), value & 0xff]);
 if (value < 0x1fffff) return Buffer.from([0x20 | (value >> 16), (value >> 8) & 0xff, value & 0xff]);
 if (value < 0x0fffffff) {
  return Buffer.from([0x10 | (value >> 24), (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]);
 }
 throw new Error('Test helper only encodes sizes < 268435455');
}

function ebmlEl(idBytes: number[], payload: Buffer, unknownSize = false): Buffer {
 const size = unknownSize
  ? Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])
  : ebmlVintSize(payload.length);
 return Buffer.concat([Buffer.from(idBytes), size, payload]);
}

function makeWebmTracks(trackTypes: number[] = [1]): Buffer {
 const entries = trackTypes.map((trackType, idx) =>
  ebmlEl([0xae], Buffer.concat([
   ebmlEl([0xd7], Buffer.from([idx + 1])),
   ebmlEl([0x83], Buffer.from([trackType]))
  ]))
 );
 return ebmlEl([0x16, 0x54, 0xae, 0x6b], Buffer.concat(entries));
}

function makeWebm(options?: {
 docType?: string;
 unknownSegmentSize?: boolean;
 unknownClusterSize?: boolean;
 includeVoid?: boolean;
 omitSegment?: boolean;
 omitTracks?: boolean;
 omitCluster?: boolean;
 trackTypes?: number[];
 clusterPayload?: Buffer;
 rawSegmentPayload?: Buffer;
}): Buffer {
 const docTypeBytes = Buffer.from(options?.docType ?? 'webm', 'latin1');
 const docTypeEl = ebmlEl([0x42, 0x82], docTypeBytes);
 const ebmlHeader = ebmlEl([0x1a, 0x45, 0xdf, 0xa3], docTypeEl);
 const parts: Buffer[] = [ebmlHeader];
 if (options?.includeVoid) {
  parts.push(ebmlEl([0xec], Buffer.alloc(4)));
 }
 if (!options?.omitSegment) {
  let segPayload: Buffer;
  if (options?.rawSegmentPayload !== undefined) {
   segPayload = options.rawSegmentPayload;
  } else {
   const segChildren: Buffer[] = [];
   if (!options?.omitTracks) {
    segChildren.push(makeWebmTracks(options?.trackTypes ?? [1]));
   }
   if (!options?.omitCluster) {
    const clusterData = options?.clusterPayload ?? Buffer.from([0xe7, 0x81, 0x00, 0xa3, 0x85, 0x81, 0x00, 0x00, 0x80, 0xaa]);
    segChildren.push(ebmlEl([0x1f, 0x43, 0xb6, 0x75], clusterData, Boolean(options?.unknownClusterSize)));
   }
   segPayload = Buffer.concat(segChildren);
  }
  parts.push(ebmlEl([0x18, 0x53, 0x80, 0x67], segPayload, Boolean(options?.unknownSegmentSize)));
 }
 return Buffer.concat(parts);
}

test('video container validation accepts valid MP4, MOV, and WebM and fails closed on audio-only, oversized ftyp, or malformed files', () => {
 assert.deepEqual(readVideoMedia(makeMp4()), { type: 'video/mp4' });
 assert.equal(uploadType(makeMp4()), 'video/mp4');
 assert.equal(uploadType(makeMp4('mp42', ['mp42', 'isom'])), 'video/mp4');
 assert.equal(uploadType(makeMp4('M4V ', ['M4V ', 'mp42'])), 'video/mp4');
 // Fragmented MP4 (moov + moof + mdat) and extended 64-bit / EOF box sizes
 assert.equal(
  uploadType(makeMp4('isom', ['iso5', 'dash'], [
   makeMoov(['vide'], { extendedSize: true }),
   isoBox('moof', Buffer.from('traf')),
   isoBox('mdat', Buffer.from('fragment-frame'), { toEof: true })
  ])),
  'video/mp4'
 );
 // QuickTime MOV
 assert.equal(uploadType(makeMp4('qt  ', ['qt  '])), 'video/quicktime');

 // Standard WebM and unknown-size Segment/Cluster WebM (Playwright / MediaRecorder format)
 assert.equal(uploadType(makeWebm()), 'video/webm');
 assert.equal(uploadType(makeWebm({ unknownSegmentSize: true, unknownClusterSize: true })), 'video/webm');
 assert.equal(uploadType(makeWebm({ docType: 'webm\x00\x00', includeVoid: true })), 'video/webm');

 // Non-video ISOBMFF (AVIF, HEIC, M4A) and non-WebM EBML (Matroska) are rejected as unsupported formats
 for (const nonVideo of [
  makeMp4('avif', ['avif', 'mif1', 'isom']),
  makeMp4('heic', ['heic', 'mif1']),
  makeMp4('M4A ', ['M4A ', 'isom', 'mp42']),
  makeWebm({ docType: 'matroska' }),
  Buffer.from('<video src=x onerror=alert(1)>')
 ]) {
  assert.equal(readVideoMedia(nonVideo), null);
  assert.throws(() => uploadType(nonVideo), { status: 400 });
 }

 // Oversized ftyp box (memory DoS regression) is rejected immediately without heap bloat
 const giantFtyp = Buffer.concat([
  isoBox('ftyp', Buffer.concat([Buffer.from('isom\x00\x00\x00\x00', 'latin1'), Buffer.alloc(1024 * 1024, 0x61)])),
  makeMoov(['vide']),
  isoBox('mdat', Buffer.from('frame'))
 ]);
 assert.throws(() => readVideoMedia(giantFtyp), { status: 400 });

 // Box-budget overflow with unparsed tail bytes fails closed
 const manyFreeBoxes = Array.from({ length: 32769 }, () => isoBox('free', Buffer.alloc(0)));
 const tooManyBoxes = makeMp4('isom', ['mp41'], [makeMoov(['vide']), isoBox('mdat', Buffer.from('frame')), ...manyFreeBoxes]);
 assert.throws(() => readVideoMedia(tooManyBoxes), { status: 400 });

 // MP4 with a truncated sibling child after hdlr('vide') fails closed
 const truncatedAfterVide = makeMp4('isom', ['mp41'], [
  isoBox('moov', isoBox('trak', isoBox('mdia', Buffer.concat([makeHdlr('vide'), Buffer.from([0x00, 0x00, 0x00, 0x20, 0x6d, 0x69, 0x6e, 0x66])])))),
  isoBox('mdat', Buffer.from('frame'))
 ]);
 assert.throws(() => readVideoMedia(truncatedAfterVide), { status: 400 });

 // WebM with invalid 1-byte Cluster payload, malformed SimpleBlock/BlockGroup, malformed 2nd Cluster, or trailing garbage fails closed
 assert.throws(() => readVideoMedia(makeWebm({ clusterPayload: Buffer.from([0x42]) })), { status: 400 });
 assert.throws(() => readVideoMedia(makeWebm({ clusterPayload: ebmlEl([0xa3], Buffer.from([0x80, 0x00, 0x00, 0x80, 0xff])) })), { status: 400 }); // TrackNumber 0
 assert.throws(() => readVideoMedia(makeWebm({ clusterPayload: ebmlEl([0xa3], Buffer.from([0x81, 0x00, 0x00, 0x80])) })), { status: 400 }); // header only, 0 payload bytes
 assert.throws(() => readVideoMedia(makeWebm({ clusterPayload: ebmlEl([0xa0], Buffer.from([0x01, 0x02])) })), { status: 400 }); // bogus BlockGroup
 assert.throws(() => readVideoMedia(makeWebm({
  rawSegmentPayload: Buffer.concat([
   makeWebmTracks([1]),
   ebmlEl([0x1f, 0x43, 0xb6, 0x75], ebmlEl([0xa3], Buffer.from([0x81, 0x00, 0x00, 0x80, 0xaa]))),
   ebmlEl([0x1f, 0x43, 0xb6, 0x75], Buffer.from([0x42])) // malformed second cluster
  ])
 })), { status: 400 });
 assert.throws(() => readVideoMedia(Buffer.concat([makeWebm(), Buffer.from('trailing-garbage')])), { status: 400 });

 // Valid WebM with BlockGroup containing a valid Block passes
 assert.equal(
  uploadType(makeWebm({
   clusterPayload: Buffer.concat([
    ebmlEl([0xe7], Buffer.from([0x00])),
    ebmlEl([0xa0], ebmlEl([0xa1], Buffer.from([0x81, 0x00, 0x00, 0x80, 0xaa])))
   ])
  })),
  'video/webm'
 );

 // Audio-only, trackless, media-less, or corrupt containers fail closed
 for (const corrupt of [
  isoBox('ftyp', ftypPayload('isom', ['mp41'])), // missing moov & mdat
  makeMp4('isom', ['mp41'], [makeMoov(['soun']), isoBox('mdat', Buffer.from('audio-only'))]), // audio-only MP4
  makeMp4('isom', ['mp41'], [isoBox('moov', Buffer.from('mvhd')), isoBox('mdat', Buffer.from('data'))]), // invalid moov children
  makeMp4('isom', ['mp41'], [makeMoov(['vide'])]), // missing mdat
  makeMp4('isom', ['mp41'], [makeMoov(['vide']), isoBox('moof', Buffer.from('traf'))]), // moof without mdat
  makeMp4('isom', ['mp41'], [isoBox('mdat', Buffer.from('data'))]), // missing moov
  Buffer.concat([makeMp4(), Buffer.from('trailing')]), // trailing garbage
  makeMp4().subarray(0, 26), // truncated box
  makeWebm({ omitSegment: true }), // missing Segment
  makeWebm({ rawSegmentPayload: Buffer.alloc(0), unknownSegmentSize: true }), // empty Segment
  makeWebm({ trackTypes: [2] }), // audio-only WebM
  makeWebm({ omitTracks: true }), // WebM missing Tracks
  makeWebm({ omitCluster: true }), // WebM missing Cluster
  makeWebm({ rawSegmentPayload: Buffer.from([0x15, 0x49, 0xa9, 0x66, 0x81, 0x00]) }), // Info-only WebM
  Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82]) // truncated EBML header
 ]) {
  assert.throws(() => readVideoMedia(corrupt), { status: 400 });
  assert.throws(() => uploadType(corrupt), { status: 400 });
 }
});

test('parseUploadResult validates upload response shapes and rejects malformed payloads', () => {
 assert.deepEqual(
  parseUploadResult({ id: 'a'.repeat(24), name: 'demo.webm', type: 'video/webm', size: 123, page: 'https://x.test/files/' + 'a'.repeat(24) }, 'proj1'),
  {
   id: 'a'.repeat(24),
   name: 'demo.webm',
   page: 'https://x.test/files/' + 'a'.repeat(24),
   label: 'demo.webm',
   projectId: 'proj1'
  }
 );
 for (const bad of [null, undefined, '<html>ok</html>', [], {}, { id: '1' }, { id: '1', name: '', page: '/p' }, { id: '1', name: 'a', page: 123 }]) {
  assert.throws(() => parseUploadResult(bad, 'proj1'), /Unexpected response/);
 }
});

test('readBoundedBody distinguishes server BODY_SIZE_LIMIT rejections from route limit violations', async () => {
 const serverLimitStream = () => new ReadableStream<Uint8Array>({
  start(controller) {
   controller.error(Object.assign(new Error('Payload Too Large'), {
    status: 413,
    text: 'Content-length of 90600000 exceeds limit of 11000000 bytes.'
   }));
  }
 });
 const serverLimitedReq = new Request('http://localhost/api/uploads', {
  method: 'POST',
  headers: { 'content-length': '90600000' },
  duplex: 'half',
  body: serverLimitStream()
 } as RequestInit);
 await assert.rejects(
  readBoundedBody(serverLimitedReq, 100 * 1024 * 1024, 'Files must be 100 MB or smaller', 'Choose a file'),
  (cause: any) => cause?.status === 413 && cause?.code === 'SERVER_BODY_LIMIT' && /configured request size limit/i.test(cause?.message)
 );

 const oversizedReq = new Request('http://localhost/api/uploads', {
  method: 'POST',
  headers: { 'content-length': String(100 * 1024 * 1024 + 1) },
  body: new Uint8Array(1)
 });
 await assert.rejects(
  readBoundedBody(oversizedReq, 100 * 1024 * 1024, 'Files must be 100 MB or smaller', 'Choose a file'),
  (cause: any) => cause?.status === 413 && cause?.message === 'Files must be 100 MB or smaller'
 );
});

test('HTTP and SSR routes support uploading, streaming, storing, and reviewing video proofs', async () => {
 const origin = 'http://localhost:5298';
 const pepper = 'synthetic-video-http-test-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('video_uploads_http_test'));
 await store.init();
 process.env.AUTH_CODE_SECRET = pepper;

 const auth = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 const project = await store.createProject(auth.user, { name: 'Video QA' });
 const projectId = String(project._id);

 const app = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5298', '--strictPort'],
  {
   env: {
    ...process.env,
    APP_ENV: 'development',
    NODE_ENV: 'development',
    AUTH_CODE_SECRET: pepper,
    APP_ORIGIN: origin,
    MONGODB_URI: mongo.getUri(),
    MONGODB_DATABASE: 'video_uploads_http_test'
   },
   stdio: 'ignore'
  }
 );

 const headers = { Cookie: 'feedback_session=' + auth.token, Origin: origin, 'Content-Type': 'application/json' };
 const pngBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64'
 );
 const pngDataUrl = 'data:image/png;base64,' + pngBytes.toString('base64');

 try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
   try { ready = (await fetch(origin + '/api/me')).status === 401; } catch {}
   if (ready) break;
   await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'dev server became ready');

  const webmBytes = makeWebm({ unknownSegmentSize: true, unknownClusterSize: true });
  const mp4Bytes = makeMp4();
  const largeWebmBytes = makeWebm({
   unknownSegmentSize: true,
   unknownClusterSize: true,
   clusterPayload: Buffer.concat([
    ebmlEl([0xe7], Buffer.from([0x00])),
    ebmlEl([0xa3], Buffer.concat([Buffer.from([0x81, 0x00, 0x00, 0x80]), Buffer.alloc(11 * 1024 * 1024, 0x42)]))
   ])
  });

  const uploadFile = async (name: string, bytes: Buffer) => {
   const res = await fetch(origin + '/api/uploads?' + new URLSearchParams({ projectId, name }), {
    method: 'POST',
    headers: { Origin: origin, Cookie: headers.Cookie, 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(bytes)
   });
   assert.equal(res.status, 201);
   return res.json();
  };

  const uploadedWebm = await uploadFile('checkout-test.webm', webmBytes);
  assert.equal(uploadedWebm.type, 'video/webm');
  assert.equal(uploadedWebm.size, webmBytes.length);

  const uploadedMp4 = await uploadFile('screen-recording.mp4', mp4Bytes);
  assert.equal(uploadedMp4.type, 'video/mp4');

  // Large video (> 10 MB) streams into GridFS and supports Range requests for seeking
  const uploadedLarge = await uploadFile('long-recording.webm', largeWebmBytes);
  assert.equal(uploadedLarge.type, 'video/webm');
  const largeDoc = await store.db.collection('uploads').findOne({ _id: oid(uploadedLarge.id) });
  assert.ok(largeDoc?.gridfsId && !largeDoc.bytes);

  const largeContentUrl = origin + '/files/' + uploadedLarge.id + '/content';
  const rangeRes = await fetch(largeContentUrl, {
   headers: { Cookie: headers.Cookie, Range: 'bytes=0-3' }
  });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get('content-type'), 'video/webm');
  assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
  assert.equal(rangeRes.headers.get('content-range'), `bytes 0-3/${largeWebmBytes.length}`);
  assert.deepEqual(Buffer.from(await rangeRes.arrayBuffer()), Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));

  const headRes = await fetch(largeContentUrl, { method: 'HEAD', headers: { Cookie: headers.Cookie } });
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get('content-length'), String(largeWebmBytes.length));

  // Storage accounting counts both inline and GridFS videos under media.videos
  await store.db.collection('organizationStorage').deleteMany({});
  const breakdown = await storageBreakdown(store);
  assert.equal(breakdown.media.videos.count, 3);
  assert.equal(breakdown.media.videos.bytes, webmBytes.length + mp4Bytes.length + largeWebmBytes.length);
  assert.equal((await storageUsage(store)).usedBytes, breakdown.mediaBytes);
  const storageHtml = await (await fetch(origin + '/storage', { headers: { Cookie: headers.Cookie } })).text();
  assert.match(storageHtml, /<th[^>]*>Videos<\/th>/);

  // Attach uploaded video to a proof
  const proofRes = await fetch(origin + '/api/proofs', {
   method: 'POST',
   headers,
   body: JSON.stringify({
    projectId,
    title: 'Checkout Flow Video Proof',
    pages: [uploadedWebm.page],
    fileLabels: { [uploadedWebm.id]: 'Playwright Checkout Recording' }
   })
  });
  assert.equal(proofRes.status, 201);
  const proof = await proofRes.json();

  // Workspace viewer renders video loading shell, content link, and timestamp note tool
  const viewerHtml = await (await fetch(origin + `/files/${uploadedWebm.id}?proofId=${proof._id}`, {
   headers: { Cookie: headers.Cookie }
  })).text();
  assert.ok(viewerHtml.includes('Playwright Checkout Recording'));
  assert.ok(viewerHtml.includes(`/files/${uploadedWebm.id}/content`));
  assert.ok(viewerHtml.includes('Add timestamp note'));
  assert.ok(!viewerHtml.includes('Inline preview isn’t available'));

  // Create a timestamped issue with captured frame screenshot on the video
  const issueRes = await fetch(origin + '/api/reports', {
   method: 'POST',
   headers,
   body: JSON.stringify({
    projectId,
    proofId: proof._id,
    title: 'Total flashes NaN during coupon apply',
    description: 'Visible right after clicking Apply.',
    environment: 'files',
    screenshot: pngDataUrl,
    fileFeedback: {
     source: 'upload',
     fileId: uploadedWebm.id,
     pin: { x: 0.5, y: 0.5, timestamp: 14.2 }
    }
   })
  });
  assert.equal(issueRes.status, 201);
  const issue = await issueRes.json();
  assert.equal(issue.fileFeedback.mediaKind, 'video');
  assert.equal(issue.fileFeedback.pin.timestamp, 14.2);
  assert.equal(issue.hasScreenshot, true);

  // Issue detail page shows timestamp badge and file viewer link without misleading spatial Pin (50%, 50%)
  const issueHtml = await (await fetch(origin + `/issues/${issue._id}`, {
   headers: { Cookie: headers.Cookie }
  })).text();
  assert.ok(issueHtml.includes('0:14'));
  assert.ok(issueHtml.includes('Open in file viewer'));
  assert.ok(issueHtml.includes(`/files/${uploadedWebm.id}?pin=${issue._id}`));
  assert.ok(!issueHtml.includes('Pin (50%, 50%)'));

  // External review guide supports video streaming and timestamped reviewer issues
  const guideRes = await fetch(origin + '/api/review-requests', {
   method: 'POST',
   headers,
   body: JSON.stringify({ proofId: proof._id, recipients: ['qa@external.test'] })
  });
  assert.equal(guideRes.status, 201);
  const guide = await guideRes.json();
  const reviewToken = new URL(guide.url).pathname.split('/').at(-1)!;

  const reviewerHtml = await (await fetch(origin + `/files/${uploadedWebm.id}?review=${reviewToken}&email=qa@external.test`)).text();
  assert.ok(reviewerHtml.includes('Playwright Checkout Recording'));
  assert.ok(reviewerHtml.includes('Mark current timestamp'));
  assert.ok(reviewerHtml.includes('Mark timestamp'));
  assert.ok(!reviewerHtml.includes('checkout-test.webm'));

  const sharedRange = await fetch(origin + `/files/${uploadedWebm.id}/content?review=${reviewToken}`, {
   headers: { Range: 'bytes=0-3' }
  });
  assert.equal(sharedRange.status, 206);
  assert.equal(sharedRange.headers.get('content-type'), 'video/webm');

  const reviewerPost = await fetch(origin + `/files/${uploadedWebm.id}?review=${reviewToken}`, {
   method: 'POST',
   headers: { Origin: origin },
   body: new URLSearchParams({
    title: 'Button stays disabled after retry',
    description: 'Happens around 0:08 in the video.',
    email: 'qa@external.test',
    name: 'External QA',
    pin: JSON.stringify({ x: 0.5, y: 0.5, timestamp: 8.5 }),
    screenshot: pngDataUrl
   })
  });
  assert.equal(reviewerPost.status, 200);
  const guestIssue = await store.db.collection('reports').findOne({ title: 'Button stays disabled after retry' });
  assert.ok(guestIssue);
  assert.equal(guestIssue.proofId, proof._id);
  assert.equal(guestIssue.fileFeedback.mediaKind, 'video');
  assert.deepEqual(guestIssue.fileFeedback.pin, { x: 0.5, y: 0.5, timestamp: 8.5 });
  assert.equal(guestIssue.hasScreenshot, true);

  // Video revisions work (MP4 revision replacing WebM) and allow frame screenshot capture
  const revRes = await fetch(origin + `/api/proofs/${proof._id}/file-revisions`, {
   method: 'POST',
   headers,
   body: JSON.stringify({ currentFileId: uploadedWebm.id, fileId: uploadedMp4.id, source: 'upload' })
  });
  assert.equal(revRes.status, 201);
  assert.equal((await revRes.json()).number, 2);

  const frameRes = await fetch(origin + `/api/reports/${issue._id}/screenshot`, {
   method: 'POST',
   headers,
   body: JSON.stringify({
    screenshot: pngDataUrl,
    screenshotSource: { proofId: proof._id, fileId: uploadedMp4.id }
   })
  });
  assert.equal(frameRes.status, 201);
  assert.deepEqual((await frameRes.json()).screenshotSource, { fileId: uploadedMp4.id, revisionNumber: 2 });
 } finally {
  if (app.exitCode === null) {
   const done = new Promise(resolve => app.once('exit', resolve));
   app.kill('SIGTERM');
   await done;
  }
  await client.close();
  await mongo.stop();
 }
});

test('MCP and API v1 video workflows support Playwright recordings, atomic idempotency, write-only redaction, CORS, and cleanup', async () => {
 const origin = 'http://127.0.0.1:5299';
 const endpoint = new URL('/mcp', origin);
 const pepper = 'synthetic-mcp-video-test-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('mcp_video_test'));
 await store.init();
 process.env.AUTH_CODE_SECRET = pepper;
 process.env.APP_ORIGIN = origin;

 const adminAuth = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 await addTeammate(store, 'member@example.test', 'admin@example.test');
 const memberAuth = (await store.consumeLogin(await store.issueLogin('member@example.test'), 'admin@example.test'))!;
 const project = await store.createProject(adminAuth.user, { name: 'Checkout' });
 const projectId = String(project._id);
 const otherProject = await store.createProject(adminAuth.user, { name: 'Billing' });
 const otherProjectId = String(otherProject._id);

 const personalMcp = await store.createApiKey(memberAuth.user, {
  name: 'Playwright Agent',
  projectId,
  scopes: ['issues:read', 'issues:write']
 }, 'personal');
 const writeOnlyMcp = await store.createApiKey(memberAuth.user, {
  name: 'Write-only Agent',
  projectId,
  scopes: ['issues:write']
 }, 'personal');
 const revocableMcp = await store.createApiKey(memberAuth.user, {
  name: 'Temp Agent',
  projectId,
  scopes: ['issues:write']
 }, 'personal');
 const apiKey = await store.createApiKey(adminAuth.user, {
  name: 'CI Runner',
  projectId,
  scopes: ['issues:read', 'issues:write']
 });
 const writeOnlyApiKey = await store.createApiKey(adminAuth.user, {
  name: 'Write-only CI',
  projectId,
  scopes: ['issues:write']
 });

 const app = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5299', '--strictPort'],
  {
   env: {
    ...process.env,
    APP_ENV: 'development',
    NODE_ENV: 'development',
    AUTH_CODE_SECRET: pepper,
    APP_ORIGIN: origin,
    MONGODB_URI: mongo.getUri(),
    MONGODB_DATABASE: 'mcp_video_test',
    ALLOWED_EMAIL_DOMAINS: 'example.test'
   },
   stdio: 'ignore'
  }
 );

 const mcpClients: Client[] = [];
 const connectMcp = async (token: string) => {
  const mcp = new Client({ name: 'playwright-agent', version: '1.0.0' });
  mcpClients.push(mcp);
  await mcp.connect(new StreamableHTTPClientTransport(endpoint, {
   requestInit: { headers: { Authorization: 'Bearer ' + token } }
  }));
  return mcp;
 };
 const callTool = async (mcp: Client, name: string, args: Record<string, unknown>) => {
  const res: any = await mcp.callTool({ name, arguments: args });
  assert.ok(!res.isError, `Tool ${name} failed: ${res.content?.[0]?.text}`);
  return res.structuredContent;
 };

 try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
   try { ready = (await fetch(origin + '/api/me')).status === 401; } catch {}
   if (ready) break;
   await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'dev server became ready');

  const mcp = await connectMcp(personalMcp.token);
  const writeMcp = await connectMcp(writeOnlyMcp.token);
  const fnkMcp = await connectMcp(apiKey.token);
  const revocableClient = await connectMcp(revocableMcp.token);
  const webmBytes = makeWebm({ unknownSegmentSize: true, unknownClusterSize: true });
  const mp4Bytes = makeMp4();

  // 1. Filename with spaces/quotes/shell metacharacters is never interpolated into curlExample
  const trickyName = `demo 'quoted' $(id) \`whoami\`; rm -rf.webm`;
  const prep1 = await callTool(mcp, 'prepare_video_upload', { filename: trickyName });
  assert.ok(prep1.uploadUrl.startsWith(origin + '/api/v1/video-uploads/'));
  assert.equal(prep1.filename, trickyName);
  assert.ok(!prep1.curlExample.includes('$(id)'));
  assert.ok(!prep1.curlExample.includes('whoami'));
  assert.ok(prep1.curlExample.includes('--data-binary @/path/to/recording.webm'));

  // Bare curl-style POST (no Origin, default form Content-Type, no Bearer header) succeeds
  const up1Res = await fetch(prep1.uploadUrl, {
   method: 'POST',
   headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
   body: new Uint8Array(webmBytes)
  });
  assert.equal(up1Res.status, 201);
  const up1 = await up1Res.json();
  assert.equal(up1.mimeType, 'video/webm');
  assert.equal(up1.name, trickyName);
  assert.ok(up1.viewerUrl.endsWith('/files/' + up1.fileId));

  // Replaying the single-use upload URL is rejected
  const replay = await fetch(prep1.uploadUrl, {
   method: 'POST',
   headers: { 'Content-Type': 'application/octet-stream' },
   body: new Uint8Array(webmBytes)
  });
  assert.equal(replay.status, 401);

  // Revoking the key invalidates a previously minted upload URL
  const prepRevoked = await callTool(revocableClient, 'prepare_video_upload', { filename: 'revoked.webm' });
  await store.revokeMcpKey(memberAuth.user, String(revocableMcp.key._id));
  const afterRevoke = await fetch(prepRevoked.uploadUrl, {
   method: 'POST',
   headers: { 'Content-Type': 'application/octet-stream' },
   body: new Uint8Array(webmBytes)
  });
  assert.equal(afterRevoke.status, 401);

  // Non-video payload is rejected
  const prepBad = await callTool(mcp, 'prepare_video_upload', { filename: 'not-a-video.webm' });
  const badUpload = await fetch(prepBad.uploadUrl, {
   method: 'POST',
   headers: { 'Content-Type': 'application/octet-stream' },
   body: Buffer.from('<script>alert(1)</script>')
  });
  assert.equal(badUpload.status, 400);

  // 2. Agent creates an issue with the uploaded Playwright recording attached
  const created = await callTool(mcp, 'create_issue', {
   title: 'Checkout coupon breaks total',
   summary: 'Recorded failing Playwright run.',
   page: 'https://checkout.example.test/cart',
   videos: [{ fileId: up1.fileId, caption: 'Before: coupon fails to apply' }],
   idempotencyKey: 'pw-run-1'
  });
  assert.equal(created.created, true);
  assert.equal(created.videoCount, 1);

  // Write-only duplicate create_issue does NOT leak existing videoCount
  const writeDupCreate = await callTool(writeMcp, 'create_issue', {
   title: 'Checkout coupon breaks total',
   summary: 'Retry.',
   page: 'https://checkout.example.test/cart',
   videos: [{ fileId: up1.fileId, caption: 'Retry' }],
   idempotencyKey: 'pw-run-1'
  });
  assert.equal(writeDupCreate.created, false);
  assert.equal('videoCount' in writeDupCreate, false);

  // 3. Auto-attach via prepare_video_upload(issue=...) + retry idempotency without orphaned upload or double billing
  const usageBeforeAttach = (await storageUsage(store)).usedBytes;
  const prep2 = await callTool(mcp, 'prepare_video_upload', {
   issue: created.url,
   filename: 'checkout-fixed.mp4',
   caption: 'After: coupon applies cleanly',
   idempotencyKey: 'pw-fix-video-1'
  });
  const prep2RetryRead = await callTool(mcp, 'prepare_video_upload', {
   issue: created.url,
   filename: 'checkout-fixed-retry.mp4',
   caption: 'Retry should reuse original',
   idempotencyKey: 'pw-fix-video-1'
  });
  const prep2RetryWriteOnly = await callTool(writeMcp, 'prepare_video_upload', {
   issue: created.url,
   filename: 'checkout-fixed-wo.mp4',
   caption: 'Write-only retry',
   idempotencyKey: 'pw-fix-video-1'
  });

  const up2Res = await fetch(prep2.uploadUrl, {
   method: 'POST',
   headers: { 'Content-Type': 'application/octet-stream' },
   body: new Uint8Array(mp4Bytes)
  });
  assert.equal(up2Res.status, 201);
  const up2 = await up2Res.json();
  assert.equal(up2.created, true);
  assert.equal(up2.attached, true);
  assert.equal(up2.issueId, created.id);
  const usageAfterOneAttach = (await storageUsage(store)).usedBytes;
  assert.equal(usageAfterOneAttach, usageBeforeAttach + mp4Bytes.length);

  // Second upload with the same idempotencyKey returns 200 + winning fileId (for read+write) without storing or charging again
  const retryReadRes = await fetch(prep2RetryRead.uploadUrl, {
   method: 'POST',
   headers: { 'Content-Type': 'application/octet-stream' },
   body: new Uint8Array(mp4Bytes)
  });
  assert.equal(retryReadRes.status, 200);
  const retryRead = await retryReadRes.json();
  assert.equal(retryRead.created, false);
  assert.equal(retryRead.fileId, up2.fileId);
  assert.equal((await storageUsage(store)).usedBytes, usageAfterOneAttach);
  assert.equal(await store.db.collection('uploads').countDocuments(store.scope), 2);

  // Write-only token upload hitting existing idempotencyKey returns 200 WITHOUT leaking winning fileId/name/size
  const retryWoRes = await fetch(prep2RetryWriteOnly.uploadUrl, {
   method: 'POST',
   headers: { 'Content-Type': 'application/octet-stream' },
   body: new Uint8Array(mp4Bytes)
  });
  assert.equal(retryWoRes.status, 200);
  const retryWo = await retryWoRes.json();
  assert.equal(retryWo.created, false);
  assert.equal(retryWo.attached, true);
  assert.equal('fileId' in retryWo, false);
  assert.equal('name' in retryWo, false);
  assert.equal((await storageUsage(store)).usedBytes, usageAfterOneAttach);

  // Write-only REST POST /api/v1/issues with an existing same-project video redacts stored video metadata
  const writeRestCreateRes = await fetch(origin + '/api/v1/issues', {
   method: 'POST',
   headers: { Authorization: 'Bearer ' + writeOnlyApiKey.token, 'Content-Type': 'application/json' },
   body: JSON.stringify({
    title: 'Write-only create with existing video',
    page: 'https://checkout.example.test/write-only-video',
    videos: [{ fileId: up1.fileId, caption: 'Attached by write-only key' }]
   })
  });
  assert.equal(writeRestCreateRes.status, 201);
  const writeRestCreated = await writeRestCreateRes.json();
  assert.equal(writeRestCreated.created, true);
  assert.deepEqual(writeRestCreated.issue.videos, [{ fileId: up1.fileId, caption: 'Attached by write-only key' }]);
  assert.equal('name' in writeRestCreated.issue.videos[0], false);
  assert.equal('contentUrl' in writeRestCreated.issue.videos[0], false);

  // Conflicting fileId (attachment A) + externalId (attachment B) rejects with 409
  const conflictRes = await fetch(origin + `/api/v1/issues/${created.id}/videos`, {
   method: 'POST',
   headers: { Authorization: 'Bearer ' + apiKey.token, 'Content-Type': 'application/json' },
   body: JSON.stringify({ fileId: up1.fileId, externalId: 'mcp:pw-fix-video-1' })
  });
  assert.equal(conflictRes.status, 409);
  assert.equal((await conflictRes.json()).code, 'IDEMPOTENCY_CONFLICT');

  // Write-only attach_issue_video & REST POST /api/v1/issues/:id/videos redact existing metadata on duplicate
  const writeDupAttachMcp = await callTool(writeMcp, 'attach_issue_video', {
   issue: created.id,
   fileId: up2.fileId,
   idempotencyKey: 'pw-fix-video-1'
  });
  assert.equal(writeDupAttachMcp.created, false);
  assert.equal('video' in writeDupAttachMcp, false);
  assert.equal('fileId' in writeDupAttachMcp, false);

  const writeDupAttachRest = await fetch(origin + `/api/v1/issues/${created.id}/videos`, {
   method: 'POST',
   headers: { Authorization: 'Bearer ' + writeOnlyApiKey.token, 'Content-Type': 'application/json' },
   body: JSON.stringify({ fileId: up2.fileId, externalId: 'mcp:pw-fix-video-1' })
  });
  assert.equal(writeDupAttachRest.status, 200);
  const writeDupRestBody = await writeDupAttachRest.json();
  assert.equal(writeDupRestBody.created, false);
  assert.equal('video' in writeDupRestBody, false);
  assert.equal('fileId' in writeDupRestBody, false);

  // 5. Personal MCP key omits unusable REST contentUrl; fnk_ MCP key includes contentUrl
  const fetchedPersonal = await callTool(mcp, 'get_issue', { issue: created.url });
  assert.equal(fetchedPersonal.issue.hasVideo, true);
  assert.equal(fetchedPersonal.issue.videoCount, 2);
  assert.equal('contentUrl' in fetchedPersonal.issue.videos[0], false);
  assert.ok(fetchedPersonal.issue.videos[0].viewerUrl.endsWith('/files/' + up1.fileId));

  const fetchedFnk = await callTool(fnkMcp, 'get_issue', { issue: created.url });
  assert.ok(fetchedFnk.issue.videos[0].contentUrl.endsWith(`/api/v1/issues/${created.id}/videos/${up1.fileId}`));

  // 6. Issue deletion revokes issue-bound upload tokens and never charges quota for deleted-issue tokens
  const doomed = await callTool(mcp, 'create_issue', {
   title: 'Doomed issue',
   summary: 'Will be deleted before upload.',
   page: 'https://checkout.example.test/doomed'
  });
  const doomedPrep = await callTool(mcp, 'prepare_video_upload', {
   issue: doomed.id,
   filename: 'late.webm'
  });
  const deletePlan = await previewCleanup(store, adminAuth.user, {
   ...store.scope,
   kind: 'issue',
   id: doomed.id,
   mode: 'delete'
  });
  await applyCleanup(store, adminAuth.user, { ...store.scope, ...deletePlan });
  const lateUpload = await fetch(doomedPrep.uploadUrl, {
   method: 'POST',
   headers: { 'Content-Type': 'application/octet-stream' },
   body: new Uint8Array(webmBytes)
  });
  assert.equal(lateUpload.status, 401);
  assert.equal((await storageUsage(store)).usedBytes, usageAfterOneAttach);
  assert.equal(await store.db.collection('uploads').countDocuments(store.scope), 2);

  // 7. Issue page renders attached videos inline with captions and viewer links
  const issueHtml = await (await fetch(origin + `/issues/${created.id}`, {
   headers: { Cookie: 'feedback_session=' + adminAuth.token }
  })).text();
  assert.ok(issueHtml.includes('Before: coupon fails to apply'));
  assert.ok(issueHtml.includes('After: coupon applies cleanly'));
  assert.ok(issueHtml.includes(`/files/${up1.fileId}/content`));
  assert.ok(issueHtml.includes(`/files/${up2.fileId}/content`));
  assert.ok(issueHtml.includes('Open in file viewer'));

  // 8. Direct API v1 endpoints + CORS Range preflight, suffix ranges, and 416
  const apiHeaders = { Authorization: 'Bearer ' + apiKey.token };
  const apiUploadRes = await fetch(origin + '/api/v1/videos?name=smoke.webm', {
   method: 'POST',
   headers: { ...apiHeaders, 'Content-Type': 'application/octet-stream' },
   body: new Uint8Array(webmBytes)
  });
  assert.equal(apiUploadRes.status, 201);
  const apiUpload = await apiUploadRes.json();

  const wrongProjectRes = await fetch(origin + `/api/v1/videos?projectId=${otherProjectId}&name=other.webm`, {
   method: 'POST',
   headers: { ...apiHeaders, 'Content-Type': 'application/octet-stream' },
   body: new Uint8Array(webmBytes)
  });
  assert.equal(wrongProjectRes.status, 403);

  const apiAttachRes = await fetch(origin + `/api/v1/issues/${created.id}/videos`, {
   method: 'POST',
   headers: { ...apiHeaders, 'Content-Type': 'application/json' },
   body: JSON.stringify({ fileId: apiUpload.fileId, caption: 'CI smoke test' })
  });
  assert.equal(apiAttachRes.status, 201);

  const videoApiUrl = origin + `/api/v1/issues/${created.id}/videos/${apiUpload.fileId}`;
  const preflight = await fetch(videoApiUrl, {
   method: 'OPTIONS',
   headers: { Origin: 'https://client.example.test', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'Authorization, Range' }
  });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('access-control-allow-headers') || '', /\bRange\b/i);
  assert.match(preflight.headers.get('access-control-allow-methods') || '', /\bHEAD\b/i);
  assert.match(preflight.headers.get('access-control-expose-headers') || '', /Content-Range/i);

  const apiStreamRes = await fetch(videoApiUrl, { headers: { ...apiHeaders, Range: 'bytes=0-3' } });
  assert.equal(apiStreamRes.status, 206);
  assert.equal(apiStreamRes.headers.get('content-type'), 'video/webm');
  assert.deepEqual(Buffer.from(await apiStreamRes.arrayBuffer()), Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));

  const suffixRangeRes = await fetch(videoApiUrl, { headers: { ...apiHeaders, Range: 'bytes=-4' } });
  assert.equal(suffixRangeRes.status, 206);
  assert.deepEqual(Buffer.from(await suffixRangeRes.arrayBuffer()), webmBytes.subarray(-4));

  const badRangeRes = await fetch(videoApiUrl, { headers: { ...apiHeaders, Range: `bytes=${webmBytes.length}-` } });
  assert.equal(badRangeRes.status, 416);

  const spec = await (await fetch(origin + '/api/v1/openapi.json')).json();
  assert.ok(spec.paths['/videos']);
  assert.ok(spec.paths['/issues/{id}/videos']);
  assert.ok(spec.paths['/issues/{id}/videos/{fileId}']);

  // 9. Storage cleanup accounts for and removes issue videos cleanly (detach shared up1 cleanly)
  const writeIssueDelete = await previewCleanup(store, adminAuth.user, {
   ...store.scope,
   kind: 'issue',
   id: writeRestCreated.issue.id,
   mode: 'delete'
  });
  await applyCleanup(store, adminAuth.user, { ...store.scope, ...writeIssueDelete });

  const plan = await previewCleanup(store, adminAuth.user, {
   ...store.scope,
   kind: 'issue',
   id: created.id,
   mode: 'assets'
  });
  assert.equal(plan.count, 3);
  assert.equal(plan.bytes, webmBytes.length * 2 + mp4Bytes.length);
  await applyCleanup(store, adminAuth.user, { ...store.scope, ...plan });
  const cleaned = await store.report(created.id);
  assert.deepEqual(cleaned.videos, []);
  assert.equal((await storageUsage(store)).usedBytes, 0);
 } finally {
  await Promise.all(mcpClients.map(c => c.close()));
  if (app.exitCode === null) {
   const done = new Promise(resolve => app.once('exit', resolve));
   app.kill('SIGTERM');
   await done;
  }
  await client.close();
  await mongo.stop();
 }
});

test('concurrent idempotent uploads respect tight quota, ambiguous MongoDB failures preserve attached uploads, and token creation honors content lock', async t => {
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 t.after(async () => {
  setBillingAdapter(null);
  await client.close();
  await mongo.stop();
 });
 process.env.AUTH_CODE_SECRET = 'synthetic-concurrency-test-secret-32-bytes';
 const store = new Store(client.db('video_concurrency_test'));
 await store.init();
 const auth = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 const project = await store.createProject(auth.user, { name: 'Concurrency' });
 const projectId = String(project._id);
 const apiKey = await store.createApiKey(auth.user, { name: 'Runner', projectId, scopes: ['issues:read', 'issues:write'] });
 const report = await store.createReport(auth.user, {
  projectId,
  title: 'Concurrent video test',
  page: 'https://concurrency.example.test/page',
  environment: 'staging'
 });
 const reportId = String(report._id);
 const mp4Bytes = makeMp4();

 // 1. createVideoUploadToken blocks under exclusive content cleanup lock
 await withContentLock(store, true, async () => {
  await assert.rejects(
   store.createVideoUploadToken(apiKey.key, auth.user, { issueId: reportId, filename: 'locked.mp4' }),
   /Storage is being updated/
  );
 });

 // 2. Two simultaneous idempotent uploads with remaining quota for exactly 1 copy both succeed without STORAGE_LIMIT_EXCEEDED
 setBillingAdapter({
  ...noopBillingAdapter,
  async storageAllowance() {
   return { limitBytes: mp4Bytes.length, planName: 'Tight' };
  }
 });
 const runConcurrent = () =>
  store.withVideoAttachClaim(reportId, 'mcp:tight-key', () =>
   storeUploadWithCallback(store, {
    projectId,
    name: 'tight.mp4',
    bytes: mp4Bytes,
    createdBy: String(auth.user._id),
    videoOnly: true,
    beforeStore: async () => {
     const check = await store.checkReportVideoAttachment(reportId, { projectId, externalId: 'mcp:tight-key' });
     return check.existing ? { shortCircuit: true, result: { created: false, video: check.existing } } : { shortCircuit: false };
    },
    afterInsert: async saved => {
     const attached = await store.attachReportVideoUnlocked(auth.user, reportId, {
      fileId: saved.id,
      externalId: 'mcp:tight-key'
     });
     return { keep: attached.created, result: attached };
    }
   })
  );
 const [r1, r2] = await Promise.all([runConcurrent(), runConcurrent()]);
 const createdCount = [r1.result!.created, r2.result!.created].filter(Boolean).length;
 assert.equal(createdCount, 1);
 assert.equal(r1.result!.video.fileId, r2.result!.video.fileId);
 assert.equal(await store.db.collection('uploads').countDocuments(store.scope), 1);
 assert.equal((await storageUsage(store)).usedBytes, mp4Bytes.length);

 // 3. Ambiguous MongoError after attachment commits must NOT delete the stored upload
 setBillingAdapter(null);
 let committedId = '';
 await assert.rejects(
  storeUploadWithCallback(store, {
   projectId,
   name: 'ambiguous.mp4',
   bytes: mp4Bytes,
   createdBy: String(auth.user._id),
   videoOnly: true,
   afterInsert: async saved => {
    committedId = saved.id;
    await store.attachReportVideoUnlocked(auth.user, reportId, {
     fileId: saved.id,
     externalId: 'mcp:ambiguous-key'
    });
    throw new MongoError('Simulated lost acknowledgement after commit');
   }
  }),
  /Simulated lost acknowledgement/
 );
 assert.ok(committedId);
 assert.ok(await store.db.collection('uploads').findOne({ ...store.scope, _id: oid(committedId) }), 'upload preserved after ambiguous MongoError');
 const updatedReport = await store.report(reportId);
 assert.ok(updatedReport.videos.some(v => v.fileId === committedId));

 // 4. Active claim heartbeat renews lease during a slow write so a retry cannot steal it and hit STORAGE_LIMIT_EXCEEDED
 const currentUsed = (await storageUsage(store)).usedBytes;
 setBillingAdapter({
  ...noopBillingAdapter,
  async storageAllowance() {
   return { limitBytes: currentUsed + mp4Bytes.length, planName: 'ExactOneMore' };
  }
 });
 const slowRun = (delayMs: number) =>
  store.withVideoAttachClaim(reportId, 'mcp:slow-heartbeat-key', () =>
   storeUploadWithCallback(store, {
    projectId,
    name: 'slow.mp4',
    bytes: mp4Bytes,
    createdBy: String(auth.user._id),
    videoOnly: true,
    beforeStore: async () => {
     const check = await store.checkReportVideoAttachment(reportId, { projectId, externalId: 'mcp:slow-heartbeat-key' });
     return check.existing ? { shortCircuit: true, result: { created: false, video: check.existing } } : { shortCircuit: false };
    },
    afterInsert: async saved => {
     if (delayMs > 0) await new Promise(resolve => setTimeout(resolve, delayMs));
     const attached = await store.attachReportVideoUnlocked(auth.user, reportId, {
      fileId: saved.id,
      externalId: 'mcp:slow-heartbeat-key'
     });
     return { keep: attached.created, result: attached };
    }
   }), 120
  );
 const pSlow = slowRun(260);
 await new Promise(resolve => setTimeout(resolve, 160)); // past initial 120ms lease; heartbeat keeps claim alive
 const pRetry = slowRun(0);
 const [slowRes, retryRes] = await Promise.all([pSlow, pRetry]);
 assert.equal(slowRes.result!.created, true);
 assert.equal(retryRes.result!.created, false);
 assert.equal(slowRes.result!.video.fileId, retryRes.result!.video.fileId);

 // 5. Ambiguous MongoError during GridFS uploads.insertOne preserves GridFS file & chunks
 setBillingAdapter(null);
 const largeWebm = makeWebm({
  unknownSegmentSize: true,
  unknownClusterSize: true,
  clusterPayload: Buffer.concat([
   ebmlEl([0xe7], Buffer.from([0x00])),
   ebmlEl([0xa3], Buffer.concat([Buffer.from([0x81, 0x00, 0x00, 0x80]), Buffer.alloc(11 * 1024 * 1024, 0x55)]))
  ])
 });
 const origCollection = store.db.collection.bind(store.db);
 let interceptedId: any;
 (store.db as any).collection = (name: string, ...args: any[]) => {
  const col = origCollection(name, ...args);
  if (name !== 'uploads') return col;
  const origInsertOne = col.insertOne.bind(col);
  return new Proxy(col, {
   get(target, prop, receiver) {
    if (prop === 'insertOne') {
     return async (doc: any, ...rest: any[]) => {
      const res = await origInsertOne(doc, ...rest);
      interceptedId = res.insertedId;
      throw new MongoError('Simulated lost ack on GridFS metadata insertOne');
     };
    }
    const value = Reflect.get(target, prop, receiver);
    return typeof value === 'function' ? value.bind(target) : value;
   }
  });
 };
 try {
  await assert.rejects(
   storeUploadWithCallback(store, {
    projectId,
    name: 'ambiguous-gridfs.webm',
    bytes: largeWebm,
    createdBy: String(auth.user._id),
    videoOnly: true
   }),
   /Simulated lost ack on GridFS metadata insertOne/
  );
 } finally {
  (store.db as any).collection = origCollection;
 }
 assert.ok(interceptedId);
 assert.ok(await store.db.collection('uploads').findOne({ _id: interceptedId }), 'upload doc exists');
 assert.ok(await store.db.collection('uploadFiles.files').findOne({ _id: interceptedId }), 'GridFS file preserved on ambiguous insertOne');
 assert.ok((await store.db.collection('uploadFiles.chunks').countDocuments({ files_id: interceptedId })) > 0, 'GridFS chunks preserved on ambiguous insertOne');
});
