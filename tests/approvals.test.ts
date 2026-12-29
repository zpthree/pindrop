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
import { Problem, reportFilter } from '../src/lib/server/policy.js';
import { allowDeviceRoute, issueDevice } from '../src/lib/server/extension-api.js';
import { openApiSpec, serializeIssue } from '../src/lib/server/public-api.js';

const testExtensionId = 'b'.repeat(32);
const testExtensionOrigin = 'chrome-extension://' + testExtensionId;

test('changes required is an unresolved issue status in filters and OpenAPI', () => {
 assert.equal(reportFilter(new URLSearchParams('status=changes_required')).status, 'changes_required');
 assert.deepEqual(reportFilter(new URLSearchParams('status=unresolved')).status, { $ne: 'resolved' });
 const { components, paths } = openApiSpec('https://example.test');
 const statuses = ['open', 'in_progress', 'changes_required', 'resolved'];
 const fields = components.schemas.Comment.properties as Record<string, unknown>;
 assert.equal('changeRequired' in fields, false);
 assert.equal('changeResolvedAt' in fields, false);
 assert.equal('changeResolvedBy' in fields, false);
 assert.match(paths['/issues/{id}'].patch.responses['409'].description, /required approvals/i);
 assert.deepEqual(components.schemas.Issue.properties.status.enum, statuses);
 assert.deepEqual(components.schemas.CreateIssueRequest.properties.status.enum, statuses);
 assert.deepEqual(paths['/issues/{id}'].patch.requestBody.content['application/json'].schema.properties.status.enum, statuses);
 assert.deepEqual(paths['/issues'].get.parameters.find(p => p.name === 'status')?.schema.enum, [...statuses, 'unresolved', 'all']);
});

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
   CHROME_EXTENSION_IDS: testExtensionId,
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

  const comment = (action: unknown, headers = reviewerHeaders, replyToId?: string) =>
   fetch(origin + '/api/reports/' + issue.id + '/comments', {
    method: 'POST', headers, body: JSON.stringify({ body: 'Review feedback', action, replyToId })
   });
  const comments = store.db.collection('comments');
  const count = () => comments.countDocuments({ reportId: issue.id });
  assert.equal((await comment('require_changes')).status, 400);
  await store.updateReport(reviewer.user, issue.id, { status: 'changes_required' });
  const afterReopen = await store.report(issue.id);
  assert.equal(afterReopen.status, 'changes_required');
  assert.deepEqual(afterReopen.approvals, []);

  const ordinaryRes = await comment(undefined);
  assert.equal(ordinaryRes.status, 201);
  const root = await ordinaryRes.json();
  assert.equal(root.body, 'Review feedback');
  assert.equal(root.reportId, issue.id);
  assert.equal(root.authorId, String(reviewer.user._id));
  assert.ok(!('action' in root));

  const reportUrl = origin + '/api/reports/' + issue.id;
  const changeUrl = reportUrl + '/comments/' + root._id + '/change';
  const device = await issueDevice(store, admin.user, store.organizationId);
  const deviceHeaders = { Origin: testExtensionOrigin, Authorization: 'Bearer ' + device.token, 'Content-Type': 'application/json' };
  assert.equal((await fetch(reportUrl, { headers: deviceHeaders })).status, 200);
  const deniedDevice = await fetch(reportUrl + '/comments', {
   method: 'POST', headers: deviceHeaders, body: JSON.stringify({ body: 'Device comment', action: 'approve' })
  });
  assert.equal(deniedDevice.status, 403);
  assert.equal((await deniedDevice.json()).error, 'Comment actions require workspace access');
  assert.equal((await fetch(changeUrl, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ done: true }) })).status, 404);
  const detail = await (await fetch(reportUrl, { headers: adminHeaders })).json();
  assert.equal('requestedChanges' in detail, false);

  await addTeammate(store, 'other@example.test');
  const other = (await store.consumeLogin(await store.issueLogin('other@example.test'), 'admin@example.test'))!;
  const denied = await comment('approve', { ...adminHeaders, Cookie: 'feedback_session=' + other.token });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json()).error, 'Only required approvers can approve this issue');
  assert.equal((await comment('approve', reviewerHeaders, root._id)).status, 400);
  // Workspace session lookup excludes guest accounts, so exercise the store guard directly.
  await assert.rejects(store.addComment({ ...reviewer.user, guest: true }, issue.id, 'Guest', { action: 'approve' }),
   (error: unknown) => error instanceof Problem && error.status === 403);
  for (const invalid of ['require_changes', 'resolve', null, false, '']) assert.equal((await comment(invalid)).status, 400);
  assert.equal(await count(), 1);
  assert.deepEqual((await store.report(issue.id)).approvals, []);

  await store.updateReport(admin.user, issue.id, { status: 'in_progress' });
  const approvedComment = await comment('approve');
  assert.equal(approvedComment.status, 201);
  assert.equal((await approvedComment.json()).body, 'Review feedback');
  assert.deepEqual((await store.report(issue.id)).approvals.map(a => a.userId), [String(reviewer.user._id)]);
  assert.equal((await comment('approve', adminHeaders)).status, 201);
  assert.equal(await count(), 3);
  await store.updateReport(reviewer.user, issue.id, { status: 'changes_required' });
  const changed = await store.report(issue.id);
  assert.equal(changed.status, 'changes_required');
  const { activity } = await store.reportActivity(issue.id);
  assert.ok(activity.some(e => e.kind === 'status' && e.from === 'in_progress' && e.to === 'changes_required'));
  assert.equal(activity.filter(e => e.kind === 'approval' && e.approved && e.authorId === String(reviewer.user._id)).length, 2);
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

