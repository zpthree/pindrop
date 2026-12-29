import { addTeammate } from './team-fixture.js';
Object.assign(process.env, {
 APP_ENV: 'development',
 NODE_ENV: 'development',
 MAILPIT_API_URL: '',
 DEV_FILE_MAIL: 'true',
 PRIVATE_DEV_SETUP: 'true',
 AUTH_CODE_SECRET: 'synthetic-reactions-test-secret-32-bytes'
});
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient, ObjectId } from 'mongodb';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { Store } from '../src/lib/server/store.js';
import { allowDeviceRoute, issueDevice } from '../src/lib/server/extension-api.js';

const testExtensionId = 'b'.repeat(32);
const testExtensionOrigin = 'chrome-extension://' + testExtensionId;
import { openApiSpec, serializeComment } from '../src/lib/server/public-api.js';
import {
 allReactionUserIds,
 formatReactionTooltip,
 hasUserReacted,
 isCommentReaction,
 normalizeCommentReactions,
 reactionUserIds,
 toggleReactionLocally
} from '../src/lib/reactions.js';

test('reaction helpers validate, normalize, toggle locally, and format tooltips', () => {
 assert.equal(isCommentReaction('thumbs_up'), true);
 assert.equal(isCommentReaction('heart'), false);
 assert.equal(isCommentReaction(''), false);
 assert.equal(isCommentReaction(null), false);

 assert.deepEqual(
  normalizeCommentReactions({
   thumbs_up: ['u1', 'u2', 'u1', '', 42],
   unknown: ['u3']
  }),
  { thumbs_up: ['u1', 'u2'] }
 );
 assert.deepEqual(normalizeCommentReactions({ thumbs_up: [] }), {});
 assert.deepEqual(normalizeCommentReactions(null), {});

 const added = toggleReactionLocally(undefined, 'thumbs_up', 'u1', true);
 assert.deepEqual(added, { thumbs_up: ['u1'] });
 assert.equal(hasUserReacted(added, 'thumbs_up', 'u1'), true);
 assert.equal(hasUserReacted(added, 'thumbs_up', 'u2'), false);
 assert.deepEqual(reactionUserIds(added, 'thumbs_up'), ['u1']);

 const second = toggleReactionLocally(added, 'thumbs_up', 'u2', true);
 assert.deepEqual(second, { thumbs_up: ['u1', 'u2'] });
 assert.deepEqual(allReactionUserIds(second), ['u1', 'u2']);

 const removedFirst = toggleReactionLocally(second, 'thumbs_up', 'u1', false);
 assert.deepEqual(removedFirst, { thumbs_up: ['u2'] });

 const removedAll = toggleReactionLocally(removedFirst, 'thumbs_up', 'u2', false);
 assert.deepEqual(removedAll, {});

 const names: Record<string, string> = { u1: 'Alice', u2: 'Bob', u3: 'Carol', u4: 'Dave', u5: 'Eve' };
 const nameOf = (id: string) => names[id] ?? 'Unknown';
 assert.equal(formatReactionTooltip('thumbs_up', [], 'u1', nameOf), 'Thumbs up');
 assert.equal(formatReactionTooltip('thumbs_up', ['u1'], 'u1', nameOf), 'You');
 assert.equal(formatReactionTooltip('thumbs_up', ['u2'], 'u1', nameOf), 'Bob');
 assert.equal(formatReactionTooltip('thumbs_up', ['u2', 'u1'], 'u1', nameOf), 'You and Bob');
 assert.equal(formatReactionTooltip('thumbs_up', ['u2', 'u3', 'u1'], 'u1', nameOf), 'You, Bob, and Carol');
 assert.equal(formatReactionTooltip('thumbs_up', ['u2', 'u3', 'u4', 'u1'], 'u1', nameOf), 'You, Bob, Carol, and 1 other');
 assert.equal(formatReactionTooltip('thumbs_up', ['u2', 'u3', 'u4', 'u5', 'u1'], 'u1', nameOf), 'You, Bob, Carol, and 2 others');
});

