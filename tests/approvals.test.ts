import { addTeammate } from './team-fixture.js';
Object.assign(process.env, {
 APP_ENV: 'development',
 NODE_ENV: 'development',
 MAILPIT_API_URL: '',
 DEV_FILE_MAIL: 'true',
 PRIVATE_DEV_SETUP: 'true',
 AUTH_CODE_SECRET: 'synthetic-approvals-test-secret-32-bytes'
});
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { spawn } from 'node:child_process';
import { Store } from '../src/lib/server/store.js';
import { Problem } from '../src/lib/server/policy.js';
import { allowDeviceRoute } from '../src/lib/server/extension-api.js';
import { openApiSpec, serializeIssue } from '../src/lib/server/public-api.js';

test('store enforces required assignee approvals before resolving, logs activity, and preserves invariants under concurrency', async () => {
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const store = new Store(client.db('approvals_store'));
  await store.init();
  const login = async (email: string) =>
   (await store.consumeLogin(await store.issueLogin(email), 'admin@example.test'))!.user;

  const admin = await login('admin@example.test');
  await addTeammate(store, 'alice@example.test');
  await addTeammate(store, 'bob@example.test');
  await addTeammate(store, 'carol@example.test');
  const alice = await login('alice@example.test');
  const bob = await login('bob@example.test');
  const carol = await login('carol@example.test');

  const project = await store.createProject(admin, { name: 'Web App' });
  const report = await store.createReport(admin, {
   projectId: String(project._id),
   title: 'Checkout button misaligned',
   description: 'Overlaps total on mobile',
   page: 'https://example.test/checkout',
   environment: 'staging'
  });
  const reportId = String(report._id);
  assert.deepEqual(report.requiredApproverIds, []);
  assert.deepEqual(report.approvals, []);

  // Cannot require approval from someone who is not assigned.
  await assert.rejects(
   () => store.updateReport(admin, reportId, { requiredApproverIds: [String(alice._id)] }),
   (error: any) => error instanceof Problem && error.status === 400 && /Required approvers must be assigned/.test(error.message)
  );

  // Assign Alice, Bob, Carol; require approval from Alice and Bob only.
  const assigned = await store.updateReport(admin, reportId, {
   assigneeIds: [String(alice._id), String(bob._id), String(carol._id)],
   requiredApproverIds: [String(alice._id), String(bob._id)]
  });
  assert.deepEqual(assigned.requiredApproverIds, [String(alice._id), String(bob._id)]);
  assert.deepEqual(assigned.approvals, []);

  // Resolving is blocked until both Alice and Bob approve.
  await assert.rejects(
   () => store.updateReport(admin, reportId, { status: 'resolved' }),
   (error: any) => error instanceof Problem && error.status === 409 && error.code === 'APPROVAL_REQUIRED' && /2 approvers/.test(error.message)
  );

  // Non-required assignee (Carol) and unassigned admin cannot approve.
  await assert.rejects(
   () => store.setApproval(carol, reportId, true),
   (error: any) => error instanceof Problem && error.status === 403
  );
  await assert.rejects(
   () => store.setApproval(admin, reportId, true),
   (error: any) => error instanceof Problem && error.status === 403
  );

  // Alice approves (idempotent on second call).
  const afterAlice = await store.setApproval(alice, reportId, true);
  assert.equal(afterAlice.approvals.length, 1);
  assert.equal(afterAlice.approvals[0].userId, String(alice._id));
  await store.setApproval(alice, reportId, true);

  // Moving between open and in_progress preserves Alice's approval.
  const inProgress = await store.updateReport(admin, reportId, { status: 'in_progress' });
  assert.equal(inProgress.status, 'in_progress');
  assert.equal(inProgress.approvals.length, 1);

  // Still blocked because Bob has not approved yet.
  await assert.rejects(
   () => store.updateReport(admin, reportId, { status: 'resolved' }),
   (error: any) => error instanceof Problem && error.status === 409 && error.code === 'APPROVAL_REQUIRED' && /1 approver/.test(error.message)
  );

  // Alice can revoke approval before resolution, then re-approve.
  const revoked = await store.setApproval(alice, reportId, false);
  assert.deepEqual(revoked.approvals, []);
  await store.setApproval(alice, reportId, false); // idempotent
  await store.setApproval(alice, reportId, true);

  // Bob approves; now anyone can resolve the issue.
  const afterBob = await store.setApproval(bob, reportId, true);
  assert.equal(afterBob.approvals.length, 2);

  const resolved = await store.updateReport(carol, reportId, { status: 'resolved' });
  assert.equal(resolved.status, 'resolved');

  // Cannot add a new unapproved required approver or revoke approval while resolved.
  await assert.rejects(
   () => store.updateReport(admin, reportId, { requiredApproverIds: [String(alice._id), String(bob._id), String(carol._id)] }),
   (error: any) => error instanceof Problem && error.status === 409 && error.code === 'APPROVAL_REQUIRED'
  );
  await assert.rejects(
   () => store.setApproval(alice, reportId, false),
   (error: any) => error instanceof Problem && error.status === 409 && error.code === 'ISSUE_RESOLVED'
  );

  // Reopening clears prior approvals so changes require fresh sign-off.
  const reopened = await store.updateReport(admin, reportId, { status: 'open' });
  assert.equal(reopened.status, 'open');
  assert.deepEqual(reopened.requiredApproverIds, [String(alice._id), String(bob._id)]);
  assert.deepEqual(reopened.approvals, []);
  await assert.rejects(
   () => store.updateReport(admin, reportId, { status: 'resolved' }),
   (error: any) => error instanceof Problem && error.status === 409 && error.code === 'APPROVAL_REQUIRED'
  );

  // Unassigning Bob automatically removes Bob from requiredApproverIds; Alice approving now unblocks resolution.
  const withoutBob = await store.updateReport(admin, reportId, { assigneeIds: [String(alice._id), String(carol._id)] });
  assert.deepEqual(withoutBob.requiredApproverIds, [String(alice._id)]);
  await store.setApproval(alice, reportId, true);

  // Concurrent race: Alice revoking vs admin resolving must never leave a resolved issue with missing approvals.
  await Promise.allSettled([
   store.setApproval(alice, reportId, false),
   store.updateReport(admin, reportId, { status: 'resolved' })
  ]);
  const finalState = await store.report(reportId);
  if (finalState.status === 'resolved') {
   assert.ok(finalState.approvals.some((a) => a.userId === String(alice._id)), 'resolved issue must have Alice approval');
  }

  // Activity log captures approval requirements and approvals without duplicates.
  const { activity } = await store.reportActivity(reportId);
  const reqEvents = activity.filter((e) => e.kind === 'approval_requirement');
  const approvalEvents = activity.filter((e) => e.kind === 'approval');
  assert.ok(reqEvents.length >= 2);
  assert.deepEqual(reqEvents[0].added, [String(alice._id), String(bob._id)]);
  assert.deepEqual(reqEvents[1].removed, [String(bob._id)]);
  assert.ok(approvalEvents.some((e) => e.authorId === String(alice._id) && e.approved === true));
  assert.ok(approvalEvents.some((e) => e.authorId === String(alice._id) && e.approved === false));
  assert.ok(approvalEvents.some((e) => e.authorId === String(bob._id) && e.approved === true));
 } finally {
  await client.close();
  await mongo.stop();
 }
});