test('allowDeviceRoute restricts approvals, requested-change toggles and guest renames to the portal', () => {
 const id = '507f1f77bcf86cd799439011';
 const forbidden = (error: unknown) => error instanceof Problem && error.status === 403;
 assert.throws(() => allowDeviceRoute('POST', 'reports/' + id + '/approval'), forbidden);
 assert.throws(() => allowDeviceRoute('POST', 'reports/' + id + '/comments/' + id + '/change'), forbidden);
 assert.throws(() => allowDeviceRoute('PATCH', 'users/' + id), forbidden);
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

test('proof requested-change comments, status restoration, and reconciliation under concurrency', async t => {
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const login = async (store: Store, email: string) =>
  (await store.consumeLogin(await store.issueLogin(email), 'admin@example.test'))!.user;
 const initCheckout = async (dbName: string, teammates: string[] = []) => {
  const store = new Store(client.db(dbName));
  await store.init();
  const admin = await login(store, 'admin@example.test');
  const members = [];
  for (const email of teammates) {
   await addTeammate(store, email);
   members.push(await login(store, email));
  }
  const project = await store.createProject(admin, { name: 'Checkout' });
  return { store, admin, members, projectId: String(project._id) };
 };
 function afterCount(store: Store, write: () => Promise<unknown>, expectZero = false) {
  const count = store.openProofChangeRequestCount.bind(store);
  store.openProofChangeRequestCount = async proofId => {
   const result = await count(proofId);
   if (expectZero) assert.equal(result, 0);
   store.openProofChangeRequestCount = count;
   await write();
   return result;
  };
 }
 try {
  await t.test('checklist blocks marking done, stays idempotent, and restores previous status when finished', async () => {
   const { store, admin, members: [alice, bob], projectId } = await initCheckout(
    'requested_changes_store', ['alice@example.test', 'bob@example.test']
   );
   const proof = await store.createProof(admin, {
    projectId, title: 'Spacing fix', pages: ['https://example.test/checkout']
   });
   const proofId = String(proof._id);
   await store.updateProof(admin, proofId, { status: 'in_progress', assigneeIds: [String(alice._id), String(bob._id)] });

   // Two teammates request changes; status becomes changes_required and remembers in_progress.
   const change1 = await store.addProofComment(alice, proofId, 'Add spacing on mobile @' + bob.username, { action: 'require_changes' });
   // Older mentions store only the account ID and email.
   await store.db.collection('proofComments').updateOne({ _id: change1._id }, { $unset: { 'mentions.0.username': '' } });
   const change2 = await store.addProofComment(bob, proofId, 'Keep promo error visible', { action: 'require_changes' });
   assert.equal(change1.changeRequired, true);
   assert.equal(change1.changeResolvedAt, null);
   assert.equal((await store.proof(proofId)).status, 'changes_required');
   assert.equal((await store.proofRequestedChanges(proofId)).length, 2);

   // Open requested changes block marking the proof done (resolved).
   await assert.rejects(
    () => store.updateProof(admin, proofId, { status: 'resolved' }),
    (error: any) => error instanceof Problem && error.status === 409 && error.code === 'CHANGES_REQUIRED' && /2 open/.test(error.message)
   );

   // Guests and invalid booleans are rejected.
   await assert.rejects(
    () => store.setProofCommentChangeState({ ...alice, guest: true }, proofId, String(change1._id), true),
    (error: any) => error instanceof Problem && error.status === 403
   );
   await assert.rejects(
    () => store.setProofCommentChangeState(admin, proofId, String(change1._id), 'yes'),
    (error: any) => error instanceof Problem && error.status === 400
   );

   // Any workspace participant (admin) can check off change 1; 1 item remains so status stays changes_required.
   const afterFirst = await store.setProofCommentChangeState(admin, proofId, String(change1._id), true);
   assert.ok(afterFirst.changeResolvedAt);
   assert.equal(afterFirst.changeResolvedBy, String(admin._id));
   const proofAfterFirst = await store.proof(proofId);
   assert.equal(proofAfterFirst.status, 'changes_required');
   assert.ok(bob.username);
   assert.equal(afterFirst.mentions[0].username, bob.username);
   const repeated = await store.setProofCommentChangeState(bob, proofId, String(change1._id), true);
   assert.equal(repeated.changeResolvedBy, String(admin._id));
   assert.deepEqual(repeated.changeResolvedAt, afterFirst.changeResolvedAt);
   assert.deepEqual((await store.proof(proofId)).updatedAt, proofAfterFirst.updatedAt);
   assert.equal(repeated.mentions[0].username, bob.username);
   await assert.rejects(
    () => store.updateProof(admin, proofId, { status: 'resolved' }),
    (error: any) => error instanceof Problem && error.status === 409 && error.code === 'CHANGES_REQUIRED' && /1 open/.test(error.message)
   );

   // Checking off the last open item restores previous status (in_progress) and unblocks Done.
   await store.setProofCommentChangeState(alice, proofId, String(change2._id), true);
   assert.equal((await store.proof(proofId)).status, 'in_progress');
   const markedDone = await store.updateProof(admin, proofId, { status: 'resolved' });
   assert.equal(markedDone.status, 'resolved');

   const closed = { status: 409, code: 'PROOF_RESOLVED', message: 'Reopen this proof before requesting changes' };
   await assert.rejects(store.setProofCommentChangeState(bob, proofId, String(change2._id), false), closed);
   await assert.rejects(store.addProofComment(bob, proofId, 'Late request', { action: 'require_changes' }), closed);
   assert.equal(await store.openProofChangeRequestCount(proofId), 0);
   assert.deepEqual(await store.proof(proofId), markedDone);
   await store.updateProof(admin, proofId, { status: 'in_progress' });
   const reopenedChange = await store.setProofCommentChangeState(bob, proofId, String(change2._id), false);
   assert.equal(reopenedChange.changeResolvedAt, null);
   assert.equal((await store.proof(proofId)).status, 'changes_required');
   await assert.rejects(
    () => store.updateProof(admin, proofId, { status: 'resolved' }),
    (error: any) => error instanceof Problem && error.status === 409 && error.code === 'CHANGES_REQUIRED'
   );

   // Deleting the only open requested-change comment restores previous status cleanly.
   await store.deleteProofComment(bob, proofId, String(change2._id));
   assert.equal((await store.proof(proofId)).status, 'in_progress');

   const ordinary = await store.addProofComment(admin, proofId, 'Looks good');
   await assert.rejects(store.setProofCommentChangeState(admin, proofId, String(ordinary._id), true),
    (error: unknown) => error instanceof Problem && error.status === 404 && error.message === 'Requested change not found');

   const toggle = async (done: boolean) => {
    await store.setProofCommentChangeState(alice, proofId, String(change1._id), done);
    return store.proof(proofId);
   };
   await toggle(false);
   await store.updateProof(admin, proofId, { requiredApproverIds: [String(alice._id)] });
   assert.equal((await toggle(true)).status, 'in_progress');
   await store.setProofApproval(alice, proofId, true);
   const reopened = await toggle(false);
   assert.deepEqual(reopened.approvals, []);
   assert.equal(reopened.status, 'changes_required');
   const manual = await store.updateProof(admin, proofId, { status: 'in_progress' });
   const repeatedOpen = await toggle(false);
   assert.equal(repeatedOpen.status, 'in_progress');
   assert.deepEqual(repeatedOpen.updatedAt, manual.updatedAt);
   assert.equal((await toggle(true)).status, 'in_progress');

   await toggle(false);
   await store.db.collection('proofs').updateOne({ _id: proof._id }, { $unset: { statusBeforeChangesRequired: '' } });
   assert.equal((await toggle(true)).status, 'open');
  });

  await t.test('restoring status respects concurrent change requests, manual resolution and approval edits', async () => {
   const { store, admin, projectId } = await initCheckout('requested_changes_races');
   const writer = new Store(store.db);
   const proof = await store.createProof(admin, {
    projectId, title: 'Payment', pages: ['https://example.test/pay']
   });
   const id = String(proof._id);
   const request = (body: string) => writer.addProofComment(admin, id, body, { action: 'require_changes' });
   const finish = async (commentId: string) => {
    await store.setProofCommentChangeState(admin, id, commentId, true);
    return store.proof(id);
   };

   await store.updateProof(admin, id, { status: 'in_progress' });
   const first = await request('Show card errors');
   afterCount(store, () => request('Include a retry button'));
   const interrupted = await finish(String(first._id));
   assert.equal(interrupted.status, 'changes_required');
   assert.equal(interrupted.statusBeforeChangesRequired, 'in_progress');
   assert.equal(await writer.openProofChangeRequestCount(id), 1);

   const pending = (await store.proofRequestedChanges(id)).find(c => !c.changeResolvedAt)!;
   afterCount(store, () => writer.updateProof(admin, id, { status: 'resolved' }));
   assert.equal((await finish(String(pending._id))).status, 'resolved');

   await store.updateProof(admin, id, { status: 'in_progress' });
   const third = await request('Review confirmation');
   // Legacy requests could remember a resolved target.
   await store.db.collection('proofs').updateOne({ _id: proof._id }, { $set: { statusBeforeChangesRequired: 'resolved' } });
   afterCount(store, () => writer.updateProof(admin, id, {
    assigneeIds: [String(admin._id)], requiredApproverIds: [String(admin._id)]
   }));
   assert.equal((await finish(String(third._id))).status, 'in_progress');

   const fourth = await request('Add receipt');
   afterCount(store, async () => {
    await request('Include tax');
    afterCount(store, () => writer.updateProof(admin, id, { status: 'open' }));
   });
   assert.equal((await finish(String(fourth._id))).status, 'open');
  });

  await t.test('proof reconciliation only undoes the version that raced with an open change', async sub => {
   const { store: writer, admin, members: [bob], projectId } = await initCheckout(
    'proof_reconciliation', ['bob@example.test']
   );
   const adminId = String(admin._id);
   const bobId = String(bob._id);
   const proofs = writer.db.collection('proofs');

   async function setup() {
    const store = new Store(writer.db);
    const { _id } = await store.createProof(admin, {
     projectId, title: 'Payment', pages: ['https://example.test/pay']
    });
    const id = String(_id);
    const raw = async () => (await proofs.findOne({ _id }))!;
    const request = () => writer.addProofComment(bob, id, 'Show card errors', { action: 'require_changes' });
    // Stop at the comment insert, before addProofComment updates the proof.
    const insertRequest = () => writer.db.collection('proofComments').insertOne({
     ...writer.scope, projectId, proofId: id, authorId: bobId, body: 'Show retry button', mentions: [],
     createdAt: new Date(), changeRequired: true, changeResolvedAt: null, changeResolvedBy: null
    });
    return { store, id, raw, request, insertRequest, afterEmptyCount: (write: () => Promise<unknown>) => afterCount(store, write, true) };
   }
   const blocked = (error: unknown) => error instanceof Problem && error.status === 409 &&
    error.code === 'CHANGES_REQUIRED' && /1 open/.test(error.message);

   await sub.test('a same-status request invalidates a pending manual resolution', async () => {
    const { store, id, raw, request, afterEmptyCount } = await setup();
    await store.updateProof(admin, id, { status: 'changes_required' });
    const before = await raw();
    afterEmptyCount(request);
    await assert.rejects(store.updateProof(admin, id, { status: 'resolved' }), blocked);
    const after = await raw();
    assert.equal(after.status, 'changes_required');
    assert.equal(after.stateVersion, before.stateVersion + 1);
    assert.equal(await writer.openProofChangeRequestCount(id), 1);
   });

   await sub.test('an inserted request rolls back the entire manual edit without side effects', async () => {
    const { store, id, raw, insertRequest, afterEmptyCount } = await setup();
    await store.updateProof(admin, id, {
     status: 'changes_required', assigneeIds: [adminId], requiredApproverIds: [adminId]
    });
    const approved = await store.setProofApproval(admin, id, true);
    assert.ok(!('stateVersion' in approved));
    const before = await raw();
    assert.equal(before.stateVersion, 3);
    const activity = writer.db.collection('proofActivity');
    const events = await activity.find({ proofId: id }).toArray();
    afterEmptyCount(insertRequest);
    await assert.rejects(store.updateProof(admin, id, {
     status: 'resolved', assigneeIds: [bobId], requiredApproverIds: []
    }), blocked);
    assert.deepEqual(await raw(), { ...before, stateVersion: before.stateVersion + 2 });
    assert.deepEqual(await activity.find({ proofId: id }).toArray(), events);
    assert.equal(await writer.openProofChangeRequestCount(id), 1);
   });

   await sub.test('a later manual override to the restored status survives reconciliation', async () => {
    const { store, id, raw, request } = await setup();
    await store.updateProof(admin, id, { status: 'in_progress' });
    const first = await request();
    let reads = 0;
    store.openProofChangeRequestCount = async proofId => {
     if (++reads === 2) {
      assert.equal((await raw()).status, 'in_progress');
      await request();
      await writer.updateProof(admin, id, { status: 'in_progress' });
     }
     return writer.openProofChangeRequestCount(proofId);
    };
    await store.setProofCommentChangeState(admin, id, String(first._id), true);
    const proof = await store.proof(id);
    assert.equal(proof.status, 'in_progress');
    assert.equal((await raw()).status, 'in_progress');
    assert.equal(await writer.openProofChangeRequestCount(id), 1);
    const { activity } = await store.proofActivity(id);
    assert.deepEqual(activity.filter(e => e.kind === 'status').map(e => [e.from, e.to]), [
     ['open', 'in_progress'], ['in_progress', 'changes_required'], ['changes_required', 'in_progress'],
     ['in_progress', 'changes_required'], ['changes_required', 'in_progress']
    ]);
   });

   await sub.test('undoing an approval downgrade preserves the original resolved target', async () => {
    const { store, id, raw, request, insertRequest, afterEmptyCount } = await setup();
    await store.updateProof(admin, id, { assigneeIds: [adminId] });
    const first = await request();
    await proofs.updateOne({ _id: (await raw())._id }, { $set: { statusBeforeChangesRequired: 'resolved' } });
    await store.updateProof(admin, id, { requiredApproverIds: [adminId] });
    afterEmptyCount(insertRequest);
    await store.setProofCommentChangeState(admin, id, String(first._id), true);
    const proof = await store.proof(id);
    assert.equal(proof.status, 'changes_required');
    assert.equal(proof.statusBeforeChangesRequired, 'resolved');
    assert.deepEqual(proof.approvals, []);
    assert.ok(!('stateVersion' in proof));
    const second = (await store.proofRequestedChanges(id)).find(c => !c.changeResolvedAt)!;
    await store.setProofApproval(admin, id, true);
    await store.setProofCommentChangeState(admin, id, String(second._id), true);
    assert.equal((await store.proof(id)).status, 'resolved');
   });
  });
 } finally {
  await client.close();
  await mongo.stop();
 }
});
