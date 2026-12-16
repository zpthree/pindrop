import { addTeammate } from './team-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, ObjectId } from 'mongodb';
import { spawn } from 'node:child_process';
import { Store } from '../src/lib/server/store.js';
import {
 commentImageUrlFor,
 MAX_COMMENT_IMAGE_BYTES,
 MAX_COMMENT_IMAGE_DIMENSION,
 validateCommentImage
} from '../src/lib/server/comment-images.js';
import { commentImageAlt, fitImageDimensions } from '../src/lib/comment-image.js';
import { renderComment } from '../src/lib/comment-markdown.js';

function makePng(width: number, height: number): Buffer {
 const buf = Buffer.alloc(33);
 Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(buf, 0);
 buf.writeUInt32BE(13, 8);
 buf.write('IHDR', 12, 'ascii');
 buf.writeUInt32BE(width, 16);
 buf.writeUInt32BE(height, 20);
 buf[24] = 8; // bit depth
 buf[25] = 2; // color type
 return buf;
}

function makeJpeg(width: number, height: number): Buffer {
 // SOI + APP0 (minimal) + SOF0 + EOI
 const sof = Buffer.alloc(11);
 sof[0] = 0xff;
 sof[1] = 0xc0; // SOF0
 sof.writeUInt16BE(9, 2); // length
 sof[4] = 8; // precision
 sof.writeUInt16BE(height, 5);
 sof.writeUInt16BE(width, 7);
 sof[9] = 3;
 return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.from([0xff, 0xd9])]);
}

function makeGif(width: number, height: number): Buffer {
 const buf = Buffer.alloc(14);
 buf.write('GIF89a', 0, 'ascii');
 buf.writeUInt16LE(width, 6);
 buf.writeUInt16LE(height, 8);
 return buf;
}

function makeWebpVp8(width: number, height: number): Buffer {
 const buf = Buffer.alloc(30);
 buf.write('RIFF', 0, 'ascii');
 buf.writeUInt32LE(22, 4);
 buf.write('WEBP', 8, 'ascii');
 buf.write('VP8 ', 12, 'ascii');
 buf.writeUInt32LE(10, 16);
 buf[23] = 0x9d;
 buf[24] = 0x01;
 buf[25] = 0x2a;
 buf.writeUInt16LE(width, 26);
 buf.writeUInt16LE(height, 28);
 return buf;
}

function makeWebpVp8l(width: number, height: number): Buffer {
 const buf = Buffer.alloc(25);
 buf.write('RIFF', 0, 'ascii');
 buf.writeUInt32LE(17, 4);
 buf.write('WEBP', 8, 'ascii');
 buf.write('VP8L', 12, 'ascii');
 buf.writeUInt32LE(5, 16);
 buf[20] = 0x2f;
 const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
 buf.writeUInt32LE(bits >>> 0, 21);
 return buf;
}

function makeWebpVp8x(width: number, height: number): Buffer {
 const buf = Buffer.alloc(30);
 buf.write('RIFF', 0, 'ascii');
 buf.writeUInt32LE(22, 4);
 buf.write('WEBP', 8, 'ascii');
 buf.write('VP8X', 12, 'ascii');
 buf.writeUInt32LE(10, 16);
 const w = width - 1;
 const h = height - 1;
 buf[24] = w & 0xff;
 buf[25] = (w >> 8) & 0xff;
 buf[26] = (w >> 16) & 0xff;
 buf[27] = h & 0xff;
 buf[28] = (h >> 8) & 0xff;
 buf[29] = (h >> 16) & 0xff;
 return buf;
}

test('fitImageDimensions clamps longest side to 1600px without upscaling', () => {
 assert.deepEqual(fitImageDimensions(800, 600), { width: 800, height: 600 });
 assert.deepEqual(fitImageDimensions(1600, 1200), { width: 1600, height: 1200 });
 assert.deepEqual(fitImageDimensions(3200, 1600), { width: 1600, height: 800 });
 assert.deepEqual(fitImageDimensions(1200, 2400), { width: 800, height: 1600 });
 assert.deepEqual(fitImageDimensions(4000, 4000), { width: 1600, height: 1600 });
 assert.throws(() => fitImageDimensions(0, 100), /Could not read the image/);
 assert.throws(() => fitImageDimensions(-10, 100), /Could not read the image/);
});

