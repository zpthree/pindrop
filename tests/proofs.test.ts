import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { Store, oid } from '../src/lib/server/store.js';
import { addTeammate } from './team-fixture.js';

test('proofs lifecycle: review creation, 0-issue sign-off, URL feedback routing, and completion gates', async () => {
 process.env.AUTH_CODE_SECRET = 'synthetic-proof-test-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('proofs_test'));
 await store.init();

 try {
  const admin = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!.user;
  await addTeammate(store, 'reviewer@example.test', admin.email);
  const reviewer = (await store.consumeLogin(await store.issueLogin('reviewer@example.test'), ''))!.user;
  const project = await store.createProject(admin, { name: 'Trailhead' });
  const projectId = String(project._id);
  await store.setVisitorFeedback(admin, projectId, true);

  // 1. Create a proof first (without requesting a review yet).
  const createdProof = await store.createProof(admin, {
   projectId,
   title: 'Winter trail guide',
   pages: ['https://trailhead.test/trails', 'https://trailhead.test/conditions'],
   notes: 'Check trail distances and winter closures.'
  });
  const proofId = String(createdProof._id);
  assert.equal(createdProof.proofNumber, 1);
  assert.equal(createdProof.title, 'Winter trail guide');
  assert.equal(createdProof.invitationId, null);
  assert.equal(createdProof.totalIssueCount, 0);

  // Request a review on that existing proof (attaches review guide without creating a duplicate proof).
  const review = await store.createReviewRequest(admin, {
   proofId,
   recipients: ['guest@external.test']
  });
  assert.equal(review.proofId, proofId);
  assert.equal(review.proofNumber, 1);
  assert.equal((await store.proofs()).length, 1);

  const initialDetail = await store.proofDetail(admin, review.proofId);
  assert.equal(initialDetail.proof.totalIssueCount, 0);
  assert.equal(initialDetail.proof.openIssueCount, 0);
  assert.equal(initialDetail.linkedIssues.length, 0);
  assert.ok(initialDetail.invitation?.active);

  // Update description and add another page after creation; linked review guide stays in sync.
  const updatedProof = await store.updateProof(admin, proofId, {
   notes: 'Updated description: also verify parking info.',
   pages: [...createdProof.pages, 'https://trailhead.test/parking']
  });
  assert.equal(updatedProof.notes, 'Updated description: also verify parking info.');
  assert.equal(updatedProof.pages.length, 3);
  const syncedInvite = await store.invitation(review.token);
  assert.equal(syncedInvite?.reviewNotes, 'Updated description: also verify parking info.');
  assert.ok(syncedInvite?.reviewPages?.includes('https://trailhead.test/parking'));

  // 2. Assign a required approver and verify 0-issue proof still waits for approval, then can be marked done.
  await store.updateProof(admin, review.proofId, {
   assigneeIds: [String(reviewer._id)],
   requiredApproverIds: [String(reviewer._id)]
  });
  await assert.rejects(
   store.updateProof(admin, review.proofId, { status: 'resolved' }),
   (err: any) => err?.status === 409 && err?.code === 'APPROVAL_REQUIRED'
  );

  // Reviewer approves via comment without creating any issue.
  await store.addProofComment(reviewer, review.proofId, 'Looks great — green light!', { action: 'approve' });
  const resolvedZeroIssue = await store.updateProof(admin, review.proofId, { status: 'resolved' });
  assert.equal(resolvedZeroIssue.status, 'resolved');

  // Once resolved, feedback on the URL does NOT attach to the closed proof.
  const afterClosed: any = await store.submitVisitorFeedback(projectId, {
   page: 'https://trailhead.test/trails',
   email: 'guest@external.test',
   title: 'New standalone note after proof closed',
   description: 'Should be a regular issue',
   environment: 'production'
  });
  assert.notEqual(afterClosed.kind, 'proof_comment');
  assert.equal(afterClosed.proofId, null);

  // 3. Create a second active proof to test URL routing + blocking gates.
  const review2 = await store.createReviewRequest(admin, {
   projectId,
   title: 'Spring trail refresh',
   pages: ['https://trailhead.test/trails'],
   recipients: ['guest@external.test'],
   notes: 'Verify spring copy'
  });
  assert.equal(review2.proofNumber, 2);

  // Text-only widget feedback (no pin/screenshot) becomes a normal comment on the proof.
  const textOutcome: any = await store.submitVisitorFeedback(projectId, {
   page: 'https://trailhead.test/trails',
   email: 'guest@external.test',
   name: 'Alex',
   title: 'Love the new header',
   description: 'Reads super cleanly.',
   environment: 'production'
  });
  assert.equal(textOutcome.kind, 'proof_comment');
  assert.equal(textOutcome.proofId, review2.proofId);
  assert.equal(textOutcome.comment.changeRequired, undefined);

  // Text-only review-guide feedback with requireChanges=true flags a requested change & blocks done.
  const changeOutcome: any = await store.submitReviewFeedback(projectId, {
   review: review2.token,
   page: 'https://trailhead.test/trails',
   email: 'guest@external.test',
   title: 'Update mileage',
   description: 'Ridge Loop is 4.2 miles, not 4.8.',
   requireChanges: true
  });
  assert.equal(changeOutcome.kind, 'proof_comment');
  assert.equal(changeOutcome.comment.changeRequired, true);
  assert.equal((await store.proof(review2.proofId)).status, 'changes_required');

  await assert.rejects(
   store.updateProof(admin, review2.proofId, { status: 'resolved' }),
   (err: any) => err?.status === 409 && err?.code === 'CHANGES_REQUIRED'
  );

  // Text-only feedback with separateIssue=true creates a standalone issue outside the proof.
  const separate: any = await store.submitVisitorFeedback(projectId, {
   page: 'https://trailhead.test/trails',
   email: 'guest@external.test',
   title: 'Unrelated footer typo',
   description: 'Separate from this proof',
   environment: 'production',
   separateIssue: true
  });
  assert.notEqual(separate.kind, 'proof_comment');
  assert.equal(separate.proofId, null);

  // Pinned feedback on a proof URL creates a linked issue inside the proof.
  const pinned: any = await store.submitVisitorFeedback(projectId, {
   page: 'https://trailhead.test/trails',
   email: 'guest@external.test',
   title: 'Button overlaps trail map',
   description: 'Overlaps on mobile',
   environment: 'production',
   pin: { selector: 'main > button', x: 0.5, y: 0.4 }
  });
  assert.equal(pinned.proofId, review2.proofId);

  // Resolve the requested change; proof is STILL blocked by the open linked issue.
  await store.setProofCommentChangeState(admin, review2.proofId, String(changeOutcome.comment._id), true);
  await assert.rejects(
   store.updateProof(admin, review2.proofId, { status: 'resolved' }),
   (err: any) => err?.status === 409 && err?.code === 'OPEN_ISSUES_REQUIRED'
  );

  // Resolve the linked issue; now the proof can be marked done!
  await store.updateReport(admin, String(pinned._id), { status: 'resolved' });
  const finished = await store.updateProof(admin, review2.proofId, { status: 'resolved' });
  assert.equal(finished.status, 'resolved');
 } finally {
  await client.close();
  await mongo.stop();
 }
});