test('allowDeviceRoute and public API comment serialization support reactions', () => {
 const id = 'a'.repeat(24);
 const path = `reports/${id}/comments/${id}/reactions`;
 allowDeviceRoute('POST', path);
 for (const method of ['GET', 'PATCH', 'DELETE']) {
  assert.throws(() => allowDeviceRoute(method, path), { status: 403 });
 }

 const plain = serializeComment({
  _id: id,
  reportId: id,
  authorId: id,
  body: 'Hello',
  mentions: [],
  createdAt: new Date(0)
 });
 assert.equal('reactions' in plain, false);

 const reacted = serializeComment({
  _id: id,
  reportId: id,
  authorId: id,
  body: 'Hello',
  mentions: [],
  reactions: { thumbs_up: [id, id] },
  createdAt: new Date(0)
 });
 assert.deepEqual(reacted.reactions, { thumbs_up: [id] });

 const spec = openApiSpec('https://example.test');
 assert.equal(spec.components.schemas.Comment.properties.reactions.type, 'object');
});

test('real Mongo: thumbs-up reactions on report and proof comments (roots, replies, edit, delete, isolation)', async () => {
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 let client = await new MongoClient(mongo.getUri()).connect();
 try {
  let store = new Store(client.db('reactions_test'));
  await store.init();
  const login = async (email: string) =>
   (await store.consumeLogin(await store.issueLogin(email), 'admin@example.test'))!.user;

  const admin = await login('admin@example.test');
  await addTeammate(store, 'alice@example.test');
  await addTeammate(store, 'bob@example.test');
  const alice = await login('alice@example.test');
  const bob = await login('bob@example.test');

  const project = await store.createProject(admin, { name: 'Website' });
  const report = await store.createReport(admin, {
   projectId: String(project._id),
   title: 'Hero spacing',
   page: 'https://example.test/',
   environment: 'staging'
  });
  const otherReport = await store.createReport(admin, {
   projectId: String(project._id),
   title: 'Footer link',
   page: 'https://example.test/footer',
   environment: 'staging'
  });

  const reportId = String(report._id);
  const root = await store.addComment(admin, reportId, 'Looks slightly tight on mobile.');
  const reply = await store.addComment(alice, reportId, 'Agreed, let us add 8px.', { replyToId: String(root._id) });
  const rootId = String(root._id);
  const replyId = String(reply._id);
  const updatedBefore = (await store.report(reportId)).updatedAt.getTime();

  // Explicit add is idempotent and does not bump report.updatedAt.
  const first = await store.toggleCommentReaction(alice, reportId, rootId, 'thumbs_up', true);
  assert.deepEqual(first, { commentId: rootId, reactions: { thumbs_up: [String(alice._id)] } });
  const duplicate = await store.toggleCommentReaction(alice, reportId, rootId, 'thumbs_up', true);
  assert.deepEqual(duplicate, { commentId: rootId, reactions: { thumbs_up: [String(alice._id)] } });
  assert.equal((await store.report(reportId)).updatedAt.getTime(), updatedBefore);

  // Second user reacts via atomic toggle (active omitted) and on a reply.
  const two = await store.toggleCommentReaction(bob, reportId, rootId, 'thumbs_up');
  assert.deepEqual(two.reactions.thumbs_up?.sort(), [String(alice._id), String(bob._id)].sort());
  const replyReact = await store.toggleCommentReaction(admin, reportId, replyId, 'thumbs_up', true);
  assert.deepEqual(replyReact, { commentId: replyId, reactions: { thumbs_up: [String(admin._id)] } });

  // Atomic toggle removes when already present.
  const toggledOff = await store.toggleCommentReaction(bob, reportId, rootId, 'thumbs_up');
  assert.deepEqual(toggledOff, { commentId: rootId, reactions: { thumbs_up: [String(alice._id)] } });

  // Explicit remove when already absent is a safe no-op.
  const noopRemove = await store.toggleCommentReaction(bob, reportId, rootId, 'thumbs_up', false);
  assert.deepEqual(noopRemove, { commentId: rootId, reactions: { thumbs_up: [String(alice._id)] } });

  // Editing a comment preserves its reactions.
  await store.editComment(admin, reportId, rootId, 'Looks slightly tight on mobile (edited).');

  // Survives Mongo reconnect and appears in both reportComments and reportActivity.
  await client.close();
  client = await new MongoClient(mongo.getUri()).connect();
  store = new Store(client.db('reactions_test'));

  const detail = await store.detail(reportId);
  assert.deepEqual(detail.comments.find(c => String(c._id) === rootId)?.reactions, { thumbs_up: [String(alice._id)] });
  assert.deepEqual(detail.comments.find(c => String(c._id) === replyId)?.reactions, { thumbs_up: [String(admin._id)] });

  const timeline = await store.reportActivity(reportId);
  assert.deepEqual(timeline.activity.find(c => String(c._id) === rootId)?.reactions, { thumbs_up: [String(alice._id)] });
  assert.deepEqual(timeline.activity.find(c => String(c._id) === replyId)?.reactions, { thumbs_up: [String(admin._id)] });

  // Removing the last reaction omits the empty reactions field on read.
  const cleared = await store.toggleCommentReaction(alice, reportId, rootId, 'thumbs_up', false);
  assert.deepEqual(cleared, { commentId: rootId, reactions: {} });
  const afterClear = await store.reportComments(reportId);
  assert.equal(afterClear.comments.find(c => String(c._id) === rootId)?.reactions, undefined);

  // Validation and scoping errors.
  await assert.rejects(() => store.toggleCommentReaction(alice, reportId, rootId, 'party_popper', true), { status: 400 });
  await assert.rejects(() => store.toggleCommentReaction(alice, reportId, rootId, 'thumbs_up', 'yes'), { status: 400 });
  await assert.rejects(() => store.toggleCommentReaction(alice, reportId, String(new ObjectId()), 'thumbs_up', true), { status: 404 });
  await assert.rejects(() => store.toggleCommentReaction(alice, String(otherReport._id), rootId, 'thumbs_up', true), { status: 404 });

  // Cross-organization isolation.
  const otherOrg = store.forOrganization(String(new ObjectId()));
  await assert.rejects(() => otherOrg.toggleCommentReaction(alice, reportId, rootId, 'thumbs_up', true), { status: 404 });

  // Deleting a root comment with a reply strips reactions and rejects further reactions.
  await store.toggleCommentReaction(alice, reportId, rootId, 'thumbs_up', true);
  await store.deleteComment(admin, reportId, rootId);
  const deletedDoc = await store.db.collection('comments').findOne({ _id: root._id });
  assert.equal(deletedDoc?.reactions, undefined);
  await assert.rejects(() => store.toggleCommentReaction(alice, reportId, rootId, 'thumbs_up', true), { status: 404 });

  // Proof comments support reactions as well.
  const proof = await store.createProof(admin, {
   projectId: String(project._id),
   title: 'Homepage v2',
   pages: ['https://example.test/']
  });
  const proofId = String(proof._id);
  const proofComment = await store.addProofComment(admin, proofId, 'Ready for final sign-off.');
  const proofReply = await store.addProofComment(bob, proofId, 'Ship it!', { replyToId: String(proofComment._id) });
  const proofUpdatedBefore = (await store.proof(proofId)).updatedAt.getTime();

  const pr1 = await store.toggleProofCommentReaction(alice, proofId, String(proofComment._id), 'thumbs_up', true);
  assert.deepEqual(pr1, { commentId: String(proofComment._id), reactions: { thumbs_up: [String(alice._id)] } });
  const pr2 = await store.toggleProofCommentReaction(admin, proofId, String(proofReply._id), 'thumbs_up');
  assert.deepEqual(pr2, { commentId: String(proofReply._id), reactions: { thumbs_up: [String(admin._id)] } });
  assert.equal((await store.proof(proofId)).updatedAt.getTime(), proofUpdatedBefore);

  const proofDetail = await store.proofDetail(admin, proofId);
  assert.deepEqual(proofDetail.activity.find(c => String(c._id) === String(proofComment._id))?.reactions, { thumbs_up: [String(alice._id)] });
  assert.deepEqual(proofDetail.activity.find(c => String(c._id) === String(proofReply._id))?.reactions, { thumbs_up: [String(admin._id)] });

  await store.deleteProofComment(bob, proofId, String(proofReply._id));
  await assert.rejects(() => store.toggleProofCommentReaction(admin, proofId, String(proofReply._id), 'thumbs_up', true), { status: 404 });
 } finally {
  await client.close();
  await mongo.stop();
 }
});