test('commentImageAlt sanitizes filenames for Markdown alt text', () => {
 assert.equal(commentImageAlt('homepage-bug.png'), 'homepage-bug');
 assert.equal(commentImageAlt('my [weird](name)\n2.webp'), 'my weirdname 2');
 assert.equal(commentImageAlt('shot\\.png'), 'shot');
 assert.equal(commentImageAlt(''), 'Image');
 assert.equal(commentImageAlt(undefined), 'Image');
});

test('validateCommentImage verifies format, byte limit, and 1600px max dimension', () => {
 assert.deepEqual(validateCommentImage(makePng(1600, 900)), { type: 'image/png', width: 1600, height: 900 });
 assert.deepEqual(validateCommentImage(makeJpeg(1200, 1600)), { type: 'image/jpeg', width: 1200, height: 1600 });
 assert.deepEqual(validateCommentImage(makeGif(400, 300)), { type: 'image/gif', width: 400, height: 300 });
 assert.deepEqual(validateCommentImage(makeWebpVp8(1024, 768)), { type: 'image/webp', width: 1024, height: 768 });
 assert.deepEqual(validateCommentImage(makeWebpVp8l(640, 480)), { type: 'image/webp', width: 640, height: 480 });
 assert.deepEqual(validateCommentImage(makeWebpVp8x(1600, 1600)), { type: 'image/webp', width: 1600, height: 1600 });

 assert.throws(() => validateCommentImage(makePng(1601, 900)), /1600×1600/);
 assert.throws(() => validateCommentImage(makeJpeg(800, 1601)), /1600×1600/);
 assert.throws(() => validateCommentImage(makeGif(2000, 200)), /1600×1600/);
 assert.throws(() => validateCommentImage(makeWebpVp8(1601, 100)), /1600×1600/);
 assert.throws(() => validateCommentImage(makeWebpVp8l(100, 1601)), /1600×1600/);
 assert.throws(() => validateCommentImage(makeWebpVp8x(2400, 1800)), /1600×1600/);

 assert.throws(() => validateCommentImage(Buffer.alloc(0)), /Choose an image file/);
 assert.throws(() => validateCommentImage(Buffer.alloc(MAX_COMMENT_IMAGE_BYTES + 1)), /2 MB/);

 for (const bad of [
  '<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"/></svg>',
  '<html><body>not an image</body></html>',
  '%PDF-1.4\n%%EOF'
 ]) {
  assert.throws(() => validateCommentImage(Buffer.from(bad)), /PNG, JPEG, WebP, or GIF/);
 }

 assert.equal(MAX_COMMENT_IMAGE_DIMENSION, 1600);
 assert.equal(commentImageUrlFor('a'.repeat(24)), `/api/comment-images/${'a'.repeat(24)}`);
});

test('image dimensions reject a malformed IHDR, data past JPEG EOI and VP8 interframes', () => {
 const png = makePng(100, 100);
 png.writeUInt32BE(12, 8);
 const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xd9]), makeJpeg(100, 100).subarray(2)]);
 const webp = makeWebpVp8(100, 100);
 webp[20] |= 1;
 for (const bytes of [png, jpeg, webp]) {
  assert.throws(() => validateCommentImage(bytes), /Could not read image dimensions/);
 }
});

