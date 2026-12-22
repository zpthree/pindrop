import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Store, hash } from '../src/lib/server/store.js';
import { ORIGINAL_ORG } from '../src/lib/server/organizations.js';
import { issueDevice, deviceIdentity } from '../src/lib/server/extension-api.js';
import {
 DEFAULT_SESSION_DAYS,
 MAX_SESSION_DAYS,
 NO_LIMIT_COOKIE_MAX_AGE,
 effectiveSessionDays,
 sessionCookieMaxAge,
 sessionDurationChoice,
 sessionExpiry
} from '../src/lib/session-duration.js';

const dayMs = 86400e3;

test('session duration helpers cover presets, custom values, and no limit', () => {
 assert.equal(effectiveSessionDays(undefined), DEFAULT_SESSION_DAYS);
 assert.equal(effectiveSessionDays(14), 14);
 assert.equal(effectiveSessionDays(null), null);

 const now = Date.UTC(2026, 0, 1);
 assert.equal(sessionExpiry(null, now), null);
 assert.equal(sessionExpiry(7, now)?.getTime(), now + 7 * dayMs);
 assert.equal(sessionExpiry(45, now)?.getTime(), now + 45 * dayMs);

 assert.equal(sessionCookieMaxAge(7), 7 * 86400);
 assert.equal(sessionCookieMaxAge(30), 30 * 86400);
 assert.equal(sessionCookieMaxAge(500), NO_LIMIT_COOKIE_MAX_AGE);
 assert.equal(sessionCookieMaxAge(null), NO_LIMIT_COOKIE_MAX_AGE);

 assert.equal(sessionDurationChoice(7), '7');
 assert.equal(sessionDurationChoice(14), '14');
 assert.equal(sessionDurationChoice(30), '30');
 assert.equal(sessionDurationChoice(90), 'custom');
 assert.equal(sessionDurationChoice(null), 'unlimited');
});

