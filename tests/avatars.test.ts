import {addTeammate} from './team-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { spawn } from 'node:child_process';
import { Store } from '../src/lib/server/store.js';
import { avatarUrlFor, MAX_AVATAR_BYTES, validateAvatarAsset } from '../src/lib/server/avatar-assets.js';

const ONE_PIXEL_PNG = Buffer.from(
 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
 'base64'
);
// SOI, SOF0 with a single 1×1 component, EOI.
const MINIMAL_JPEG = Buffer.from('ffd8ffc0000b080001000101011100ffd9', 'hex');
const MINIMAL_GIF = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;', 'binary');
const MINIMAL_WEBP = Buffer.from('5249464612000000574542505650384c050000002f0000000000', 'hex');

test('avatars reject missing, zero and excessive raster dimensions', () => {
 for (const [width, height] of [[0, 1], [65535, 65535], [1, 4097], [4096, 4096]]) {
  const png = Buffer.from(ONE_PIXEL_PNG);
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  assert.throws(() => validateAvatarAsset(png), { status: 400 });
 }
 for (const image of [MINIMAL_JPEG, MINIMAL_GIF, MINIMAL_WEBP]) {
  assert.throws(() => validateAvatarAsset(image.subarray(0, image === MINIMAL_WEBP ? 12 : 6)), /dimensions/);
 }
});

test('avatar validator accepts raster images and rejects SVGs, non-images, and oversized payloads', () => {
 assert.equal(validateAvatarAsset(ONE_PIXEL_PNG), 'image/png');
 assert.equal(validateAvatarAsset(MINIMAL_JPEG), 'image/jpeg');
 assert.equal(validateAvatarAsset(MINIMAL_GIF), 'image/gif');
 assert.equal(validateAvatarAsset(MINIMAL_WEBP), 'image/webp');

 assert.throws(() => validateAvatarAsset(Buffer.alloc(0)), /Choose an image file/);
 assert.throws(() => validateAvatarAsset(Buffer.alloc(MAX_AVATAR_BYTES + 1)), /2 MB/);

 for (const bad of [
  '<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"/></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  '<html><body>not an image</body></html>',
  '%PDF-1.4\n%%EOF'
 ]) {
  assert.throws(() => validateAvatarAsset(Buffer.from(bad)), /PNG, JPEG, WebP, or GIF/);
 }

 assert.equal(avatarUrlFor('a'.repeat(24), '0123456789abcdef'), `/api/users/${'a'.repeat(24)}/avatar?v=0123456789abcdef`);
 assert.equal(avatarUrlFor('a'.repeat(24), null), null);
 assert.equal(avatarUrlFor(null, '0123456789abcdef'), null);
});