test('comment images upload, enforce limits and org isolation, serve securely, and render in Markdown', async () => {
 const origin = 'http://localhost:5189';
 const pepper = 'synthetic-comment-image-secret-32b';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 let app: ReturnType<typeof spawn> | undefined;

 try {
  const store = new Store(client.db('comment_images_test'));
  await store.init();
  process.env.AUTH_CODE_SECRET = pepper;

  const admin = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
  await addTeammate(store, 'member@example.test');
  const member = (await store.consumeLogin(await store.issueLogin('member@example.test'), 'admin@example.test'))!;

  // Second organization to verify tenant isolation.
  await store.organizations.requestAccess('other@example.test');
  const requests = await store.organizations.accessOverview(1);
  const otherReq = requests.requests.find(r => r.email === 'other@example.test')!;
  await store.organizations.decideAccess(otherReq._id, 'approve');
  const other = (await store.consumeLogin(await store.issueLogin('other@example.test'), 'admin@example.test'))!;
  const otherOrgId = await store.organizations.create('other@example.test', 'Other Org');
  await store.bindSessions(other.user, otherOrgId);

  app = spawn(
   process.execPath,
   ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5189', '--strictPort'],
   {
    env: {
     ...process.env,
     APP_ENV: 'development',
     NODE_ENV: 'development',
     MAILPIT_API_URL: '',
     DEV_FILE_MAIL: 'true',
     PRIVATE_DEV_SETUP: 'true',
     AUTH_CODE_SECRET: pepper,
     APP_ORIGIN: origin,
     MONGODB_URI: mongo.getUri(),
     MONGODB_DATABASE: 'comment_images_test',
     ALLOWED_EMAIL_DOMAINS: 'example.test',
     BOOTSTRAP_ADMIN_EMAIL: 'admin@example.test'
    },
    stdio: ['ignore', 'ignore', 'pipe']
   }
  );

  const memberCookie = 'feedback_session=' + member.token;
  const adminCookie = 'feedback_session=' + admin.token;
  const otherCookie = 'feedback_session=' + other.token;

  let ready = false;
  for (let i = 0; i < 150; i++) {
   try { ready = (await fetch(origin + '/api/me')).status === 401; } catch {}
   if (ready) break;
   await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'isolated app ready');

  const validPng = makePng(1200, 800);
  await assert.rejects(store.saveCommentImage({ ...member.user, guest: true }, validPng), { status: 403 });
  assert.equal(await store.db.collection('commentImages').countDocuments({}), 0);
  const oversizedDimPng = makePng(1601, 800);

  // Unauthenticated and cross-origin requests are rejected.
  assert.equal((await fetch(`${origin}/api/comment-images`, {
   method: 'POST',
   headers: { Origin: origin, 'Content-Type': 'image/png' },
   body: new Uint8Array(validPng)
  })).status, 401);
  assert.equal((await fetch(`${origin}/api/comment-images`, {
   method: 'POST',
   headers: { Origin: 'https://evil.test', Cookie: memberCookie, 'Content-Type': 'image/png' },
   body: new Uint8Array(validPng)
  })).status, 403);

  // Dimensions > 1600px are rejected.
  const dimRes = await fetch(`${origin}/api/comment-images?name=huge.png`, {
   method: 'POST',
   headers: { Origin: origin, Cookie: memberCookie, 'Content-Type': 'image/png' },
   body: new Uint8Array(oversizedDimPng)
  });
  assert.equal(dimRes.status, 400);
  assert.match((await dimRes.json()).error, /1600×1600/);

  // SVG is rejected.
  assert.equal((await fetch(`${origin}/api/comment-images`, {
   method: 'POST',
   headers: { Origin: origin, Cookie: memberCookie, 'Content-Type': 'image/svg+xml' },
   body: '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
  })).status, 400);

  // Payloads > 2 MB are rejected.
  assert.equal((await fetch(`${origin}/api/comment-images`, {
   method: 'POST',
   headers: { Origin: origin, Cookie: memberCookie, 'Content-Type': 'image/png' },
   body: new Uint8Array(MAX_COMMENT_IMAGE_BYTES + 1)
  })).status, 413);

  // Valid upload succeeds.
  const uploadRes = await fetch(`${origin}/api/comment-images?name=screenshot.png`, {
   method: 'POST',
   headers: { Origin: origin, Cookie: memberCookie, 'Content-Type': 'image/png' },
   body: new Uint8Array(validPng)
  });
  assert.equal(uploadRes.status, 201);
  const uploaded = await uploadRes.json();
  assert.match(uploaded.id, /^[a-f0-9]{24}$/);
  assert.equal(uploaded.url, `/api/comment-images/${uploaded.id}`);
  assert.equal(uploaded.type, 'image/png');
  assert.equal(uploaded.width, 1200);
  assert.equal(uploaded.height, 800);

  // Unauthenticated GET is rejected.
  assert.equal((await fetch(`${origin}${uploaded.url}`)).status, 401);

  // Other organization cannot access the image.
  assert.equal((await fetch(`${origin}${uploaded.url}`, { headers: { Cookie: otherCookie } })).status, 404);

  // A stale size field must never determine HTTP framing.
  await store.db.collection('commentImages').updateOne({ _id: new ObjectId(uploaded.id) }, { $set: { size: 1 } });
  // Same organization member can fetch the image with strict security headers.
  const getRes = await fetch(`${origin}${uploaded.url}`, { headers: { Cookie: adminCookie } });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get('content-length'), String(validPng.length));
  assert.equal(getRes.headers.get('content-type'), 'image/png');
  assert.equal(getRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(getRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(getRes.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await getRes.arrayBuffer()), validPng);

  // Markdown renders the uploaded image cleanly.
  const html = renderComment(`Here is the issue:\n\n![screenshot](${uploaded.url})`, [], 'c1');
  assert.match(html, new RegExp(`<img src="${uploaded.url}" alt="screenshot"[^>]*loading="lazy"`));
 } finally {
  app?.kill('SIGTERM');
  await client.close();
  await mongo.stop();
 }
});
