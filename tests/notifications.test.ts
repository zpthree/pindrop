import {addTeammate} from './team-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { spawn } from 'node:child_process';
import { Store } from '../src/lib/server/store.js';

test('notifications track mentions and assignments, skip self-actions and duplicates, enforce isolation, and support filtering and read state', async () => {
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const previousDomains = process.env.ALLOWED_EMAIL_DOMAINS;
 process.env.AUTH_CODE_SECRET = 'synthetic-notifications-test-secret-32-bytes';
 process.env.ALLOWED_EMAIL_DOMAINS = 'example.test';
 try {
  const store = new Store(client.db('notifications_store'));
  await store.init();
  const login = async (email: string) =>
   (await store.consumeLogin(await store.issueLogin(email), 'admin@example.test'))!.user;
  const admin = await login('admin@example.test');
  await addTeammate(store,'sam@example.test');
  await addTeammate(store,'alex@example.test');
  const sam = await store.updateProfile(await login('sam@example.test'), {
   firstName: 'Sam',
   lastName: 'Lee',
   username: 'sam_lee'
  });
  const alex = await store.updateProfile(await login('alex@example.test'), {
   firstName: 'Alex',
   lastName: 'Kim',
   username: 'alex_kim'
  });

  const project = await store.createProject(admin, { name: 'Portal', origins: ['https://example.test'] });
  const report = await store.createReport(admin, {
   projectId: String(project._id),
   title: 'Header overlaps menu',
   description: 'Overlap on tablet width',
   page: 'https://example.test/home',
   environment: 'staging'
  });

  // Self-mention and self-assignment should not create notifications.
  await store.addComment(admin, String(report._id), `Self ping @${admin.username}`);
  await store.updateReport(admin, String(report._id), { assigneeId: String(admin._id) });
  assert.equal(await store.unreadNotificationCount(admin), 0);

  // Mentioning multiple users (and mentioning sam twice) creates 1 notification per recipient.
  await store.addComment(admin, String(report._id), 'Hey @sam_lee and @alex_kim, please check @sam_lee.');
  assert.equal(await store.unreadNotificationCount(sam), 1);
  assert.equal(await store.unreadNotificationCount(alex), 1);

  // Two simultaneous saves of the same assignment create one notification.
  await Promise.all([1, 2].map(() =>
   store.updateReport(admin, String(report._id), { assigneeId: String(sam._id) })
  ));
  assert.equal(await store.unreadNotificationCount(sam), 2);

  // Status-only update and re-saving same assignee do not create duplicate notifications.
  await store.updateReport(admin, String(report._id), { status: 'in_progress' });
  await store.updateReport(admin, String(report._id), { assigneeId: String(sam._id) });
  assert.equal(await store.unreadNotificationCount(sam), 2);

  // Unassigning creates no notification; assigning multiple members notifies only newly added non-actor assignees.
  await store.updateReport(admin, String(report._id), { assigneeId: null });
  assert.equal(await store.unreadNotificationCount(sam), 2);
  await store.updateReport(sam, String(report._id), { assigneeIds: [String(sam._id), String(alex._id)] });
  assert.equal(await store.unreadNotificationCount(sam), 2);
  assert.equal(await store.unreadNotificationCount(alex), 2);
  // Adding admin alongside existing alex only notifies admin (not alex again).
  await store.updateReport(sam, String(report._id), { assigneeIds: [String(alex._id), String(admin._id)] });
  assert.equal(await store.unreadNotificationCount(alex), 2);
  assert.equal(await store.unreadNotificationCount(admin), 1);

  // External API issue creation with multiple assignees notifies each assignee once (not on idempotent replay).
  const { key } = await store.createApiKey(admin, {
   name: 'Sync',
   projectId: String(project._id),
   scopes: ['issues:write', 'issues:read']
  });
  const firstExternal = await store.createExternalIssue(
   key,
   admin,
   {
    title: 'Checkout spinner stuck',
    assigneeEmails: [sam.email, alex.email],
    reporter: { email: 'customer@outside.test', name: 'Customer' },
    externalId: 'ext-101'
   }
  );
  assert.equal(firstExternal.created, true);
  assert.deepEqual(firstExternal.report.assigneeIds, [String(sam._id), String(alex._id)]);
  assert.equal(await store.unreadNotificationCount(sam), 3);
  assert.equal(await store.unreadNotificationCount(alex), 3);
  const dupExternal = await store.createExternalIssue(
   key,
   admin,
   {
    title: 'Checkout spinner stuck',
    assigneeEmails: [sam.email, alex.email],
    externalId: 'ext-101'
   }
  );
  assert.equal(dupExternal.created, false);
  assert.equal(await store.unreadNotificationCount(sam), 3);
  assert.equal(await store.unreadNotificationCount(alex), 3);

  // Listing and filtering.
  const allSam = await store.listNotifications(sam);
  assert.equal(allSam.total, 3);
  assert.equal(allSam.unreadCount, 3);
  assert.equal(allSam.notifications.length, 3);
  assert.equal(allSam.notifications[0].kind, 'assignment');
  assert.equal(allSam.notifications[0].reportTitle, 'Checkout spinner stuck');
  assert.equal(allSam.notifications[0].actor?.guest, true);
  assert.equal('email' in (allSam.notifications[0].actor || {}), false);

  const mentionsOnly = await store.listNotifications(sam, new URLSearchParams({ filter: 'mention' }));
  assert.equal(mentionsOnly.total, 1);
  assert.equal(mentionsOnly.notifications[0].kind, 'mention');
  assert.equal(mentionsOnly.notifications[0].reportStatus, 'in_progress');
  assert.equal(mentionsOnly.notifications[0].projectName, 'Portal');

  const assignmentsOnly = await store.listNotifications(sam, new URLSearchParams({ filter: 'assignment' }));
  assert.equal(assignmentsOnly.total, 2);

  // Username update reflects in mention notifications.
  await store.updateProfile(sam, { firstName: 'Sam', lastName: 'Lee', username: 'sam_renamed' });
  const refreshedMention = await store.listNotifications(sam, new URLSearchParams({ filter: 'mention' }));
  assert.equal(
   refreshedMention.notifications[0].mentions?.find((m: any) => m._id === String(sam._id))?.username,
   'sam_renamed'
  );

  // Marking read / unread and recipient isolation.
  const targetId = String(mentionsOnly.notifications[0]._id);
  await assert.rejects(() => store.markNotificationRead(alex, targetId, true), /Notification not found/);
  const markedRead = await store.markNotificationRead(sam, targetId, true);
  assert.ok(markedRead.notification.readAt instanceof Date);
  assert.equal(markedRead.unreadCount, 2);

  const unreadOnly = await store.listNotifications(sam, new URLSearchParams({ filter: 'unread' }));
  assert.equal(unreadOnly.total, 2);

  const markedUnread = await store.markNotificationRead(sam, targetId, false);
  assert.equal(markedUnread.notification.readAt, null);
  assert.equal(markedUnread.unreadCount, 3);

  // Mark all read affects only caller.
  const allRead = await store.markAllNotificationsRead(sam);
  assert.equal(allRead.unreadCount, 0);
  assert.equal(await store.unreadNotificationCount(sam), 0);
  assert.equal(await store.unreadNotificationCount(alex), 3);

  // Validation errors.
  await assert.rejects(() => store.listNotifications(sam, new URLSearchParams({ filter: 'invalid' })));
  await assert.rejects(() => store.listNotifications(sam, new URLSearchParams({ offset: '-1' })));
  await assert.rejects(() => store.listNotifications(sam, new URLSearchParams({ limit: '500' })));
 } finally {
  if (previousDomains === undefined) delete process.env.ALLOWED_EMAIL_DOMAINS;
  else process.env.ALLOWED_EMAIL_DOMAINS = previousDomains;
  await client.close();
  await mongo.stop();
 }
});