test('organization session duration applies to web sessions, extension tokens, and validation', async () => {
 process.env.AUTH_CODE_SECRET = 's'.repeat(32);
 const mongod = await MongoMemoryServer.create();
 const client = await MongoClient.connect(mongod.getUri());
 try {
  const db = client.db('session-duration-test');
  const root = new Store(db);
  await root.init();

  const adminEmail = 'admin@org.test';
  const memberEmail = 'member@org.test';
  const loginToken = await root.issueLogin(adminEmail);
  const firstAuth = await root.consumeLogin(loginToken, adminEmail);
  assert.ok(firstAuth);
  assert.equal(firstAuth.sessionDays, 7);

  // Default session expires in 7 days.
  const firstSession = await db.collection('sessions').findOne({ hash: hash(firstAuth.token) });
  assert.ok(firstSession?.createdAt instanceof Date);
  assert.equal(firstSession.expiresAt.getTime(), firstSession.createdAt.getTime() + 7 * dayMs);
  assert.ok(firstSession?.expiresAt instanceof Date);
  const defaultDelta = firstSession.expiresAt.getTime() - Date.now();
  assert.ok(defaultDelta > 6.9 * dayMs && defaultDelta <= 7 * dayMs + 5000);

  // Invite a regular member and verify non-admins cannot change session duration.
  await root.organizations.invite(ORIGINAL_ORG, adminEmail, memberEmail, 'member');
  await root.organizations.accept(ORIGINAL_ORG, memberEmail);
  await assert.rejects(
   () => root.organizations.updateSessionDuration(ORIGINAL_ORG, memberEmail, 14),
   (err: any) => err.status === 403
  );

  // Invalid inputs are rejected.
  for (const invalid of [0, -1, 1.5, MAX_SESSION_DAYS + 1, '14', undefined, {}]) {
   await assert.rejects(
    () => root.organizations.updateSessionDuration(ORIGINAL_ORG, adminEmail, invalid),
    (err: any) => err.status === 400
   );
  }

  // Update to 30 days and verify new web session and extension device inherit it.
  assert.equal(await root.organizations.updateSessionDuration(ORIGINAL_ORG, adminEmail, 30), 30);
  const thirtyLogin = await root.consumeLogin(await root.issueLogin(adminEmail), adminEmail);
  assert.ok(thirtyLogin);
  assert.equal(thirtyLogin.sessionDays, 30);
  const thirtySession = await db.collection('sessions').findOne({ hash: hash(thirtyLogin.token) });
  assert.ok(thirtySession?.expiresAt instanceof Date);
  const thirtyDelta = thirtySession.expiresAt.getTime() - Date.now();
  assert.ok(thirtyDelta > 29.9 * dayMs && thirtyDelta <= 30 * dayMs + 5000);

  const thirtyDevice = await issueDevice(root, thirtyLogin.user, ORIGINAL_ORG);
  const thirtyDeviceDoc = await db.collection('devices').findOne({ hash: hash(thirtyDevice.token) });
  assert.ok(thirtyDeviceDoc?.expiresAt instanceof Date);
  const deviceDelta = thirtyDeviceDoc.expiresAt.getTime() - Date.now();
  assert.ok(deviceDelta > 29.9 * dayMs && deviceDelta <= 30 * dayMs + 5000);

  // Update to custom 45 days.
  assert.equal(await root.organizations.updateSessionDuration(ORIGINAL_ORG, adminEmail, 45), 45);
  assert.equal(await root.organizations.sessionDays(ORIGINAL_ORG), 45);

  // Update to no limit (null) and verify sessions and devices stay valid without expiry.
  assert.equal(await root.organizations.updateSessionDuration(ORIGINAL_ORG, adminEmail, null), null);
  const unlimitedLogin = await root.consumeLogin(await root.issueLogin(adminEmail), adminEmail);
  assert.ok(unlimitedLogin);
  assert.equal(unlimitedLogin.sessionDays, null);
  const unlimitedSession = await db.collection('sessions').findOne({ hash: hash(unlimitedLogin.token) });
  assert.equal(unlimitedSession?.expiresAt, null);
  const unlimitedIdentity = await root.identity(unlimitedLogin.token);
  assert.equal(unlimitedIdentity?.user.email, adminEmail);
  assert.equal(unlimitedIdentity?.active?.sessionDays, null);

  const unlimitedDevice = await issueDevice(root, unlimitedLogin.user, ORIGINAL_ORG);
  const unlimitedDeviceDoc = await db.collection('devices').findOne({ hash: hash(unlimitedDevice.token) });
  assert.equal(unlimitedDeviceDoc?.expiresAt, null);
  const deviceReq = new Request('http://localhost/api/me', {
   headers: { Authorization: 'Bearer ' + unlimitedDevice.token }
  });
  const devId = await deviceIdentity(root, deviceReq);
  assert.equal(devId?.user.email, adminEmail);

  // Newly invited user who signs in before accepting gets the org's session duration on bindSessions.
  const newcomerEmail = 'newcomer@org.test';
  await root.organizations.invite(ORIGINAL_ORG, adminEmail, newcomerEmail, 'member');
  const newcomerLogin = await root.consumeLogin(await root.issueLogin(newcomerEmail), adminEmail);
  assert.ok(newcomerLogin);
  assert.equal(newcomerLogin.needsOrganization, true);
  assert.equal(newcomerLogin.sessionDays, 7);
  await root.organizations.accept(ORIGINAL_ORG, newcomerEmail);
  const boundDays = await root.bindSessions(newcomerLogin.user, ORIGINAL_ORG);
  assert.equal(boundDays, null);
  const boundSession = await db.collection('sessions').findOne({ hash: hash(newcomerLogin.token) });
  assert.equal(boundSession?.organizationId, ORIGINAL_ORG);
  assert.equal(boundSession?.expiresAt, null);
  assert.equal((await root.identity(newcomerLogin.token))?.active?.id, ORIGINAL_ORG);

  // Tightening the policy caps both types from issuance, even after unlimited access.
  const now = Date.now(), recent = new Date(now - dayMs), old = new Date(now - 4 * dayMs);
  const short = new Date(now + 60000);
  for (const name of ['sessions', 'devices']) {
   await db.collection(name).insertMany([
    { organizationId: ORIGINAL_ORG, hash: 'old', createdAt: old, expiresAt: null },
    { organizationId: ORIGINAL_ORG, hash: 'long', createdAt: recent, expiresAt: new Date(now + 365 * dayMs) },
    { organizationId: ORIGINAL_ORG, hash: 'short', createdAt: recent, expiresAt: short },
    { organizationId: ORIGINAL_ORG, hash: 'legacy', expiresAt: null },
    { organizationId: 'other', hash: 'other', createdAt: old, expiresAt: null }
   ]);
  }
  await root.organizations.updateSessionDuration(ORIGINAL_ORG, adminEmail, 2);
  for (const [name, token] of [['sessions', unlimitedLogin.token], ['devices', unlimitedDevice.token]]) {
   const find = (value: string) => db.collection(name).findOne({ hash: value });
   assert.equal(await find('old'), null);
   assert.deepEqual((await find('long'))?.expiresAt, new Date(now + dayMs));
   assert.deepEqual((await find('short'))?.expiresAt, short);
   const legacy = (await find('legacy'))!.expiresAt.getTime();
   assert.ok(legacy >= now + 2 * dayMs && legacy <= Date.now() + 2 * dayMs);
   assert.equal((await find('other'))?.expiresAt, null);
   const capped = (await find(hash(token)))!;
   assert.equal(capped.expiresAt.getTime(), capped.createdAt.getTime() + 2 * dayMs);
  }

  const sessions = db.collection('sessions');
  const unbound = { userId: firstAuth.user._id, organizationId: null, expiresAt: new Date(now + dayMs * 7) };
  await sessions.insertMany([
   { ...unbound, hash: hash('expired'), createdAt: old },
   { ...unbound, hash: hash('race'), createdAt: recent },
   { ...unbound, hash: hash('bulk'), createdAt: recent }
  ]);
  assert.equal(await root.identity('expired'), null);
  assert.equal(await sessions.findOne({ hash: hash('expired') }), null);
  assert.equal((await root.identity('race'))?.active?.id, ORIGINAL_ORG);
  for (const token of ['race', 'bulk']) {
   if (token === 'bulk') await root.bindSessions(firstAuth.user, ORIGINAL_ORG);
   const session = await sessions.findOne({ hash: hash(token) });
   assert.equal(session?.organizationId, ORIGINAL_ORG);
   assert.deepEqual(session?.expiresAt, new Date(now + dayMs));
  }

  // Explicit logout still revokes the session.
  await root.logout(unlimitedLogin.token);
  assert.equal(await root.identity(unlimitedLogin.token), null);
 } finally {
  await client.close();
  await mongod.stop();
 }
});