test('portal API and public /api/v1 expose and enforce issue approval requirements end to end', async () => {
 const origin = 'http://localhost:5187';
 const pepper = 'synthetic-approvals-http-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('approvals_http'));
 await store.init();
 process.env.AUTH_CODE_SECRET = pepper;

 const admin = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 await addTeammate(store, 'reviewer@example.test');
 const reviewer = (await store.consumeLogin(await store.issueLogin('reviewer@example.test'), 'admin@example.test'))!;
 const project = await store.createProject(admin.user, { name: 'Release Portal' });
 const projectId = String(project._id);
 const { token: apiToken } = await store.createApiKey(admin.user, {
  name: 'Release CI',
  projectId,
  scopes: ['issues:read', 'issues:write']
 });

 // Check OpenAPI and serializeIssue shape.
 const spec = openApiSpec(origin);
 assert.ok(spec.components.schemas.Issue.properties.requiredApproverIds);
 assert.ok(spec.components.schemas.Issue.properties.approvals);
 assert.ok(spec.paths['/issues'].post.responses['409']);
 assert.ok(spec.paths['/issues/{id}/approval']?.post);
 const serialized = serializeIssue({
  _id: '507f1f77bcf86cd799439011',
  assigneeIds: ['a', 'b'],
  requiredApproverIds: ['a', 'not-assigned'],
  approvals: [{ userId: 'a', approvedAt: '2026-01-01T00:00:00.000Z' }, { userId: 'b', approvedAt: '2026-01-01T00:00:00.000Z' }]
 }, origin);
 assert.deepEqual(serialized.requiredApproverIds, ['a']);
 assert.equal(serialized.approvals.length, 1);

 const app = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5187', '--strictPort'], {
  env: {
   ...process.env,
   APP_ENV: 'development',
   NODE_ENV: 'development',
   AUTH_CODE_SECRET: pepper,
   APP_ORIGIN: origin,
   MONGODB_URI: mongo.getUri(),
   MONGODB_DATABASE: 'approvals_http',
   ALLOWED_EMAIL_DOMAINS: 'example.test',
   BOOTSTRAP_ADMIN_EMAIL: 'admin@example.test'
  },
  stdio: 'ignore'
 });

 const adminHeaders = { Origin: origin, Cookie: 'feedback_session=' + admin.token, 'Content-Type': 'application/json' };
 const reviewerHeaders = { Origin: origin, Cookie: 'feedback_session=' + reviewer.token, 'Content-Type': 'application/json' };
 const apiHeaders = { Authorization: 'Bearer ' + apiToken, 'Content-Type': 'application/json' };

 try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
   try { ready = (await fetch(origin + '/api/me')).status === 401; } catch {}
   if (ready) break;
   await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'isolated app ready');

  // Cannot create an already-resolved issue with unapproved required approvers via /api/v1.
  const badCreate = await fetch(origin + '/api/v1/issues', {
   method: 'POST',
   headers: apiHeaders,
   body: JSON.stringify({
    title: 'Already closed?',
    status: 'resolved',
    assigneeEmails: ['admin@example.test', 'reviewer@example.test'],
    requiredApproverEmails: ['reviewer@example.test']
   })
  });
  assert.equal(badCreate.status, 409);
  assert.equal((await badCreate.json()).code, 'APPROVAL_REQUIRED');

  // Create open issue requiring approval from both admin and reviewer.
  const createdRes = await fetch(origin + '/api/v1/issues', {
   method: 'POST',
   headers: apiHeaders,
   body: JSON.stringify({
    title: 'Verify pricing banner',
    assigneeEmails: ['admin@example.test', 'reviewer@example.test'],
    requiredApproverEmails: ['admin@example.test', 'reviewer@example.test']
   })
  });
  assert.equal(createdRes.status, 201);
  const { issue } = await createdRes.json();
  assert.deepEqual(issue.requiredApproverIds, [String(admin.user._id), String(reviewer.user._id)]);
  assert.deepEqual(issue.approvals, []);

  // Portal PATCH cannot resolve while approvals are pending.
  const blockedPortal = await fetch(origin + '/api/reports/' + issue.id, {
   method: 'PATCH',
   headers: adminHeaders,
   body: JSON.stringify({ status: 'resolved' })
  });
  assert.equal(blockedPortal.status, 409);

  // Invalid approval body returns 400.
  const badApproval = await fetch(origin + '/api/reports/' + issue.id + '/approval', {
   method: 'POST',
   headers: reviewerHeaders,
   body: JSON.stringify({ approved: 'yes' })
  });
  assert.equal(badApproval.status, 400);

  // Reviewer approves via portal API.
  const reviewerApprove = await fetch(origin + '/api/reports/' + issue.id + '/approval', {
   method: 'POST',
   headers: reviewerHeaders,
   body: JSON.stringify({ approved: true })
  });
  assert.equal(reviewerApprove.status, 200);
  const afterReviewer = await reviewerApprove.json();
  assert.equal(afterReviewer.approvals.length, 1);

  // Public API PATCH still blocked (admin hasn't approved yet).
  const blockedApi = await fetch(origin + '/api/v1/issues/' + issue.id, {
   method: 'PATCH',
   headers: apiHeaders,
   body: JSON.stringify({ status: 'resolved' })
  });
  assert.equal(blockedApi.status, 409);
  assert.equal((await blockedApi.json()).code, 'APPROVAL_REQUIRED');

  // Admin approves via public API (/api/v1/issues/:id/approval).
  const adminApprove = await fetch(origin + '/api/v1/issues/' + issue.id + '/approval', {
   method: 'POST',
   headers: apiHeaders,
   body: JSON.stringify({ approved: true })
  });
  assert.equal(adminApprove.status, 200);
  const afterAdmin = await adminApprove.json();
  assert.equal(afterAdmin.issue.approvals.length, 2);

  // Now resolving succeeds via public API.
  const resolvedRes = await fetch(origin + '/api/v1/issues/' + issue.id, {
   method: 'PATCH',
   headers: apiHeaders,
   body: JSON.stringify({ status: 'resolved' })
  });
  assert.equal(resolvedRes.status, 200);
  const resolvedBody = await resolvedRes.json();
  assert.equal(resolvedBody.issue.status, 'resolved');

  // Reviewer cannot revoke approval while resolved.
  const revokeWhileResolved = await fetch(origin + '/api/reports/' + issue.id + '/approval', {
   method: 'POST',
   headers: reviewerHeaders,
   body: JSON.stringify({ approved: false })
  });
  assert.equal(revokeWhileResolved.status, 409);
 } finally {
  app.kill('SIGTERM');
  await client.close();
  await mongo.stop();
 }
});