test('profile pictures upload, replace, serve securely, propagate to user endpoints, and delete', async () => {
 const origin = 'http://localhost:5188';
 const pepper = 'synthetic-avatar-test-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('avatars_test'));
 await store.init();
 process.env.AUTH_CODE_SECRET = pepper;

 const admin = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 await addTeammate(store,'member@example.test');
 const member = (await store.consumeLogin(await store.issueLogin('member@example.test'), 'admin@example.test'))!;
 await store.updateProfile(member.user, { firstName: 'Sam', lastName: 'Lee', username: 'sam_lee' });
 const project = await store.createProject(admin.user, { name: 'Avatar Demo' });
 const report = await store.createReport(member.user, {
  projectId: String(project._id),
  page: 'https://demo.example.test/',
  environment: 'production',
  title: 'Check profile picture'
 });
 await store.updateReport(member.user, String(report._id), { assigneeId: String(admin.user._id) });

 // Guests cannot upload or delete avatars.
 const guestUser = { _id: member.user._id, email: 'guest@example.test', role: 'member' as const, guest: true };
 await assert.rejects(() => store.setUserAvatar(guestUser, ONE_PIXEL_PNG), /member account is required/);
 await assert.rejects(() => store.deleteUserAvatar(guestUser), /member account is required/);

 const app = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5188', '--strictPort'],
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
    MONGODB_DATABASE: 'avatars_test',
    ALLOWED_EMAIL_DOMAINS: 'example.test',
    BOOTSTRAP_ADMIN_EMAIL: 'admin@example.test'
   },
   stdio: ['ignore', 'ignore', 'pipe']
  }
 );
 let serverStderr = '';
 app.stderr?.on('data', chunk => { serverStderr += chunk.toString(); });

 const memberId = String(member.user._id);
 const memberCookie = 'feedback_session=' + member.token;
 const adminCookie = 'feedback_session=' + admin.token;

 try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
   try { ready = (await fetch(origin + '/api/me')).status === 401; } catch {}
   if (ready) break;
   await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'isolated app ready');

  // Unauthenticated and cross-origin requests are rejected.
  assert.equal((await fetch(`${origin}/api/users/${memberId}/avatar`)).status, 401);
  assert.equal((await fetch(`${origin}/api/me/avatar`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'image/png' }, body: ONE_PIXEL_PNG })).status, 401);
  assert.equal((await fetch(`${origin}/api/me/avatar`, { method: 'POST', headers: { Origin: 'https://evil.test', Cookie: memberCookie, 'Content-Type': 'image/png' }, body: ONE_PIXEL_PNG })).status, 403);
  assert.equal((await fetch(`${origin}/api/me/avatar`, { method: 'DELETE', headers: { Origin: 'https://evil.test', Cookie: memberCookie } })).status, 403);

  // Missing avatar returns 404.
  assert.equal((await fetch(`${origin}/api/users/${memberId}/avatar`, { headers: { Cookie: adminCookie } })).status, 404);

  // Invalid format (SVG) and oversized upload are rejected.
  assert.equal((await fetch(`${origin}/api/me/avatar`, {
   method: 'POST',
   headers: { Origin: origin, Cookie: memberCookie, 'Content-Type': 'image/svg+xml' },
   body: '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
  })).status, 400);
  assert.equal((await fetch(`${origin}/api/me/avatar`, {
   method: 'POST',
   headers: { Origin: origin, Cookie: memberCookie, 'Content-Type': 'image/png' },
   body: Buffer.alloc(MAX_AVATAR_BYTES + 1)
  })).status, 413);

  // Member uploads a PNG profile picture.
  const uploadRes = await fetch(`${origin}/api/me/avatar`, {
   method: 'POST',
   headers: { Origin: origin, Cookie: memberCookie, 'Content-Type': 'image/png' },
   body: ONE_PIXEL_PNG
  });
  assert.equal(uploadRes.status, 200);
  const uploaded = await uploadRes.json();
  const pngUrl = uploaded.user.avatarUrl as string;
  assert.match(pngUrl, new RegExp(`^/api/users/${memberId}/avatar\\?v=[a-f0-9]{16}$`));
  assert.equal('avatarVersion' in uploaded.user, false);

  // Served image has strict security headers and no caching across organizations.
  const served = await fetch(origin + pngUrl, { headers: { Cookie: adminCookie } });
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  assert.match(served.headers.get('content-security-policy') || '', /default-src 'none'; sandbox/);
  assert.equal(served.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), ONE_PIXEL_PNG);

  const unversioned = await fetch(`${origin}/api/users/${memberId}/avatar`, { headers: { Cookie: adminCookie } });
  assert.equal(unversioned.status, 200);
  assert.equal(unversioned.headers.get('cache-control'), 'private, no-store');

  // avatarUrl is exposed consistently across /api/me, /api/users, /api/users/:id, /api/reports/:id, and /api/notifications.
  const meBody = await (await fetch(`${origin}/api/me`, { headers: { Cookie: memberCookie } })).json();
  assert.equal(meBody.user.avatarUrl, pngUrl);

  const usersBody = await (await fetch(`${origin}/api/users`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(usersBody.find((u: any) => u._id === memberId)?.avatarUrl, pngUrl);

  const profileBody = await (await fetch(`${origin}/api/users/${memberId}`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(profileBody.person.avatarUrl, pngUrl);

  const detailBody = await (await fetch(`${origin}/api/reports/${report._id}`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(detailBody.mentionable.find((u: any) => u._id === memberId)?.avatarUrl, pngUrl);

  const notifBody = await (await fetch(`${origin}/api/notifications`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(notifBody.notifications[0]?.actor?.avatarUrl, pngUrl);

  // SSR pages include the avatar URL.
  const profileSettingsHtml = await (await fetch(`${origin}/settings/profile`, { headers: { Cookie: memberCookie } })).text();
  assert.ok(profileSettingsHtml.includes(pngUrl), 'profile settings SSR includes avatar URL');
  const publicProfileHtml = await (await fetch(`${origin}/users/${memberId}`, { headers: { Cookie: adminCookie } })).text();
  assert.ok(publicProfileHtml.includes(pngUrl), 'public user profile SSR includes avatar URL');

  // Replacing with JPEG updates the version and content type.
  const replaceRes = await fetch(`${origin}/api/me/avatar`, {
   method: 'POST',
   headers: { Origin: origin, Cookie: memberCookie, 'Content-Type': 'image/jpeg' },
   body: MINIMAL_JPEG
  });
  assert.equal(replaceRes.status, 200);
  const replaced = await replaceRes.json();
  const jpegUrl = replaced.user.avatarUrl as string;
  assert.notEqual(jpegUrl, pngUrl);
  const servedJpeg = await fetch(origin + jpegUrl, { headers: { Cookie: adminCookie } });
  assert.equal(servedJpeg.status, 200);
  assert.equal(servedJpeg.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await servedJpeg.arrayBuffer()), MINIMAL_JPEG);

  // Deleting removes the avatar and restores null avatarUrl.
  const deleteRes = await fetch(`${origin}/api/me/avatar`, {
   method: 'DELETE',
   headers: { Origin: origin, Cookie: memberCookie }
  });
  assert.equal(deleteRes.status, 200);
  const deleted = await deleteRes.json();
  assert.equal(deleted.user.avatarUrl, null);
  assert.equal((await fetch(`${origin}/api/users/${memberId}/avatar`, { headers: { Cookie: adminCookie } })).status, 404);
  const afterMe = await (await fetch(`${origin}/api/me`, { headers: { Cookie: memberCookie } })).json();
  assert.equal(afterMe.user.avatarUrl, null);
 } catch (err) {
  if (serverStderr) console.error('SERVER STDERR:\n' + serverStderr);
  throw err;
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