test('proof comments, review guides and workflow invariants', async t => {
 process.env.AUTH_CODE_SECRET = 'synthetic-proof-test-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const store = new Store(client.db('proof_workflows'));
  await store.init();
  const login = async (email: string) => (await store.consumeLogin(await store.issueLogin(email), 'admin@example.test'))!.user;
  const admin = await login('admin@example.test');
  await addTeammate(store, 'reviewer@example.test');
  const reviewer = await login('reviewer@example.test');
  const reviewerId = String(reviewer._id);
  const projectId = String((await store.createProject(admin, { name: 'Guidebook' }))._id);
  const page = 'https://guide.test/trails';
  const create = () => store.createProof(admin, { projectId, pages: [page], title: 'Trail map' });
  const recipients = ['guest@outside.test'];
  const issue = { projectId, page, environment: 'review', title: 'Wrong elevation' };

  await t.test('preview validates text and ownership and includes guests who commented only on the proof', async () => {
   const { proofId, token } = await store.createReviewRequest(admin, { projectId, pages: [page], recipients });
   const description = 'x'.repeat(4500);
   const input = { review: token, page, email: recipients[0], title: 'A\r\nnew\ntrail', description, screenshot: 'ignored' };
   const result = await store.submitReviewFeedback(projectId, input);
   assert.equal(result.kind, 'proof_comment');
   assert.equal(result.comment.body, '**A new trail**\n\n' + description);
   await assert.rejects(store.submitReviewFeedback(projectId, { ...input, description: description + 'x' }), /Invalid details/);
   const longPage = page + '?trail=' + 'a'.repeat(1800);
   const multiPage = store.formatProofFeedbackComment(input.title, description, longPage, { pages: [longPage, page] });
   assert.equal(multiPage.length, 5000);
   assert.ok(multiPage.endsWith(result.comment.body));
   assert.equal(await store.openProofIssueCount(proofId), 0);
   const { guests } = await store.mentionGuestPage(projectId, 'guest', '');
   assert.deepEqual(guests.map(person => person.email), recipients);
   const text = 'Thanks @guest@outside.test';
   const comment = await store.addProofComment(admin, proofId, text);
   const commentId = String(comment._id);
   const preview = await store.previewProofMentions(admin, proofId, text, commentId);
   assert.ok(Array.isArray(preview));
   assert.deepEqual(preview, comment.mentions);
   assert.equal(preview[0]._id, result.comment.authorId);
   assert.equal(preview[0].guest, true);
   await assert.rejects(store.previewProofMentions(reviewer, proofId, text, commentId), { status: 404 });
   for (const body of [null, {}, '  ', 'a'.repeat(5001)]) {
    await assert.rejects(store.previewProofMentions(admin, proofId, body), { status: 400 });
   }
   await store.deleteProofComment(admin, proofId, commentId);
   await assert.rejects(store.previewProofMentions(admin, proofId, text, commentId), { status: 404 });
   await assert.rejects(store.updateProof({ ...admin, guest: true }, proofId, { status: 'changes_required' }), { status: 403 });
  });

  await t.test('change toggles preserve the original actor, populate mentions and update timestamps only on transitions', async () => {
   const proof = await create();
   const id = String(proof._id);
   const request = await store.addProofComment(admin, id, 'Check @' + reviewer.username, { action: 'require_changes' });
   await store.addProofComment(admin, id, 'Pending', { action: 'require_changes' });
   await store.db.collection('proofComments').updateOne({ _id: request._id }, { $unset: { 'mentions.0.username': '' } });
   const resetTime = () => store.db.collection('proofs').updateOne({ _id: proof._id }, { $set: { updatedAt: new Date(0) } });
   await resetTime();
   const toggle = (done: boolean) => store.setProofCommentChangeState(admin, id, String(request._id), done);
   const done = await toggle(true);
   assert.equal(done.mentions[0].username, reviewer.username);
   assert.deepEqual((await store.proof(id)).updatedAt, done.changeResolvedAt);
   const repeated = await store.setProofCommentChangeState(reviewer, id, String(request._id), true);
   assert.deepEqual(repeated, done);
   assert.equal(repeated.changeResolvedBy, String(admin._id));
   assert.deepEqual((await store.proof(id)).updatedAt, done.changeResolvedAt);
   await toggle(false);
   await store.updateProof(admin, id, { status: 'in_progress' });
   await toggle(false);
   assert.equal((await store.proof(id)).status, 'in_progress');
   const reply = await store.addProofComment(admin, id, 'Reply', { replyToId: String(request._id) });
   await resetTime();
   await store.deleteProofComment(admin, id, String(reply._id));
   assert.equal(await store.db.collection('proofComments').findOne({ _id: reply._id }), null);
   assert.ok((await store.proof(id)).updatedAt > new Date(0));
  });

  await t.test('resolved proofs reject new reviews and open links, including reopening a linked issue', async () => {
   const proofId = String((await create())._id);
   const count = await store.activeProofCount();
   await store.updateProof(admin, proofId, { status: 'resolved' });
   assert.equal(await store.activeProofCount(), count - 1);
   const conflict = { status: 409, code: 'PROOF_RESOLVED' };
   await assert.rejects(store.createReviewRequest(admin, { proofId, recipients }), conflict);
   await assert.rejects(store.createReport(admin, { ...issue, proofId }), conflict);
   await assert.rejects(store.createReport(admin, { ...issue, proofId: 123 }), { status: 400 });
   const id = String((await store.createReport(admin, { ...issue, separateIssue: true }))._id);
   await assert.rejects(store.updateReport(admin, id, { proofId }), conflict);
   await store.updateReport(admin, id, { status: 'resolved', proofId });
   await assert.rejects(store.updateReport(admin, id, { status: 'open' }), conflict);
   await store.updateReport(admin, id, { status: 'open', proofId: null });
   assert.equal(await store.openProofIssueCount(proofId), 0);
  });

  await t.test('resolved proof review links do not fall through to unrelated active proofs and existing proofs reject page overrides', async () => {
   const active = await create();
   const closing = await create();
   const closingId = String(closing._id);
   const review = await store.createReviewRequest(admin, { proofId: closingId, recipients });
   await assert.rejects(store.createReviewRequest(admin, { proofId: closingId, pages: ['https://guide.test/other'], recipients }), { status: 400 });
   await assert.rejects(store.createReviewRequest(admin, { proofId: closingId, fileLabels: {}, recipients }), { status: 400 });
   await store.updateProof(admin, closingId, { status: 'resolved' });
   assert.equal(await store.findActiveProofForPage(projectId, page, review.token), null);
   assert.equal(String((await store.findActiveProofForPage(projectId, page))?._id), String(active._id));
  });

  await t.test('concurrent parent proof resolution rolls back reopened report change requests', async () => {
   const proof = await create();
   const proofId = String(proof._id);
   const linked = await store.createReport(admin, { ...issue, proofId });
   const reportId = String(linked._id);
   const change = await store.addComment(admin, reportId, 'Fix map legend', { action: 'require_changes' });
   const done = await store.setCommentChangeState(admin, reportId, String(change._id), true);
   await store.updateReport(admin, reportId, { status: 'resolved' });
   const racer = new Store(store.db);
   let checks = 0;
   const isResolved = store['isProofResolved'].bind(store);
   racer['isProofResolved'] = async (target: string) => {
    if (++checks === 1) {
     await store.updateProof(admin, proofId, { status: 'resolved' });
     return false;
    }
    return isResolved(target);
   };
   await assert.rejects(racer.setCommentChangeState(admin, reportId, String(change._id), false), { status: 409, code: 'PROOF_RESOLVED' });
   const persisted = await store.db.collection('comments').findOne({ _id: change._id });
   assert.deepEqual(persisted?.changeResolvedAt, done.comment.changeResolvedAt);
   assert.equal(persisted?.changeResolvedBy, done.comment.changeResolvedBy);
  });

  await t.test('all live guides inherit edits and only stored labels for removed files are pruned', async () => {
   const proofId = String((await create())._id);
   const invite = () => store.createReviewRequest(admin, { proofId, recipients });
   const revoked = await invite();
   await store.revokeInvitation(admin, revoked.id);
   const guides = [await invite(), await invite()];
   const file = await store.db.collection('uploads').insertOne({ ...store.scope, projectId, name: 'map.pdf' });
   const fileId = String(file.insertedId);
   const filePage = new URL('/files/' + fileId, process.env.APP_ORIGIN || 'http://localhost:5173').href;
   const fileLabels = { [fileId]: 'North trail' };
   const notes = 'Check the new map.';
   await store.updateProof(admin, proofId, { pages: [filePage + '/'], notes, fileLabels });
   for (const guide of guides) {
    const record = await store.invitation(guide.token);
    assert.deepEqual(record?.reviewPages, [filePage]);
    assert.equal(record?.reviewNotes, notes);
    assert.equal(record?.reviewMode, 'files');
    assert.deepEqual(record?.fileLabels, fileLabels);
   }
   assert.deepEqual((await store.db.collection('invitations').findOne({ proofId, revokedAt: { $exists: true } }))?.reviewPages, [page]);
   for (const bad of [null, 'label', 42, [], { unknown: 'file' }, { [fileId]: 42 }]) {
    await assert.rejects(store.updateProof(admin, proofId, { fileLabels: bad }), { status: 400 });
   }
   await assert.rejects(store.updateProof(admin, proofId, { pages: [page], fileLabels }), { status: 400 });
   assert.deepEqual((await store.updateProof(admin, proofId, { pages: [filePage, page] })).fileLabels, fileLabels);
   assert.deepEqual((await store.updateProof(admin, proofId, { pages: [page] })).fileLabels, {});
  });

  for (const race of ['change', 'issue'] as const) {
   await t.test('a concurrent ' + race + ' rolls back the entire resolution before activity or guide updates', async () => {
    const proof = await create();
    const proofId = String(proof._id);
    const review = await store.createReviewRequest(admin, { proofId, recipients });
    const raw = () => store.db.collection('proofs').findOne({ _id: proof._id });
    const before = (await raw())!;
    const resolver = new Store(store.db);
    // Insert between the precondition read and the versioned write.
    const method = race === 'change' ? 'openProofChangeRequestCount' : 'openProofIssueCount';
    const count = store[method].bind(store);
    resolver[method] = async id => {
     const current = await count(id);
     resolver[method] = count;
     if (race === 'change') {
      await store.db.collection('proofComments').insertOne({
       ...store.scope, projectId, proofId, authorId: reviewerId, body: 'Fix distance', createdAt: new Date(),
       changeRequired: true, changeResolvedAt: null
      });
     } else {
      await store.createReport(admin, { ...issue, proofId });
     }
     return current;
    };
    await assert.rejects(resolver.updateProof(admin, proofId, {
     status: 'resolved', title: 'Final', notes: 'Done', pages: ['https://guide.test/final'], assigneeIds: [reviewerId]
    }), { status: 409, code: race === 'change' ? 'CHANGES_REQUIRED' : 'OPEN_ISSUES_REQUIRED' });
    assert.deepEqual(await raw(), { ...before, stateVersion: before.stateVersion + 2 });
    assert.equal(await store.db.collection('proofActivity').countDocuments({ proofId }), 0);
    assert.deepEqual((await store.invitation(review.token))?.reviewPages, [page]);
    assert.equal((await store.invitation(review.token))?.reviewNotes, '');
   });
  }

  await t.test('restoration retries when a linked issue races the return to resolved', async () => {
   const proofId = String((await create())._id);
   await store.updateProof(admin, proofId, { status: 'resolved' });
   const request = await store.addProofComment(admin, proofId, 'Check scale', { action: 'require_changes' });
   const resolver = new Store(store.db);
   resolver.openProofIssueCount = async id => {
    const count = await store.openProofIssueCount(id);
    resolver.openProofIssueCount = store.openProofIssueCount.bind(store);
    await store.createReport(admin, { ...issue, proofId });
    return count;
   };
   await resolver.setProofCommentChangeState(admin, proofId, String(request._id), true);
   assert.equal((await store.proof(proofId)).status, 'in_progress');
   assert.equal(await store.openProofIssueCount(proofId), 1);
  });

  await t.test('reconciliation preserves a later writer even if it returns to the same status', async () => {
   const proofId = String((await create())._id);
   await store.updateProof(admin, proofId, { status: 'in_progress' });
   const first = await store.addProofComment(admin, proofId, 'Update scale', { action: 'require_changes' });
   const resolver = new Store(store.db);
   let reads = 0;
   resolver.openProofChangeRequestCount = async id => {
    if (++reads === 2) {
     assert.equal((await store.proof(id)).status, 'in_progress');
     await store.addProofComment(reviewer, id, 'Show landmarks', { action: 'require_changes' });
     await store.updateProof(admin, id, { status: 'in_progress', title: 'New title' });
    }
    return store.openProofChangeRequestCount(id);
   };
   await resolver.setProofCommentChangeState(admin, proofId, String(first._id), true);
   const latest = await store.proof(proofId);
   assert.equal(latest.status, 'in_progress');
   assert.equal(latest.title, 'New title');
   assert.equal(await store.openProofChangeRequestCount(proofId), 1);
  });

  await t.test('a proof closed during issue creation does not retain an open issue', async () => {
   const proofId = String((await create())._id);
   await assert.rejects(store.createReport(async () => {
    await store.updateProof(admin, proofId, { status: 'resolved' });
    return admin;
   }, { ...issue, proofId }), { code: 'PROOF_RESOLVED' });
   assert.equal(await store.openProofIssueCount(proofId), 0);
  });

  await t.test('member removal clears open proof requirements and approvals while retaining resolved history', async () => {
   const pending = String((await create())._id);
   const approved = String((await create())._id);
   const resolved = String((await create())._id);
   for (const id of [pending, approved, resolved]) {
    await store.updateProof(admin, id, { assigneeIds: [reviewerId], requiredApproverIds: [reviewerId] });
    if (id !== pending) await store.setProofApproval(reviewer, id, true);
   }
   await assert.rejects(store.updateProof(admin, pending, { status: 'resolved' }), { code: 'APPROVAL_REQUIRED' });
   await store.updateProof(admin, resolved, { status: 'resolved' });
   const history = await store.proof(resolved);
   await store.organizations.change(store.organizationId, admin.email, reviewer.email, null);
   for (const id of [pending, approved]) {
    const raw = await store.db.collection('proofs').findOne({ ...store.scope, _id: oid(id) });
    assert.deepEqual(raw?.requiredApproverIds, []);
    assert.deepEqual(raw?.approvals, []);
    assert.equal((await store.updateProof(admin, id, { status: 'resolved' })).status, 'resolved');
   }
   assert.deepEqual(await store.proof(resolved), history);
  });
 } finally {
  await client.close();
  await mongo.stop();
 }
});