test('removing an organization member clears their approval requirements on unresolved issues while preserving resolved history', async () => {
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const store = new Store(client.db('approvals_member_removal'));
  await store.init();
  const login = async (email: string) =>
   (await store.consumeLogin(await store.issueLogin(email), 'admin@example.test'))!.user;

  const admin = await login('admin@example.test');
  await addTeammate(store, 'alice@example.test');
  await addTeammate(store, 'bob@example.test');
  const alice = await login('alice@example.test');
  const bob = await login('bob@example.test');

  const project = await store.createProject(admin, { name: 'Portal' });
  const unresolved = await store.createReport(admin, {
   projectId: String(project._id),
   title: 'Blocked by departing member',
   page: 'https://example.test/open',
   environment: 'staging'
  });
  await store.updateReport(admin, String(unresolved._id), {
   assigneeIds: [String(alice._id), String(bob._id)],
   requiredApproverIds: [String(alice._id), String(bob._id)]
  });
  await store.setApproval(bob, String(unresolved._id), true);

  // Resolving is blocked while Alice has not approved.
  await assert.rejects(
   () => store.updateReport(admin, String(unresolved._id), { status: 'resolved' }),
   (error: any) => error instanceof Problem && error.status === 409 && error.code === 'APPROVAL_REQUIRED'
  );

  // Create a second issue where Alice approved and the issue is already resolved.
  const resolved = await store.createReport(admin, {
   projectId: String(project._id),
   title: 'Already resolved with Alice approval',
   page: 'https://example.test/resolved',
   environment: 'staging'
  });
  await store.updateReport(admin, String(resolved._id), {
   assigneeIds: [String(alice._id)],
   requiredApproverIds: [String(alice._id)]
  });
  await store.setApproval(alice, String(resolved._id), true);
  await store.updateReport(admin, String(resolved._id), { status: 'resolved' });

  // Also test an unresolved issue where Alice had already approved (both requiredApproverIds and approvals pulled).
  const unresolvedApproved = await store.createReport(admin, {
   projectId: String(project._id),
   title: 'Unresolved where Alice approved',
   page: 'https://example.test/open-approved',
   environment: 'staging'
  });
  await store.updateReport(admin, String(unresolvedApproved._id), {
   assigneeIds: [String(alice._id), String(bob._id)],
   requiredApproverIds: [String(alice._id), String(bob._id)]
  });
  await store.setApproval(alice, String(unresolvedApproved._id), true);

  // Remove Alice from the organization.
  await store.organizations.change(store.organizationId, admin.email, alice.email, null);

  // Unresolved issue no longer requires Alice and can now be resolved since Bob approved.
  const afterRemovalOpen = await store.report(String(unresolved._id));
  assert.deepEqual(afterRemovalOpen.requiredApproverIds, [String(bob._id)]);
  assert.deepEqual(afterRemovalOpen.approvals.map((a) => a.userId), [String(bob._id)]);
  const nowResolved = await store.updateReport(admin, String(unresolved._id), { status: 'resolved' });
  assert.equal(nowResolved.status, 'resolved');

  // Unresolved issue where Alice had approved also has Alice's approval record pulled.
  const rawUnresolvedApproved = await store.db.collection('reports').findOne({ _id: unresolvedApproved._id });
  assert.deepEqual(rawUnresolvedApproved?.requiredApproverIds, [String(bob._id)]);
  assert.deepEqual(rawUnresolvedApproved?.approvals, []);

  // Already-resolved issue retains Alice's historical approval record.
  const afterRemovalResolved = await store.report(String(resolved._id));
  assert.equal(afterRemovalResolved.status, 'resolved');
  assert.deepEqual(afterRemovalResolved.requiredApproverIds, [String(alice._id)]);
  assert.deepEqual(afterRemovalResolved.approvals.map((a) => a.userId), [String(alice._id)]);
 } finally {
  await client.close();
  await mongo.stop();
 }
});