test('notifications page, header bell, and portal notification API work end to end', async () => {
 const origin = 'http://localhost:5189';
 const pepper = 'synthetic-notifications-http-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('notifications_http'));
 await store.init();
 process.env.AUTH_CODE_SECRET = pepper;
 process.env.ALLOWED_EMAIL_DOMAINS = 'example.test';

 const adminAuth = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 await addTeammate(store,'member@example.test');
 const memberAuth = (await store.consumeLogin(await store.issueLogin('member@example.test'), 'admin@example.test'))!;
 const member = await store.updateProfile(memberAuth.user, {
  firstName: 'Jordan',
  lastName: 'Miles',
  username: 'jordan_m'
 });
 const project = await store.createProject(adminAuth.user, { name: 'Marketing site', origins: ['https://site.test'] });
 const report = await store.createReport(adminAuth.user, {
  projectId: String(project._id),
  title: 'Pricing table misaligned',
  page: 'https://site.test/pricing',
  environment: 'production'
 });
 await store.addComment(adminAuth.user, String(report._id), 'Can @jordan_m take a look?');
 await store.updateReport(adminAuth.user, String(report._id), { assigneeId: String(member._id) });

 // Create a device bearer token to verify portalOnly enforcement.
 const invite = await store.createInvitation(adminAuth.user, {
  projectId: String(project._id),
  rules: [member.email]
 });
 const challenge = (await store.requestExtensionCode(invite.token, member.email))!;
 const device = (await store.exchangeExtensionCode(member.email, challenge.code))!;

 const app = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5189', '--strictPort'],
  {
   env: {
    ...process.env,
    APP_ENV: 'development',
    NODE_ENV: 'development',
    AUTH_CODE_SECRET: pepper,
    APP_ORIGIN: origin,
    MONGODB_URI: mongo.getUri(),
    MONGODB_DATABASE: 'notifications_http',
    ALLOWED_EMAIL_DOMAINS: 'example.test'
   },
   stdio: 'ignore'
  }
 );

 const memberHeaders = { Cookie: 'feedback_session=' + memberAuth.token };
 const adminHeaders = { Cookie: 'feedback_session=' + adminAuth.token };
 const memberMutationHeaders = {
  ...memberHeaders,
  Origin: origin,
  'Content-Type': 'application/json'
 };

 try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
   try {
    ready = (await fetch(origin + '/api/me')).status === 401;
   } catch {}
   if (ready) break;
   await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'dev server did not become ready');

  // Unauthenticated access redirects / returns 401.
  const anonPage = await fetch(origin + '/notifications', { redirect: 'manual' });
  assert.equal(anonPage.status, 303);
  assert.equal(new URL(anonPage.headers.get('location')!, origin).searchParams.get('next'), '/notifications');
  assert.equal((await fetch(origin + '/api/notifications')).status, 401);

  // Extension bearer cannot access portal-only notifications endpoints.
  assert.equal(
   (await fetch(origin + '/api/notifications', { headers: { Authorization: 'Bearer ' + device.token } })).status,
   403
  );

  // Header bell renders on /inbox with unread count badge.
  const inboxHtml = await (await fetch(origin + '/inbox', { headers: memberHeaders })).text();
  assert.ok(inboxHtml.includes('href="/notifications"'));
  assert.ok(inboxHtml.includes('Notifications (2 unread)'));

  // /notifications page renders both mention and assignment notifications.
  const pageResponse = await fetch(origin + '/notifications', { headers: memberHeaders });
  assert.equal(pageResponse.status, 200);
  const pageHtml = await pageResponse.text();
  assert.ok(pageHtml.includes('Pricing table misaligned'));
  assert.ok(pageHtml.includes('mentioned you on'));
  assert.ok(pageHtml.includes('assigned'));
  assert.ok(pageHtml.includes('Can '));

  // API listing, validation, isolation, and read transitions.
  const listRes = await fetch(origin + '/api/notifications', { headers: memberHeaders });
  assert.equal(listRes.status, 200);
  const list = await listRes.json();
  assert.equal(list.unreadCount, 2);
  assert.equal(list.notifications.length, 2);

  const firstId = list.notifications[0]._id;
  // Invalid payload rejected.
  const badPatch = await fetch(origin + '/api/notifications/' + firstId, {
   method: 'PATCH',
   headers: memberMutationHeaders,
   body: JSON.stringify({ read: 'yes' })
  });
  assert.equal(badPatch.status, 400);

  // Another user cannot mark member's notification.
  const foreignPatch = await fetch(origin + '/api/notifications/' + firstId, {
   method: 'PATCH',
   headers: { ...adminHeaders, Origin: origin, 'Content-Type': 'application/json' },
   body: JSON.stringify({ read: true })
  });
  assert.equal(foreignPatch.status, 404);

  // Member marks one notification read.
  const okPatch = await fetch(origin + '/api/notifications/' + firstId, {
   method: 'PATCH',
   headers: memberMutationHeaders,
   body: JSON.stringify({ read: true })
  });
  assert.equal(okPatch.status, 200);
  assert.equal((await okPatch.json()).unreadCount, 1);

  // Mark all read clears badge.
  const readAllRes = await fetch(origin + '/api/notifications/read-all', {
   method: 'POST',
   headers: memberMutationHeaders,
   body: JSON.stringify({})
  });
  assert.equal(readAllRes.status, 200);
  assert.equal((await readAllRes.json()).unreadCount, 0);

  const afterHtml = await (await fetch(origin + '/inbox', { headers: memberHeaders })).text();
  assert.ok(afterHtml.includes('aria-label="Notifications"'));
  assert.ok(!afterHtml.includes('unread)'));
 } finally {
  if (app.exitCode === null) {
   const done = new Promise((resolve) => app.once('exit', resolve));
   app.kill('SIGTERM');
   await done;
  }
  await client.close();
  await mongo.stop();
 }
});