test('HTTP API: portal session, extension device token, and SSR render thumbs-up reactions on issues and proofs', async () => {
 const origin = 'http://localhost:5194';
 const pepper = 'synthetic-reactions-http-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('reactions_http'));
 await store.init();
 process.env.AUTH_CODE_SECRET = pepper;

 const adminAuth = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 await addTeammate(store, 'member@example.test');
 const memberAuth = (await store.consumeLogin(await store.issueLogin('member@example.test'), 'admin@example.test'))!;
 const member = await store.updateProfile(memberAuth.user, { firstName: 'Sam', lastName: 'Lee', username: 'sam_lee' });
 const project = await store.createProject(adminAuth.user, { name: 'Reactions site' });
 const report = await store.createReport(adminAuth.user, {
  projectId: String(project._id),
  title: 'Button alignment',
  page: 'https://example.test/checkout',
  environment: 'production'
 });
 const reportComment = await store.addComment(adminAuth.user, String(report._id), 'Needs 4px more top padding.');
 const proof = await store.createProof(adminAuth.user, {
  projectId: String(project._id),
  title: 'Checkout proof',
  pages: ['https://example.test/checkout']
 });
 const proofComment = await store.addProofComment(adminAuth.user, String(proof._id), 'Looks good overall.');
 const device = await issueDevice(store, member, store.organizationId);

 const app = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5194', '--strictPort'],
  {
   env: {
    ...process.env,
    APP_ENV: 'development',
    NODE_ENV: 'development',
    PRIVATE_DEV_SETUP: 'true',
    CHROME_EXTENSION_IDS: testExtensionId,
    AUTH_CODE_SECRET: pepper,
    APP_ORIGIN: origin,
    MONGODB_URI: mongo.getUri(),
    MONGODB_DATABASE: 'reactions_http',
    ALLOWED_EMAIL_DOMAINS: 'example.test'
   },
   stdio: 'ignore'
  }
 );

 const adminHeaders = { Cookie: 'feedback_session=' + adminAuth.token, Origin: origin, 'Content-Type': 'application/json' };
 const deviceHeaders = {
  Origin: testExtensionOrigin,
  'X-Fieldnote-Extension': testExtensionOrigin,
  Authorization: 'Bearer ' + device.token,
  'Content-Type': 'application/json'
 };

 try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
   try {
    ready = (await fetch(origin + '/api/me')).status === 401;
   } catch {}
   if (ready) break;
   await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'dev server did not become ready');

  const reportReactUrl = `${origin}/api/reports/${report._id}/comments/${reportComment._id}/reactions`;
  const proofReactUrl = `${origin}/api/proofs/${proof._id}/comments/${proofComment._id}/reactions`;

  // Unauthenticated request is rejected.
  const unauth = await fetch(reportReactUrl, {
   method: 'POST',
   headers: { Origin: origin, 'Content-Type': 'application/json' },
   body: JSON.stringify({ reaction: 'thumbs_up', active: true })
  });
  assert.equal(unauth.status, 401);

  // Invalid reaction is rejected with 400.
  const bad = await fetch(reportReactUrl, {
   method: 'POST',
   headers: adminHeaders,
   body: JSON.stringify({ reaction: 'rocket', active: true })
  });
  assert.equal(bad.status, 400);

  // Portal session adds thumbs up on report comment.
  const portalReact = await fetch(reportReactUrl, {
   method: 'POST',
   headers: adminHeaders,
   body: JSON.stringify({ reaction: 'thumbs_up', active: true })
  });
  assert.equal(portalReact.status, 200);
  assert.deepEqual(await portalReact.json(), {
   commentId: String(reportComment._id),
   reactions: { thumbs_up: [String(adminAuth.user._id)] }
  });

  // Browser extension device token adds thumbs up on the same comment.
  const extReact = await fetch(reportReactUrl, {
   method: 'POST',
   headers: deviceHeaders,
   body: JSON.stringify({ reaction: 'thumbs_up', active: true })
  });
  assert.equal(extReact.status, 200);
  const extBody = await extReact.json();
  assert.deepEqual(extBody.reactions.thumbs_up.sort(), [String(adminAuth.user._id), String(member._id)].sort());

  // Extension GET detail includes currentUserId and reactions.
  const extDetailRes = await fetch(`${origin}/api/reports/${report._id}`, {
   headers: {
    Origin: testExtensionOrigin,
    'X-Fieldnote-Extension': testExtensionOrigin,
    Authorization: 'Bearer ' + device.token
   }
  });
  assert.equal(extDetailRes.status, 200);
  const extDetail = await extDetailRes.json();
  assert.equal(extDetail.currentUserId, String(member._id));
  assert.equal(extDetail.comments[0].reactions.thumbs_up.length, 2);

  // SSR of issue detail renders the thumbs-up reaction button and count.
  const issueHtml = await (await fetch(`${origin}/issues/${report._id}`, { headers: { Cookie: 'feedback_session=' + adminAuth.token } })).text();
  assert.match(issueHtml, /aria-pressed="true" aria-label="Thumbs up"/);
  assert.match(issueHtml, /class="reaction-count[^"]*">2<\/span>/);

  const denied = await fetch(proofReactUrl, {
   method: 'POST', headers: deviceHeaders, body: JSON.stringify({ reaction: 'thumbs_up', active: true })
  });
  assert.equal(denied.status, 403);

  // Proof comment reactions work over HTTP and render in SSR.
  const proofReact = await fetch(proofReactUrl, {
   method: 'POST',
   headers: adminHeaders,
   body: JSON.stringify({ reaction: 'thumbs_up', active: true })
  });
  assert.equal(proofReact.status, 200);
  assert.deepEqual(await proofReact.json(), {
   commentId: String(proofComment._id),
   reactions: { thumbs_up: [String(adminAuth.user._id)] }
  });
  const proofHtml = await (await fetch(`${origin}/proofs/${proof._id}`, { headers: { Cookie: 'feedback_session=' + adminAuth.token } })).text();
  assert.match(proofHtml, /aria-pressed="true" aria-label="Thumbs up"/);
  assert.match(proofHtml, /class="reaction-count[^"]*">1<\/span>/);

  // Portal session removes its reaction.
  const unreact = await fetch(reportReactUrl, {
   method: 'POST',
   headers: adminHeaders,
   body: JSON.stringify({ reaction: 'thumbs_up', active: false })
  });
  assert.equal(unreact.status, 200);
  assert.deepEqual(await unreact.json(), {
   commentId: String(reportComment._id),
   reactions: { thumbs_up: [String(member._id)] }
  });
 } finally {
  if (app.exitCode === null && app.signalCode === null) {
   const exited = once(app, 'exit');
   app.kill('SIGTERM');
   await exited;
  }
  await client.close();
  await mongo.stop();
 }
});