test('reopening a resolved issue clears departed required approvers while requiring fresh approval from active ones', async () => {
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const store = new Store(client.db('approvals_reopen_departed'));
  await store.init();
  const login = async (email: string) =>
   (await store.consumeLogin(await store.issueLogin(email), 'admin@example.test'))!.user;

  const admin = await login('admin@example.test');
  await addTeammate(store, 'alice@example.test');
  await addTeammate(store, 'bob@example.test');
  const alice = await login('alice@example.test');
  const bob = await login('bob@example.test');

  const project = await store.createProject(admin, { name: 'Portal' });

  // Case 1: Resolved issue whose sole required approver leaves the organization.
  const soleReport = await store.createReport(admin, {
   projectId: String(project._id),
   title: 'Sole approver departs',
   page: 'https://example.test/sole',
   environment: 'staging'
  });
  await store.updateReport(admin, String(soleReport._id), {
   assigneeIds: [String(alice._id)],
   requiredApproverIds: [String(alice._id)]
  });
  await store.setApproval(alice, String(soleReport._id), true);
  await store.updateReport(admin, String(soleReport._id), { status: 'resolved' });

  // Case 2: Resolved issue with both a departing approver (Alice) and a remaining active approver (Bob).
  const sharedReport = await store.createReport(admin, {
   projectId: String(project._id),
   title: 'One of two approvers departs',
   page: 'https://example.test/shared',
   environment: 'staging'
  });
  await store.updateReport(admin, String(sharedReport._id), {
   assigneeIds: [String(alice._id), String(bob._id)],
   requiredApproverIds: [String(alice._id), String(bob._id)]
  });
  await store.setApproval(alice, String(sharedReport._id), true);
  await store.setApproval(bob, String(sharedReport._id), true);
  await store.updateReport(admin, String(sharedReport._id), { status: 'resolved' });

  // Remove Alice from the organization; historical approval data remains intact while resolved.
  await store.organizations.change(store.organizationId, admin.email, alice.email, null);
  const soleResolved = await store.report(String(soleReport._id));
  assert.deepEqual(soleResolved.requiredApproverIds, [String(alice._id)]);
  assert.deepEqual(soleResolved.approvals.map((a) => a.userId), [String(alice._id)]);

  // Reopening Case 1 clears Alice from requiredApproverIds, logs removal, and avoids deadlock.
  const soleReopened = await store.updateReport(admin, String(soleReport._id), { status: 'open' });
  assert.equal(soleReopened.status, 'open');
  assert.deepEqual(soleReopened.requiredApproverIds, []);
  assert.deepEqual(soleReopened.approvals, []);
  const soleActivity = (await store.reportActivity(String(soleReport._id))).activity;
  assert.ok(
   soleActivity.some((e) => e.kind === 'approval_requirement' && e.added.length === 0 && e.removed.includes(String(alice._id))),
   'expected approval_requirement activity removing departed approver on reopen'
  );
  const soleResolvedAgain = await store.updateReport(admin, String(soleReport._id), { status: 'resolved' });
  assert.equal(soleResolvedAgain.status, 'resolved');

  // Reopening Case 2 clears Alice but retains Bob (who must submit fresh approval).
  const sharedReopened = await store.updateReport(admin, String(sharedReport._id), { status: 'open' });
  assert.equal(sharedReopened.status, 'open');
  assert.deepEqual(sharedReopened.requiredApproverIds, [String(bob._id)]);
  assert.deepEqual(sharedReopened.approvals, []);
  const sharedActivity = (await store.reportActivity(String(sharedReport._id))).activity;
  assert.ok(
   sharedActivity.some((e) => e.kind === 'approval_requirement' && e.added.length === 0 && e.removed.includes(String(alice._id))),
   'expected approval_requirement activity removing departed approver on shared reopen'
  );
  await assert.rejects(
   () => store.updateReport(admin, String(sharedReport._id), { status: 'resolved' }),
   (error: any) => error instanceof Problem && error.status === 409 && error.code === 'APPROVAL_REQUIRED' && /1 approver/.test(error.message)
  );
  await store.setApproval(bob, String(sharedReport._id), true);
  const sharedResolvedAgain = await store.updateReport(admin, String(sharedReport._id), { status: 'resolved' });
  assert.equal(sharedResolvedAgain.status, 'resolved');
 } finally {
  await client.close();
  await mongo.stop();
 }
});

test('allowDeviceRoute rejects POST reports/:id/approval with 403', () => {
 assert.throws(
  () => allowDeviceRoute('POST', 'reports/507f1f77bcf86cd799439011/approval'),
  (error: any) => error instanceof Problem && error.status === 403
 );
});

test('serializeIssue deduplicates duplicate userId entries in approvals', () => {
 const serialized = serializeIssue({
  _id: '507f1f77bcf86cd799439011',
  assigneeIds: ['a', 'b'],
  requiredApproverIds: ['a', 'b'],
  approvals: [
   { userId: 'a', approvedAt: '2026-01-01T00:00:00.000Z' },
   { userId: 'a', approvedAt: '2026-01-02T00:00:00.000Z' },
   { userId: 'b', approvedAt: '2026-01-03T00:00:00.000Z' }
  ]
 }, 'http://localhost:5173');
 assert.deepEqual(serialized.approvals, [
  { userId: 'a', approvedAt: '2026-01-01T00:00:00.000Z' },
  { userId: 'b', approvedAt: '2026-01-03T00:00:00.000Z' }
 ]);
});
