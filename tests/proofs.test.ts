import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { Store, oid, uploadPageUrl } from '../src/lib/server/store.js';
import { normalizeProofPage, proofPageMatches, proofPageVariants } from '../src/lib/app/proof-pages.js';
import { storageUsage } from '../src/lib/server/storage.js';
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

  // The public channel must ignore proof controls, even when sent a review token.
  const textOutcome: any = await store.submitVisitorFeedback(projectId, {
   page: 'https://trailhead.test/trails',
   email: 'guest@external.test',
   name: 'Alex',
   title: 'Love the new header',
   description: 'Reads super cleanly.',
   requireChanges: true, review: review2.token,
   environment: 'production'
  });
  assert.equal(textOutcome.proofId, null);
  assert.equal(await store.db.collection('proofComments').countDocuments({proofId:review2.proofId}), 0);
  assert.notEqual((await store.proof(review2.proofId)).status, 'changes_required');
  assert.equal(await store.findActiveProofForPage(projectId, review2.pages[0], 'x'.repeat(43)), null);
  const memberNote = await store.submitPageFeedback(admin, projectId, review2.pages[0], { title: 'Team note' });
  assert.equal(memberNote.kind, 'proof_comment');

  // Text-only review-guide feedback with requireChanges=true flags a requested change & blocks done.
  const changeOutcome: any = await store.submitReviewFeedback(projectId, {
   review: review2.token,
   page: 'https://trailhead.test/trails',
   email: 'guest@external.test',
   title: 'Update mileage',
   description: 'Ridge Loop is 4.2 miles, not 4.8. @' + reviewer.username,
   requireChanges: true
  });
  assert.equal(changeOutcome.kind, 'proof_comment');
  assert.equal(changeOutcome.comment.changeRequired, true);
  assert.deepEqual(changeOutcome.comment.mentions, []);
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
  const pinned: any = await store.submitPageFeedback(admin, projectId, review2.pages[0], {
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
   assert.equal(await store.invitation(review.token), null);
   await assert.rejects(store.reviewProject(projectId, page, review.token), { status: 410 });
   assert.equal(await store.findActiveProofForPage(projectId, page, review.token), null);
   assert.equal(String((await store.findActiveProofForPage(projectId, page))?._id), String(active._id));
  });

  await t.test('linked issues with changes_required status block proof resolution and reject comment-level change requests', async () => {
   const proof = await create();
   const proofId = String(proof._id);
   const linked = await store.createReport(admin, { ...issue, proofId });
   const reportId = String(linked._id);
   await assert.rejects(
    store.addComment(admin, reportId, 'Fix map legend', { action: 'require_changes' }),
    { status: 400 }
   );
   await store.updateReport(admin, reportId, { status: 'changes_required' });
   assert.equal((await store.report(reportId)).status, 'changes_required');
   await assert.rejects(
    store.updateProof(admin, proofId, { status: 'resolved' }),
    { status: 409, code: 'OPEN_ISSUES_REQUIRED' }
   );
   await store.updateReport(admin, reportId, { status: 'resolved' });
   await store.updateProof(admin, proofId, { status: 'resolved' });
   await assert.rejects(
    store.updateReport(admin, reportId, { status: 'changes_required' }),
    { status: 409, code: 'PROOF_RESOLVED' }
   );
  });

  await t.test('file revisions are scoped to the proof and only one concurrent replacement wins', async () => {
   const upload = async (name: string, project = projectId) => String((await store.db.collection('uploads').insertOne({
    ...store.scope, projectId: project, name, type: 'application/pdf', createdBy: String(admin._id), createdAt: new Date()
   })).insertedId);
   const original = await upload('draft.pdf');
   const next = await upload('revised.pdf');
   const alternate = await upload('alternate.pdf');
   const otherProject = await store.createProject(admin, { name: 'Separate project' });
   const foreign = await upload('foreign.pdf', String(otherProject._id));
   const pages = [page, uploadPageUrl(original)];
   const first = String((await store.createProof(admin, { projectId, pages }))._id);
   const second = String((await store.createProof(admin, { projectId, pages }))._id);
   await assert.rejects(store.createProof(reviewer, { projectId, pages }), { status: 403 });
   await assert.rejects(store.updateProof(reviewer, first, { pages: [...pages, uploadPageUrl(next)] }), { status: 403 });
   await store.updateProof(reviewer, first, { pages, notes: 'Retain existing upload' });
   const input = { currentFileId: original, fileId: next, source: 'upload' };
   const guest = { ...reviewer, guest: true };
   await assert.rejects(store.proofRevisionChoices(guest, first, ''), { status: 403 });
   await assert.rejects(store.addProofFileRevision(guest, first, input), { status: 403 });
   await assert.rejects(store.addProofFileRevision(reviewer, first, input), { status: 403 });
   await assert.rejects(store.addProofFileRevision(admin, first, { ...input, fileId: foreign }), { status: 404 });
   await assert.rejects(store.addProofFileRevision(admin, first, { ...input, currentFileId: alternate }), { status: 404 });
   assert.deepEqual(await store.proofRevisionChoices(admin, first, 'foreign'), []);
   const results = await Promise.allSettled([next, alternate].map(fileId =>
    store.addProofFileRevision(admin, first, { ...input, fileId })
   ));
   const won = results.find(result => result.status === 'fulfilled');
   assert.ok(won);
   assert.equal(results.find(result => result.status === 'rejected')?.reason.status, 409);
   const updated = await store.proof(first);
   assert.deepEqual(updated.pages, [page, uploadPageUrl(won.value.fileId)]);
   assert.equal(updated.fileRevisions.length, 2);
   const revisedComment = store.formatProofFeedbackComment('Much clearer', '', uploadPageUrl(won.value.fileId), updated);
   assert.ok(revisedComment.includes('Revision 2 · ' + won.value.name));
   assert.deepEqual((await store.proof(second)).pages, pages);
   const fileFeedback = { source: 'upload', fileId: original, pin: { x: 0.3, y: 0.7 } };
   const sharedFilePin = await store.createReport(admin, {
    projectId, proofId: second, title: 'For the other proof only', fileFeedback
   });
   await store.createReport(admin, { projectId, proofId: first, title: 'Original revision', fileFeedback });
   const single = await store.uploadDetail(original, { proofId: second });
   assert.deepEqual(single.reports.map(report => report.title), ['For the other proof only']);
   const detail = await store.uploadDetail(won.value.fileId, { proofId: first });
   assert.deepEqual(detail.reports.map(report => report.title), ['Original revision']);
   await store.updateReport(admin, String(sharedFilePin._id), { status: 'resolved' });
   await assert.rejects(store.updateProof(admin, first, { pages }), { status: 409 });
   await assert.rejects(store.updateProof(admin, first, { pages: [] }), { status: 400 });
   await store.updateProof(admin, second, { status: 'resolved' });
   await assert.rejects(store.addProofFileRevision(admin, second, input), { status: 409 });
  });

  await t.test('only admins can change published content while any review guide is active', async () => {
   const { proofId, token, id } = await store.createReviewRequest(admin, { projectId, pages: [page], recipients, hours: 'until-revoked' });
   assert.equal((await store.invitation(token))?.proofStateVersion, 1);
   const expired = await store.createReviewRequest(admin, { proofId, recipients });
   await store.db.collection('invitations').updateOne({ _id: oid(expired.id) }, { $set: { expiresAt: new Date(0) } });
   for (const edit of [{ pages: ['https://other.test/'] }, { notes: 'New note' }, { fileLabels: {} }]) {
    await assert.rejects(store.updateProof(reviewer, proofId, edit), { status: 403 });
   }
   assert.deepEqual((await store.invitation(token))?.reviewPages, [page]);
   await store.updateProof(reviewer, proofId, { status: 'in_progress' });
   await store.revokeInvitation(admin, id);
   await store.updateProof(reviewer, proofId, { notes: 'Internal note' });
  });

  await t.test('an older guide sync cannot restore a removed upload, even after a notes-only edit', async () => {
   const proofId = String((await create())._id);
   const guide = await store.createReviewRequest(admin, { proofId, recipients });
   assert.equal((await store.invitation(guide.token))?.proofStateVersion, 2);
   const upload = await store.db.collection('uploads').insertOne({ ...store.scope, projectId, name: 'old.pdf' });
   const filePage = uploadPageUrl(String(upload.insertedId));
   const delayed = new Store(store.db);
   const sync = delayed['syncProofInvitations'].bind(delayed);
   delayed['syncProofInvitations'] = async (...args) => {
    await store.updateProof(admin, proofId, { pages: [page], notes: 'Current' });
    await sync(...args);
   };
   await delayed.updateProof(admin, proofId, { pages: [filePage], notes: 'Old' });
   const invite = await store.invitation(guide.token);
   assert.deepEqual(invite?.reviewPages, [page]);
   assert.equal(invite?.reviewNotes, 'Current');
   assert.equal(invite?.proofStateVersion, 4);
   await store.updateProof(admin, proofId, { pages: [filePage] });
   delayed['syncProofInvitations'] = async (...args) => {
    await store.updateProof(admin, proofId, { notes: 'Removed' });
    await sync(...args);
   };
   await delayed.updateProof(admin, proofId, { pages: [page] });
   assert.deepEqual((await store.invitation(guide.token))?.reviewPages, [page]);
  });

  await t.test('a later page sync carries pending notes but preserves newer invitation-specific instructions', async () => {
   const proofId = String((await create())._id);
   const guide = await store.createReviewRequest(admin, { proofId, recipients });
   const delayed = new Store(store.db);
   const sync = delayed['syncProofInvitations'].bind(delayed);
   delayed['syncProofInvitations'] = async (...args) => {
    await store.updateProof(admin, proofId, { pages: ['https://guide.test/new'] });
    await sync(...args);
   };
   await delayed.updateProof(admin, proofId, { notes: '$updated' });
   assert.equal((await store.invitation(guide.token))?.reviewNotes, '$updated');
   const custom = await store.createReviewRequest(admin, { proofId, recipients, notes: 'Custom' });
   await store.updateProof(admin, proofId, { pages: [page] });
   assert.equal((await store.invitation(custom.token))?.reviewNotes, 'Custom');
   assert.equal((await store.invitation(guide.token))?.reviewNotes, '$updated');
  });

  await t.test('an edit during guide creation rejects the stale snapshot and cleans up the invitation', async () => {
   const proofId = String((await create())._id);
   const delayed = new Store(store.db);
   delayed.project = async id => {
    await store.updateProof(admin, proofId, { pages: ['https://guide.test/new'] });
    return store.project(id);
   };
   await assert.rejects(delayed.createReviewRequest(admin, { proofId, recipients }), { status: 409 });
   assert.equal(await store.db.collection('invitations').countDocuments({ proofId }), 0);
   assert.equal((await store.proof(proofId)).invitationId, null);
  });

  await t.test('failed guide insertion removes the newly created proof', async () => {
   const invitations = store.db.collection('invitations');
   const key = 'duplicate@outside.test';
   const index = await invitations.createIndex({ rules: 1 }, { unique: true, partialFilterExpression: { rules: key } });
   try {
    const request = { projectId, pages: [page], recipients: [key] };
    await store.createReviewRequest(admin, request);
    const before = await store.db.collection('proofs').countDocuments();
    await assert.rejects(store.createReviewRequest(admin, request), { code: 11000 });
    assert.equal(await store.db.collection('proofs').countDocuments(), before);
   } finally {
    await invitations.dropIndex(index);
   }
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

  await t.test('a resolution during comment creation retains approvals and removes the late request', async () => {
   const id = String((await create())._id);
   const actor = String(admin._id);
   await store.updateProof(admin, id, { assigneeIds: [actor], requiredApproverIds: [actor] });
   await store.setProofApproval(admin, id, true);
   await assert.rejects(store.addProofComment(async () => {
    await store.updateProof(admin, id, { status: 'resolved' });
    return admin;
   }, id, 'Too late', { action: 'require_changes' }), { status: 409, code: 'PROOF_RESOLVED' });
   const proof = await store.proof(id);
   assert.equal(proof.status, 'resolved');
   assert.equal(proof.approvals.length, 1);
   assert.equal(await store.openProofChangeRequestCount(id), 0);
  });

  await t.test('completing a change before its workflow update leaves the previous status intact', async () => {
   const id = String((await create())._id);
   await store.updateProof(admin, id, { status: 'in_progress' });
   const writer = new Store(store.db);
   const original = writer['applyWorkflowUpdate'].bind(writer);
   writer['applyWorkflowUpdate'] = async (...args) => {
    const [change] = await store.proofRequestedChanges(id);
    await store.setProofCommentChangeState(admin, id, String(change._id), true);
    return original(...args);
   };
   const change = await writer.addProofComment(admin, id, 'Done already', { action: 'require_changes' });
   await writer.setProofCommentChangeState(admin, id, String(change._id), false);
   assert.equal((await store.proof(id)).status, 'in_progress');
   assert.equal(await store.openProofChangeRequestCount(id), 0);
   assert.equal((await store.proofActivity(id)).activity.filter(e => e.to === 'changes_required').length, 0);
  });

  await t.test('restoration retries when a linked issue races the return to resolved', async () => {
   const proofId = String((await create())._id);
   const request = await store.addProofComment(admin, proofId, 'Check scale', { action: 'require_changes' });
   // Preserve the restoration target on requests created before the resolved-proof guard.
   await store.db.collection('proofs').updateOne({ _id: oid(proofId) }, { $set: { statusBeforeChangesRequired: 'resolved' } });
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
   const before = await storageUsage(store);
   const screenshot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=';
   await assert.rejects(store.createReport(async () => {
    await store.updateProof(admin, proofId, { status: 'resolved' });
    return admin;
   }, { ...issue, proofId, screenshot }), { code: 'PROOF_RESOLVED' });
   assert.deepEqual(await storageUsage(store), before);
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

  await t.test('related issues list unattached issues sharing proof URLs without blocking resolution and proof tokens respect boundaries', async () => {
   await store.setVisitorFeedback(admin, projectId, true);
   // Shared URL normalization handles trailing slashes both with and without query strings.
   assert.equal(normalizeProofPage('https://guide.test/product/?color=blue&size=m'), 'https://guide.test/product?color=blue&size=m');
   assert.equal(proofPageMatches('https://guide.test/product?color=blue', 'https://guide.test/product/?color=blue'), true);
   assert.equal(proofPageMatches('https://guide.test/product?color=blue', 'https://guide.test/product?color=red'), false);
   assert.equal(proofPageMatches('https://guide.test/product//', 'https://guide.test/product'), false);
   assert.deepEqual(
    proofPageVariants('https://guide.test/product?color=blue').sort(),
    ['https://guide.test/product/?color=blue', 'https://guide.test/product?color=blue']
   );
   assert.ok(!proofPageVariants('https://guide.test/product?').some(v => v.includes('?/')));

   const relatedPage = 'https://guide.test/related-trails?season=winter';
   const otherOriginPage = 'https://other.test/shared';
   const proofA = await store.createProof(admin, { projectId, pages: [relatedPage, otherOriginPage], title: 'Trail map A' });
   const proofAId = String(proofA._id);
   const proofB = await store.createProof(admin, { projectId, pages: [relatedPage], title: 'Second proof' });
   const proofBId = String(proofB._id);
   const otherProjectId = String((await store.createProject(admin, { name: 'Other project' }))._id);
   await store.setVisitorFeedback(admin, otherProjectId, true);

   // Standalone issues created outside the proof on exact URL and trailing-slash-with-query variant.
   const standaloneExact = await store.submitVisitorFeedback(projectId, { page: relatedPage, title: 'Standalone exact', environment: 'production' });
   const standaloneSlash = await store.submitVisitorFeedback(projectId, { page: 'https://guide.test/related-trails/?season=winter', title: 'Standalone slash', environment: 'production' });
   const standaloneDone = await store.submitVisitorFeedback(projectId, { page: relatedPage, title: 'Standalone resolved', environment: 'production' });
   await store.updateReport(admin, String((standaloneDone as any)._id), { status: 'resolved' });
   // Unrelated URL, other proof, and other project must NOT appear in relatedIssues.
   await store.submitVisitorFeedback(projectId, { page: 'https://guide.test/unrelated', title: 'Other URL', environment: 'production' });
   await store.createReport(admin, { projectId, page: relatedPage, proofId: proofBId, title: 'On proof B', environment: 'review' });
   await store.submitVisitorFeedback(otherProjectId, { page: relatedPage, title: 'Other project', environment: 'production' });

   // Authenticated trailing-slash-with-query match attaches to active proof automatically.
   const trailingMatch = await store.createReport(admin, { projectId, page: 'https://guide.test/related-trails/?season=winter', title: 'Trailing match', environment: 'production' });
   assert.equal(trailingMatch.proofId, proofBId);
   await store.updateReport(admin, String(trailingMatch._id), { status: 'resolved' });

   const detail = await store.proofDetail(admin, proofAId);
   assert.equal(detail.linkedIssues.length, 0);
   assert.deepEqual(detail.relatedIssues.map((r: any) => r.title).sort(), ['Standalone exact', 'Standalone resolved', 'Standalone slash']);
   // Open related issues are returned ahead of resolved ones with authoritative counts.
   assert.equal(detail.relatedIssues[2].title, 'Standalone resolved');
   assert.deepEqual(detail.relatedIssuesSummary, { total: 3, open: 2, truncated: false });
   const guideToken = detail.proofLinkTokens['https://guide.test'];
   const otherOriginToken = detail.proofLinkTokens['https://other.test'];
   assert.ok(guideToken && otherOriginToken && guideToken !== otherOriginToken);

   // Proof link token is origin-bound and validates only for matching org, project, active proof, and proof pages.
   assert.equal(String((await store.resolveWidgetProof(projectId, relatedPage, guideToken))?._id), proofAId);
   assert.equal(String((await store.resolveWidgetProof(projectId, 'https://guide.test/related-trails/?season=winter', guideToken))?._id), proofAId);
   assert.equal(await store.resolveWidgetProof(projectId, otherOriginPage, guideToken), null);
   assert.equal(String((await store.resolveWidgetProof(projectId, otherOriginPage, otherOriginToken))?._id), proofAId);
   assert.equal(await store.resolveWidgetProof(projectId, 'https://guide.test/unrelated', guideToken), null);
   assert.equal(await store.resolveWidgetProof(otherProjectId, relatedPage, guideToken), null);
   const expiredToken = store.signProofLinkToken(projectId, proofAId, 'https://guide.test', -10)!;
   assert.equal(await store.resolveWidgetProof(projectId, relatedPage, expiredToken), null);

   // Review widget tokens are origin-bound and reject revoked invitations or pages removed from the live proof.
   const guideReview = await store.createReviewRequest(admin, { proofId: proofAId, recipients });
   const reviewWidgetToken = store.signReviewWidgetToken(projectId, guideReview.id, proofAId, relatedPage)!;
   assert.equal(await store.resolveWidgetProof(projectId, relatedPage, guideReview.token), null);
   assert.equal(String((await store.resolveWidgetProof(projectId, relatedPage, reviewWidgetToken))?._id), proofAId);
   assert.equal(await store.resolveWidgetProof(projectId, otherOriginPage, reviewWidgetToken), null);
   // Even if the invitation snapshot lags behind a proof page removal, the live proof page check blocks it.
   await store.db.collection('proofs').updateOne({ _id: proofA._id }, { $set: { pages: [otherOriginPage] } });
   assert.equal(await store.resolveWidgetProof(projectId, relatedPage, reviewWidgetToken), null);
   await store.db.collection('proofs').updateOne({ _id: proofA._id }, { $set: { pages: [relatedPage, otherOriginPage] } });
   await store.revokeInvitation(admin, guideReview.id);
   assert.equal(await store.resolveWidgetProof(projectId, relatedPage, reviewWidgetToken), null);

   // Related issues do NOT block resolving proofA.
   await store.updateProof(admin, proofAId, { status: 'resolved' });
   const resolvedDetail = await store.proofDetail(admin, proofAId);
   assert.deepEqual(resolvedDetail.proofLinkTokens, {});
   assert.equal(await store.resolveWidgetProof(projectId, relatedPage, guideToken), null);
   await assert.rejects(
    store.submitWidgetProofFeedback(projectId, { page: relatedPage, title: 'Late feedback', proofToken: guideToken }),
    { status: 410 }
   );

   // Reopen proofA and test atomic attach-if-unlinked (`onlyIfUnlinked: true`).
   await store.updateProof(admin, proofAId, { status: 'open' });
   await store.updateReport(admin, String((standaloneExact as any)._id), { proofId: proofAId, onlyIfUnlinked: true });
   // Stale second link attempt for another proof fails with 409 ISSUE_ALREADY_LINKED instead of overwriting.
   await assert.rejects(
    store.updateReport(admin, String((standaloneExact as any)._id), { proofId: proofBId, onlyIfUnlinked: true }),
    { status: 409, code: 'ISSUE_ALREADY_LINKED' }
   );
   const afterLink = await store.proofDetail(admin, proofAId);
   assert.deepEqual(afterLink.linkedIssues.map((r: any) => r.title), ['Standalone exact']);
   assert.deepEqual(afterLink.relatedIssues.map((r: any) => r.title).sort(), ['Standalone resolved', 'Standalone slash']);
   assert.equal((standaloneSlash as any).proofId, null);

   // Removed file revision groups are excluded from relatedIssues.
   const uploadFile = async (name: string) => String((await store.db.collection('uploads').insertOne({
    ...store.scope, projectId, name, type: 'application/pdf', createdBy: String(admin._id), createdAt: new Date()
   })).insertedId);
   const rev1 = await uploadFile('rev1.pdf');
   const rev2 = await uploadFile('rev2.pdf');
   const fileProof = await store.createProof(admin, { projectId, pages: [relatedPage, uploadPageUrl(rev1)], title: 'File revisions proof' });
   const fileProofId = String(fileProof._id);
   await store.addProofFileRevision(admin, fileProofId, { currentFileId: rev1, fileId: rev2, source: 'upload' });
   await store.createReport(admin, { projectId, page: uploadPageUrl(rev1), proofId: null, title: 'Standalone on rev1', environment: 'files' });
   assert.ok((await store.proofDetail(admin, fileProofId)).relatedIssues.some((r: any) => r.title === 'Standalone on rev1'));
   // Removing rev2 from the proof's pages excludes rev1/rev2 from relatedIssues.
   await store.updateProof(admin, fileProofId, { pages: [relatedPage] });
   assert.ok(!(await store.proofDetail(admin, fileProofId)).relatedIssues.some((r: any) => r.title === 'Standalone on rev1'));
  });

  await t.test('concurrent proof resolution or page removal rolls back plain widget comments and widget linked issues', async () => {
   await store.setVisitorFeedback(admin, projectId, true);
   const racePage = 'https://guide.test/race-page';
   const proof1 = await store.createProof(admin, { projectId, pages: [racePage], title: 'Race comment proof' });
   const proof1Id = String(proof1._id);
   await assert.rejects(
    store.addProofComment(async () => {
     await store.updateProof(admin, proof1Id, { status: 'resolved' });
     return admin;
    }, proof1Id, 'Plain late widget comment', { requireActiveProof: true, requirePage: racePage }),
    { status: 410, code: 'PROOF_RESOLVED' }
   );
   assert.equal(await store.db.collection('proofComments').countDocuments({ proofId: proof1Id }), 0);

   const proof2 = await store.createProof(admin, { projectId, pages: [racePage, 'https://guide.test/keep'], title: 'Race page removal proof' });
   const proof2Id = String(proof2._id);
   await assert.rejects(
    store.createReport(async () => {
     await store.updateProof(admin, proof2Id, { pages: ['https://guide.test/keep'] });
     return admin;
    }, {
     projectId, page: racePage, proofId: proof2Id, title: 'Late pinned widget issue',
     environment: 'production'
    }, { privateReview: true, requireProofPage: racePage }),
    { status: 410, code: 'PROOF_RESOLVED' }
   );
   assert.equal(await store.db.collection('reports').countDocuments({ proofId: proof2Id }), 0);

   // Concurrent invitation revocation + attempted edit/comment/screenshot on provisional report must reject mutations and roll back.
   const proof3 = await store.createProof(admin, { projectId, pages: [racePage], title: 'Race revocation proof' });
   const proof3Id = String(proof3._id);
   const guide3 = await store.createReviewRequest(admin, { proofId: proof3Id, recipients });
   const beforeStorage = await storageUsage(store);
   const racing = new Store(store.db);
   const origCheck = racing['isProofTargetActive'].bind(racing);
   let concurrentEditStatus = 0;
   let concurrentCommentStatus = 0;
   let concurrentShotStatus = 0;
   const screenshot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=';
   racing['isProofTargetActive'] = async (...args) => {
    const provisional = await store.db.collection('reports').findOne({ proofId: proof3Id, pendingValidation: true });
    assert.ok(provisional);
    await store.revokeInvitation(admin, guide3.id);
    for (const [fn, setter] of [
     [() => store.updateReport(admin, String(provisional._id), { status: 'resolved' }), (s: number) => { concurrentEditStatus = s; }],
     [() => store.addComment(admin, String(provisional._id), 'Concurrent comment'), (s: number) => { concurrentCommentStatus = s; }],
     [() => store.updateScreenshot(admin, String(provisional._id), { screenshot, viewport: { width: 100, height: 100 } }, 'extension'), (s: number) => { concurrentShotStatus = s; }]
    ] as const) {
     try { await fn(); } catch (err: any) { setter(err?.status ?? 0); }
    }
    return origCheck(...args);
   };
   await assert.rejects(
    racing.createReport(admin, {
     projectId, page: racePage, proofId: proof3Id, title: 'Revoked while provisional',
     environment: 'production', screenshot
    }, { privateReview: true, requireProofPage: racePage, requireInvitationId: guide3.id }),
    { status: 410, code: 'PROOF_RESOLVED' }
   );
   assert.equal(concurrentEditStatus, 409);
   assert.equal(concurrentCommentStatus, 409);
   assert.equal(concurrentShotStatus, 409);
   assert.equal(await store.db.collection('reports').countDocuments({ proofId: proof3Id }), 0);
   assert.equal(await store.db.collection('comments').countDocuments({ body: 'Concurrent comment' }), 0);
   assert.deepEqual(await storageUsage(store), beforeStorage);

   // Exceptions thrown during post-insert validation still clean up provisional reports and proof comments, and external input fields are ignored.
   const throwing = new Store(store.db);
   throwing['isProofTargetActive'] = async () => { throw new Error('Simulated DB error'); };
   await assert.rejects(
    throwing.createReport(admin, {
     projectId, page: racePage, proofId: proof3Id, title: 'Validation threw', environment: 'production'
    }, { privateReview: true, requireProofPage: racePage }),
    /Simulated DB error/
   );
   assert.equal(await store.db.collection('reports').countDocuments({ proofId: proof3Id }), 0);
   await assert.rejects(
    throwing.addProofComment(admin, proof3Id, 'Comment validation threw', {
     action: 'require_changes', requireActiveProof: true, requirePage: racePage
    }),
    /Simulated DB error/
   );
   assert.equal(await store.db.collection('proofComments').countDocuments({ proofId: proof3Id }), 0);
   assert.equal(await store.openProofChangeRequestCount(proof3Id), 0);
   const untrusted = await store.createReport(admin, {
    projectId, page: racePage, proofId: proof3Id, title: 'Untrusted fields ignored', environment: 'production',
    requireProofPage: racePage, requireInvitationId: 'not-an-object-id', privateReview: true
   });
   assert.equal((untrusted as any).privateReview, undefined);
   await store.updateReport(admin, String(untrusted._id), { status: 'resolved' });
   assert.equal((await store.updateProof(admin, proof3Id, { status: 'resolved' })).status, 'resolved');
  });
 } finally {
  await client.close();
  await mongo.stop();
 }
});
