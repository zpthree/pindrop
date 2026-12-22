import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { spawn } from 'node:child_process';
import { Store } from '../src/lib/server/store.js';
import { filePinInput } from '../src/lib/server/policy.js';
import { normalizeRelativePath, projectFilePageUrl, folderViewerUrl, fileViewerUrl } from '../src/lib/file-feedback.js';
import { classifyFile, inferMimeType } from '../src/lib/files/registry.js';
import { connectionKey, probeConnectionAccess, probeDirectoryAccess, type ReadableDirectoryHandle } from '../src/lib/files/handles-db.js';
import { scanDirectory, scanFileHandles } from '../src/lib/files/scanner.js';
import { reportRecordFor } from '../src/lib/files/viewer/threads.js';
import { matchReviewConnection } from '../src/lib/files/review-matches.js';
import {
 createOfflineId, defaultSyncExecutor, isOfflineId, flushPendingFeedback,
 MemoryPendingFeedbackStorage,
 type PendingAddComment,
 type PendingCreateReport
} from '../src/lib/files/offline-queue.js';
import { loginDestination } from '../src/lib/app/api.js';
import { addTeammate } from './team-fixture.js';

const sha = (content: string) => createHash('sha256').update(content).digest('hex');

test('viewer details yield to a strictly newer report but survive an equal or older refresh', () => {
 const detailed = { _id: 'r', updatedAt: '2026-01-01T00:00:00.000Z', status: 'open', description: 'Full text' };
 const cache = { r: { report: detailed } };
 const refreshed = { _id: 'r', updatedAt: '2026-01-01T00:00:00.001Z', status: 'resolved' };
 assert.equal(reportRecordFor(refreshed, cache), refreshed);
 assert.equal(reportRecordFor({ ...refreshed, updatedAt: detailed.updatedAt }, cache), detailed);
 assert.equal(reportRecordFor({ ...refreshed, updatedAt: '2025-12-31T23:59:59Z' }, cache), detailed);
 assert.equal(reportRecordFor(refreshed, {}), refreshed);
});

test('file path normalization, media classification, and normalized pin validation', () => {
 assert.equal(normalizeRelativePath('assets\\hero.png'), 'assets/hero.png');
 assert.equal(normalizeRelativePath('./marketing//brochure.pdf'), 'marketing/brochure.pdf');
 assert.equal(normalizeRelativePath('/top-level.webp'), 'top-level.webp');
 for (const bad of ['', '../secret.png', 'a/../b.png', 'a/./b.png', 'bad\x00file.png']) {
  assert.throws(() => normalizeRelativePath(bad));
 }
 assert.equal(projectFilePageUrl('design/spring brochure.pdf'), 'file:///design/spring%20brochure.pdf');
 assert.equal(folderViewerUrl('a'.repeat(24), 'b'.repeat(24), 'c'.repeat(24)), `/folders?projectId=${'a'.repeat(24)}&file=${'b'.repeat(24)}&pin=${'c'.repeat(24)}`);
 assert.equal(fileViewerUrl('b'.repeat(24), { pinId: 'c'.repeat(24) }), `/folders/view/${'b'.repeat(24)}?pin=${'c'.repeat(24)}`);
 assert.equal(fileViewerUrl('b'.repeat(24), { source: 'upload', pinId: 'c'.repeat(24), proofId: 'd'.repeat(24) }), `/files/${'b'.repeat(24)}?pin=${'c'.repeat(24)}&proofId=${'d'.repeat(24)}`);
 assert.equal(loginDestination('/folders?projectId=' + 'a'.repeat(24)), '/folders?projectId=' + 'a'.repeat(24));

 for (const name of ['notes.constructor', 'file.__proto__']) {
  assert.equal(inferMimeType(name, 'malformed'), 'application/octet-stream');
  assert.equal(classifyFile(name).kind, 'other');
 }
 assert.equal(classifyFile('photo.png', 'application/pdf ; charset=utf-8').kind, 'pdf');
 assert.equal(classifyFile('paper.pdf', 'video/mp4').kind, 'video');
 assert.equal(classifyFile('hero.PNG').kind, 'image');
 assert.equal(classifyFile('spec.pdf').kind, 'pdf');
 assert.equal(classifyFile('demo.mp4').kind, 'video');
 assert.equal(classifyFile('voiceover.mp3').kind, 'audio');
 assert.equal(classifyFile('archive.zip').kind, 'other');
 assert.equal(inferMimeType('poster.webp', 'application/octet-stream'), 'image/webp');

 assert.deepEqual(filePinInput({ x: 0.25, y: 0.75, width: 0.2, height: 0.1, pageNumber: 3 }), {
  x: 0.25,
  y: 0.75,
  width: 0.2,
  height: 0.1,
  pageNumber: 3
 });
 assert.deepEqual(filePinInput({ x: 0.5, y: 0.5, timestamp: 12.5 }), { x: 0.5, y: 0.5, timestamp: 12.5 });
 assert.equal(filePinInput(null), null);
 assert.throws(() => filePinInput({ x: 1.1, y: 0.2 }));
 assert.throws(() => filePinInput({ x: 0.8, y: 0.2, width: 0.3, height: 0.1 }));
 assert.throws(() => filePinInput({ x: 0.5, y: 0.5, pageNumber: 0 }));
 assert.throws(() => filePinInput({ x: 0.5, y: 0.5, timestamp: -1 }));
});

test('project files sync, collaboration, revisions, renames, disconnect protection, and feedback reuse', async () => {
 process.env.AUTH_CODE_SECRET = 'synthetic-file-feedback-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('file_feedback_test'));
 await store.init();

 try {
  const admin = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!.user;
  await addTeammate(store, 'designer@example.test', admin.email);
  const designerAuth = (await store.consumeLogin(await store.issueLogin('designer@example.test'), ''))!;
  const designer = await store.updateProfile(designerAuth.user, {
   firstName: 'Dana',
   lastName: 'Park',
   username: 'dana_park'
  });

  const project = await store.createProject(admin, { name: 'Campaign Assets' });
  const projectId = String(project._id);
  await store.updateProject(admin, projectId, { visitorFeedback: true, shareWebsiteIssues: true });

  // 1. User A connects & syncs a local folder with nested image, PDF, and text files.
  const fpHeroV1 = sha('hero-image-v1');
  const fpBrochureV1 = sha('brochure-pdf-v1');
  const fpNotes = sha('notes-v1');
  const firstSync = await store.syncProjectFiles(admin, projectId, {
   rootLabel: 'CampaignShare',
   entries: [
    { relativePath: 'assets/hero.png', mimeType: 'image/png', size: 12000, lastModified: 1700000001000, fingerprint: fpHeroV1 },
    { relativePath: 'print/brochure.pdf', mimeType: 'application/pdf', size: 48000, lastModified: 1700000002000, fingerprint: fpBrochureV1 },
    { relativePath: 'notes.txt', mimeType: 'text/plain', size: 320, lastModified: 1700000003000, fingerprint: fpNotes }
   ]
  });
  assert.deepEqual(firstSync.summary, { added: 3, modified: 0, renamed: 0, deleted: 0, restored: 0, unchanged: 0 });
  assert.equal(firstSync.files.length, 3);
  assert.equal(firstSync.project.folderMeta?.rootLabel, 'CampaignShare');

  const heroFile = firstSync.files.find((f: any) => f.relativePath === 'assets/hero.png')!;
  const pdfFile = firstSync.files.find((f: any) => f.relativePath === 'print/brochure.pdf')!;
  const notesFile = firstSync.files.find((f: any) => f.relativePath === 'notes.txt')!;
  assert.equal(heroFile.mediaKind, 'image');
  assert.equal(pdfFile.mediaKind, 'pdf');
  assert.equal(notesFile.mediaKind, 'other');

  // 2. Create pinned feedback on image (point + screenshot) and multipage PDF (area on page 2).
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const heroPin = await store.createReport(admin, {
   projectId,
   title: 'Tighten hero headline spacing',
   description: 'Check kerning above the CTA.',
   clientMutationId: 'offline:pin-hero-1',
   screenshot: tinyPng,
   fileFeedback: {
    fileId: String(heroFile._id),
    pin: { x: 0.42, y: 0.31 }
   }
  });
  const storedPin = await store.db.collection('reports').findOne({ _id: heroPin._id });
  assert.equal(storedPin?.clientMutationId, 'offline:pin-hero-1');
  assert.equal(storedPin?.externalId, undefined);
  assert.equal(heroPin.clientMutationId, undefined);
  assert.equal(heroPin.feedbackNumber, 1);
  assert.equal(heroPin.environment, 'files');
  assert.equal(heroPin.hasScreenshot, true);
  assert.deepEqual(heroPin.screenshotPin, { x: 0.42, y: 0.31 });
  assert.equal(heroPin.fileFeedback.revisionNumber, 1);
  assert.equal(heroPin.fileFeedback.fingerprint, fpHeroV1);
  assert.deepEqual(heroPin.fileFeedback.pin, { x: 0.42, y: 0.31 });
  const shotBytes = await store.screenshot(String(heroPin._id));
  assert.ok(shotBytes && shotBytes.type === 'image/png' && shotBytes.bytes.length > 0);
  const v2Shot = await store.updateScreenshot(admin, String(heroPin._id), { screenshot: tinyPng }, 'files');
  assert.equal(v2Shot.version, 2);

  // Retrying the same clientMutationId is idempotent (no duplicate report created).
  const retriedHeroPin = await store.createReport(admin, {
   projectId,
   title: 'Tighten hero headline spacing',
   description: 'Check kerning above the CTA.',
   clientMutationId: 'offline:pin-hero-1',
   fileFeedback: {
    fileId: String(heroFile._id),
    pin: { x: 0.42, y: 0.31 }
   }
  });
  assert.equal(String(retriedHeroPin._id), String(heroPin._id));
  assert.equal(retriedHeroPin.clientMutationId, undefined);

  const pdfPin = await store.createReport(designer, {
   projectId,
   title: 'Page 2 margin too narrow',
   fileFeedback: {
    fileId: String(pdfFile._id),
    pin: { x: 0.1, y: 0.2, width: 0.3, height: 0.15, pageNumber: 2 }
   }
  });
  assert.equal(pdfPin.fileFeedback.pin.pageNumber, 2);

  // Local folder feedback must never leak into the public website widget.
  const publicWidget = await store.widgetIssues(projectId, 'https://example.test/');
  assert.equal(publicWidget[0].issues.length, 0);

  // Reuse existing assignment, comment, mention, notification, and resolution workflows!
  await store.updateReport(admin, String(heroPin._id), { assigneeIds: [String(designer._id)] });
  const post = () => store.addComment(admin, String(heroPin._id), 'Looping in @dana_park to adjust typography.', {
   clientMutationId: 'offline:reply'
  });
  const [first, retried] = await Promise.all([post(), post()]);
  assert.deepEqual(first, retried);
  assert.equal(await store.db.collection('notifications').countDocuments({ commentId: String(first._id) }), 1);
  const notifications = await store.listNotifications(designer, new URLSearchParams());
  assert.ok(notifications.notifications.some((n: any) => n.reportId === String(heroPin._id)));

  // 4. User B (independent collaborator with different local mount) syncs changes:
  //    - assets/hero.png modified (new SHA-256) -> v2
  //    - print/brochure.pdf moved/renamed to final/brochure-spring.pdf (same SHA-256) -> keeps fileId!
  //    - notes.txt deleted -> marked deleted, feedback preserved
  //    - brand/logo.svg added -> v1
  const fpHeroV2 = sha('hero-image-v2-updated');
  const fpLogo = sha('<svg></svg>');
  const secondSync = await store.syncProjectFiles(designer, projectId, {
   rootLabel: 'Z_CampaignMount',
   entries: [
    { relativePath: 'assets/hero.png', mimeType: 'image/png', size: 13500, lastModified: 1700000010000, fingerprint: fpHeroV2 },
    { relativePath: 'final/brochure-spring.pdf', mimeType: 'application/pdf', size: 48000, lastModified: 1700000002000, fingerprint: fpBrochureV1 },
    { relativePath: 'brand/logo.svg', mimeType: 'image/svg+xml', size: 512, lastModified: 1700000011000, fingerprint: fpLogo }
   ]
  });
  assert.deepEqual(secondSync.summary, { added: 1, modified: 1, renamed: 1, deleted: 1, restored: 0, unchanged: 0 });

  // Verify hero.png is now v2 and retains v1 pin with revisionNumber=1.
  const heroDetail = await store.projectFileDetail(projectId, String(heroFile._id));
  assert.equal(heroDetail.file.currentRevision, 2);
  assert.equal(heroDetail.file.currentFingerprint, fpHeroV2);
  assert.equal(heroDetail.file.revisions.length, 2);
  assert.equal(heroDetail.file.revisions[1].event, 'modified');
  assert.equal(heroDetail.reports.length, 1);
  assert.equal(heroDetail.reports[0].fileFeedback.revisionNumber, 1);
  assert.equal(heroDetail.reports[0].commentCount, 1);

  // Verify renamed PDF preserved its canonical fileId and feedback!
  const pdfDetail = await store.projectFileDetail(projectId, String(pdfFile._id));
  assert.equal(pdfDetail.file.relativePath, 'final/brochure-spring.pdf');
  assert.deepEqual(pdfDetail.file.previousPaths, ['print/brochure.pdf']);
  assert.equal(pdfDetail.file.currentRevision, 2);
  assert.equal(pdfDetail.file.revisions[1].event, 'renamed');
  assert.equal(pdfDetail.file.revisions[1].previousPath, 'print/brochure.pdf');
  assert.equal(pdfDetail.reports.length, 1);
  assert.equal(String(pdfDetail.reports[0]._id), String(pdfPin._id));

  // New pin dropped on the renamed PDF continues numbering monotonically (#2, not #1!).
  const pdfPin2 = await store.createReport(admin, {
   projectId,
   title: 'Second pin after rename',
   fileFeedback: { fileId: String(pdfFile._id), pin: { x: 0.6, y: 0.6, pageNumber: 1 } }
  });
  assert.equal(pdfPin2.feedbackNumber, 2);

  // Verify deleted file is preserved and can be restored later.
  const deletedNotes = secondSync.files.find((f: any) => String(f._id) === String(notesFile._id))!;
  assert.equal(deletedNotes.status, 'deleted');
  assert.ok(deletedNotes.deletedAt);

  // 5. Disconnect & incomplete scan protection:
  //    a) scanComplete: false must NEVER delete absent files!
  const partialSync = await store.syncProjectFiles(admin, projectId, {
   rootLabel: 'CampaignShare',
   scanComplete: false,
   entries: [
    { relativePath: 'assets/hero.png', mimeType: 'image/png', size: 13500, lastModified: 1700000010000, fingerprint: fpHeroV2 }
   ]
  });
  assert.equal(partialSync.summary.deleted, 0);
  assert.equal(partialSync.files.filter((f: any) => f.status === 'active').length, 3);

  //    b) Empty scan against a populated directory without confirmEmpty must NEVER delete files!
  const emptyMountSync = await store.syncProjectFiles(admin, projectId, {
   rootLabel: 'CampaignShare',
   entries: []
  });
  assert.equal(emptyMountSync.requiresEmptyConfirmation, true);
  assert.equal(emptyMountSync.preservedActiveCount, 3);
  assert.equal(emptyMountSync.summary.deleted, 0);
  assert.equal(emptyMountSync.files.filter((f: any) => f.status === 'active').length, 3);

  //    c) Restore previously deleted file + test rename chain (a->b, b->c) without collisions!
  const restoreSync = await store.syncProjectFiles(admin, projectId, {
   rootLabel: 'CampaignShare',
   entries: [
    { relativePath: 'assets/hero.png', mimeType: 'image/png', size: 13500, lastModified: 1700000010000, fingerprint: fpHeroV2 },
    { relativePath: 'final/brochure-spring.pdf', mimeType: 'application/pdf', size: 48000, lastModified: 1700000002000, fingerprint: fpBrochureV1 },
    { relativePath: 'brand/logo.svg', mimeType: 'image/svg+xml', size: 512, lastModified: 1700000011000, fingerprint: fpLogo },
    { relativePath: 'notes.txt', mimeType: 'text/plain', size: 320, lastModified: 1700000003000, fingerprint: fpNotes }
   ]
  });
  assert.equal(restoreSync.summary.restored, 1);
  assert.equal(restoreSync.files.find((f: any) => String(f._id) === String(notesFile._id))?.status, 'active');

  // Rename chain: notes.txt -> brand/logo.svg AND brand/logo.svg -> brand/logo-new.svg in one sync!
  const chainSync = await store.syncProjectFiles(admin, projectId, {
   rootLabel: 'CampaignShare',
   entries: [
    { relativePath: 'assets/hero.png', mimeType: 'image/png', size: 13500, lastModified: 1700000010000, fingerprint: fpHeroV2 },
    { relativePath: 'final/brochure-spring.pdf', mimeType: 'application/pdf', size: 48000, lastModified: 1700000002000, fingerprint: fpBrochureV1 },
    { relativePath: 'brand/logo.svg', mimeType: 'text/plain', size: 320, lastModified: 1700000003000, fingerprint: fpNotes },
    { relativePath: 'brand/logo-new.svg', mimeType: 'image/svg+xml', size: 512, lastModified: 1700000011000, fingerprint: fpLogo }
   ]
  });
  assert.equal(chainSync.summary.renamed, 2);
  assert.equal(chainSync.summary.deleted, 0);

  const covers = await Promise.all(['Print', 'Digital'].map(async label => {
   const connection = await store.createFolderConnection(admin, { projectId, label, kind: 'files' });
   const result = await store.syncFolderConnection(admin, String(connection._id), {
    entries: [{ relativePath: 'cover.png', mimeType: 'image/png', size: 100, lastModified: 1000, fingerprint: sha(label) }]
   });
   return result.files[0];
  }));
  const reports = await Promise.all(Array.from({ length: 12 }, (_, i) => store.createReport(admin, {
   projectId, title: 'Concurrent ' + i, fileFeedback: { fileId: String(covers[i % 2]._id), pin: null }
  })));
  assert.deepEqual(reports.map(r => r.feedbackNumber).sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 1));
  const filtered = await store.listFolderConnections(new URLSearchParams({ projectId, q: 'no-match' }));
  assert.equal(filtered.files.length, 0);
  for (const connection of filtered.connections) {
   assert.equal(connection.activeFileCount, 1);
   assert.equal(connection.openFeedbackCount, 6);
  }
  // Deleting a connection preserves annotated files as connectionDeleted without colliding with legacy project sync.
  const delConn = await store.deleteFolderConnection(admin, String(covers[0].connectionId));
  assert.equal(delConn.preservedAnnotatedFiles, 1);
  const preservedDoc = await store.db.collection('projectFiles').findOne({ _id: covers[0]._id });
  assert.equal(preservedDoc?.connectionId, null);
  assert.equal(preservedDoc?.connectionDeleted, true);
  assert.equal(preservedDoc?.status, 'deleted');
  await store.syncProjectFiles(admin, projectId, {
   entries: [{ relativePath: 'cover.png', mimeType: 'image/png', size: 100, lastModified: 1000, fingerprint: sha('Print') }]
  });
  const afterLegacySync = await store.db.collection('projectFiles').findOne({ _id: covers[0]._id });
  assert.equal(afterLegacySync?.status, 'deleted');
  assert.equal(afterLegacySync?.connectionDeleted, true);
 } finally {
  await client.close();
  await mongo.stop();
 }
});

test('folder sync leases serialize deletion, preserve long rename chains and recover parked files', async () => {
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const store = new Store(client.db('file_sync_races'));
  await store.init();
  const admin = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!.user;
  const projectId = String((await store.createProject(admin, { name: 'Race' }))._id);
  const connectionId = String((await store.createFolderConnection(admin, { projectId, label: 'Images' }))._id);
  const scan = (names: string[]) => ({ entries: names.map((name, i) => ({
   relativePath: name + '.png', size: 100, lastModified: 1000, fingerprint: sha(String(i))
  })) });
  const other = new Store(store.db);
  const project = other.project.bind(other);
  other.project = async id => {
   const conflict = { status: 409, message: 'A folder sync is already in progress. Try again shortly.' };
   await assert.rejects(store.syncFolderConnection(admin, connectionId, scan(['x'])), conflict);
   await assert.rejects(store.deleteFolderConnection(admin, connectionId), conflict);
   return project(id);
  };
  const initial = await other.syncFolderConnection(admin, connectionId, scan(['a', 'b', 'c']));
  const moved = await store.syncFolderConnection(admin, connectionId, scan(['b', 'c', 'd']));
  assert.equal(moved.summary.renamed, 3);
  assert.deepEqual(moved.files.map(f => f._id), initial.files.map(f => f._id));
  const parked = moved.files[1];
  const files = store.db.collection('projectFiles');
  await files.updateOne({ _id: parked._id }, { $set: { relativePath: '__rename_tmp__/' + parked._id } });
  const recovered = await store.syncFolderConnection(admin, connectionId, scan(['b', 'c', 'd']));
  assert.equal(recovered.files[1].relativePath, 'c.png');
  assert.deepEqual(recovered.files[1]._id, parked._id);
  // Simulate a crash after b -> c but before c -> d and d -> e.
  await files.updateOne({ _id: parked._id }, { $set: { relativePath: '__rename_tmp__/' + parked._id } });
  await files.updateOne({ _id: moved.files[0]._id }, { $set: { relativePath: 'c.png', name: 'c.png' } });
  const resumed = await store.syncFolderConnection(admin, connectionId, scan(['c', 'd', 'e']));
  assert.deepEqual(resumed.files.map(f => f._id), initial.files.map(f => f._id));
  assert.deepEqual(resumed.files.map(f => f.relativePath), ['c.png', 'd.png', 'e.png']);
  assert.deepEqual(resumed.files[1].previousPaths, ['b.png', 'c.png']);
  await store.deleteFolderConnection(admin, connectionId);
  await assert.rejects(store.syncFolderConnection(admin, connectionId, scan(['x'])), { status: 404 });
  assert.equal(await files.countDocuments({ connectionId, status: 'active' }), 0);
  assert.equal(await store.db.collection('fileSyncLocks').countDocuments(), 0);

  const large = scan(Array.from({ length: 2001 }, (_, i) => String(i)));
  const result = await store.syncProjectFiles(admin, projectId, large);
  assert.equal(result.summary.added, 2001);
  assert.equal(result.files.length, 2000);
  assert.equal(result.project.folderMeta.fileCount, 2001);
 } finally {
  await client.close();
  await mongo.stop();
 }
});

test('scanner and probeDirectoryAccess handle disconnected network drives, partial errors, and permission states cleanly', async () => {
 function makeFileHandle(name: string, content: string, type = 'image/png', lastModified = 1000): FileSystemFileHandle {
  const bytes = new TextEncoder().encode(content);
  return {
   kind: 'file',
   name,
   isSameEntry: async () => false,
   getFile: async () => new File([bytes], name, { type, lastModified })
  } as unknown as FileSystemFileHandle;
 }

 function makeDirHandle(
  name: string,
  entries: Array<[string, FileSystemFileHandle | ReadableDirectoryHandle]>,
  options: {
   perm?: 'granted' | 'prompt' | 'denied';
   throwOnEntries?: Error;
   onRequestPermission?: () => void;
  } = {}
 ): ReadableDirectoryHandle {
  return {
   kind: 'directory',
   name,
   isSameEntry: async () => false,
   queryPermission: async () => options.perm ?? 'granted',
   requestPermission: async () => {
    options.onRequestPermission?.();
    return options.perm ?? 'granted';
   },
   entries() {
    return (async function* () {
     if (options.throwOnEntries) throw options.throwOnEntries;
     for (const pair of entries) yield pair;
    })();
   }
  } as unknown as ReadableDirectoryHandle;
 }

 // 1. Probe never calls requestPermission automatically.
 let prompted = false;
 const promptHandle = makeDirHandle('Share', [], {
  perm: 'prompt',
  onRequestPermission: () => { prompted = true; }
 });
 assert.deepEqual(await probeDirectoryAccess(promptHandle), { ok: false, state: 'needs_permission' });
 assert.equal(prompted, false);

 // 2. Unreachable network drive throws NotFoundError -> classified as drive_disconnected (not empty!).
 const offlineErr = Object.assign(new Error('Network volume unmounted'), { name: 'NotFoundError' });
 const offlineHandle = makeDirHandle('NAS_Share', [], { throwOnEntries: offlineErr });
 const offlineProbe = await probeDirectoryAccess(offlineHandle);
 assert.equal(offlineProbe.ok, false);
 assert.equal(offlineProbe.state, 'drive_disconnected');

 const offlineScan = await scanDirectory(offlineHandle);
 assert.equal(offlineScan.rootInaccessible, true);
 assert.equal(offlineScan.complete, false);
 assert.equal(offlineScan.errorKind, 'drive_disconnected');
 assert.equal(offlineScan.entries.length, 0);

 // 3. Subdirectory I/O error produces an incomplete partial scan so callers never delete missing files.
 const failingSubdir = makeDirHandle('broken-subdir', [], {
  throwOnEntries: Object.assign(new Error('SMB timeout'), { name: 'NotReadableError' })
 });
 const partialRoot = makeDirHandle('TeamShare', [
  ['hero.png', makeFileHandle('hero.png', 'png-data')],
  ['broken-subdir', failingSubdir],
  ['.DS_Store', makeFileHandle('.DS_Store', 'junk')]
 ]);
 const partialScan = await scanDirectory(partialRoot);
 assert.equal(partialScan.rootInaccessible, false);
 assert.equal(partialScan.complete, false);
 assert.equal(partialScan.directoryErrors, 1);
 assert.equal(partialScan.entries.length, 1);
 assert.equal(partialScan.entries[0].relativePath, 'hero.png');
 assert.equal(partialScan.entries[0].fingerprint, sha('png-data'));

 // 4. Healthy nested scan succeeds with complete=true and ignores dotfiles.
 const nestedDir = makeDirHandle('brochures', [
  ['spring.pdf', makeFileHandle('spring.pdf', 'pdf-bytes', 'application/pdf')]
 ]);
 const healthyRoot = makeDirHandle('TeamShare', [
  ['hero.png', makeFileHandle('hero.png', 'png-data')],
  ['brochures', nestedDir]
 ]);
 const cycle: Array<[string, ReadableDirectoryHandle]> = [];
 const loop = makeDirHandle('loop', cycle);
 cycle.push(['loop', loop]);
 assert.equal((await scanDirectory(loop)).complete, false);
 const copies = ['file.png', '1_file.png', 'file.png'].map((name, index) => makeFileHandle(name, String(index)));
 const picked = await scanFileHandles(copies, 'Picked');
 assert.equal(picked.handleMap.get('2_file.png'), copies[2]);
 assert.equal(picked.handleMap.size, 3);
 const probe = (fileHandles: FileSystemFileHandle[]) => probeConnectionAccess({
  key: 'k', connectionId: 'c', label: 'Picked', organizationId: 'o', connectedAt: 0, kind: 'files', fileHandles
 });
 const missing = { getFile: async () => { throw offlineErr; } } as unknown as FileSystemFileHandle;
 assert.equal((await probe(copies)).state, 'connected');
 assert.equal((await probe([missing, copies[1]])).state, 'drive_disconnected');
 assert.equal((await probe([copies[0], missing])).state, 'drive_disconnected');
 const promptFile = Object.assign(makeFileHandle('locked', ''), { queryPermission: async () => 'prompt' });
 assert.equal((await probe([copies[0], promptFile])).state, 'needs_permission');
 const healthyScan = await scanDirectory(healthyRoot);
 assert.equal(healthyScan.complete, true);
 assert.equal(healthyScan.rootInaccessible, false);
 assert.deepEqual(healthyScan.entries.map(e => e.relativePath), ['brochures/spring.pdf', 'hero.png']);

 // Follow only paths on the guide, and never prompt or read other files.
 const key = connectionKey('org', 'conn');
 const connection = { key, organizationId:'org', connectionId:'conn', connectedAt:0, label:'Share' };
 const target = {
  key:'guide-file', digest:sha('guide:' + sha('pdf-bytes')), size:9, connection:sha('guide:' + key),
  path:['brochures', 'spring.pdf'].map(name => sha('guide:' + key + ':' + name))
 };
 const signal = new AbortController().signal;
 const match = (directoryHandle: ReadableDirectoryHandle) =>
  matchReviewConnection({ ...connection, kind:'folder', directoryHandle }, [target], 'guide', signal);
 let unrelatedReads = 0;
 const unrelated = makeFileHandle('other.pdf', 'pdf-bytes');
 unrelated.getFile = async () => { unrelatedReads++; throw offlineErr; };
 const found = await match(makeDirHandle('Share', [['other.pdf', unrelated], ['brochures', nestedDir]]));
 assert.equal(found.matches[0].file.name, 'spring.pdf');
 assert.equal(found.notices.size, 0);
 assert.equal(unrelatedReads, 0);
 let reads = 0;
 const duplicate = makeFileHandle('spring.pdf', 'pdf-bytes');
 const readFile = duplicate.getFile;
 duplicate.getFile = async () => { reads++; return readFile(); };
 const shared = await matchReviewConnection({
  ...connection, kind:'folder', directoryHandle:makeDirHandle('Share', [
   ['brochures', makeDirHandle('brochures', [['spring.pdf', duplicate]])]
  ])
 }, [
  { ...target, key:'short', path:target.path.slice(0, 1) },
  { ...target, key:'long', path:[...target.path, 'deeper'] },
  { ...target, key:'wrong-size', size:10 },
  { ...target, key:'wrong-digest', digest:'other' },
  target, { ...target, key:'duplicate' }
 ], 'guide', signal);
 assert.deepEqual(shared.matches.map(match => match.reviewKey), ['guide-file', 'duplicate']);
 assert.ok(shared.notices.has('disconnected'));
 assert.equal(reads, 1);
 assert.ok((await match(offlineHandle)).notices.has('drive_disconnected'));
 assert.ok((await match(promptHandle)).notices.has('needs_permission'));
 assert.equal(prompted, false);
 assert.ok((await match(makeDirHandle('Share', []))).notices.has('disconnected'));
 const wrong = await matchReviewConnection({
  ...connection, kind:'files', fileHandles:[makeFileHandle('spring.pdf', 'wrong-pdf')]
 }, [{ ...target, path:target.path.slice(-1) }], 'guide', signal);
 assert.deepEqual(wrong.matches, []);
 assert.ok(wrong.notices.has('disconnected'));
});

function offlineFixture() {
 const storage = new MemoryPendingFeedbackStorage();
 const orgId = '1'.repeat(24);
 const projectId = '2'.repeat(24);
 const fileId = '3'.repeat(24);

 const userId = 'owner';
 const offlineId = createOfflineId('report');
 assert.match(offlineId, /^offline:report:/);
 assert.ok(isOfflineId(offlineId));
 const createItem: PendingCreateReport = {
  id: offlineId,
  organizationId: orgId, userId,
  projectId,
  fileId,
  kind: 'create_report',
  payload: {
   projectId,
   title: 'Offline pin note',
   description: 'Saved during network drop',
   environment: 'files',
   clientMutationId: offlineId,
   fileFeedback: {
    fileId,
    relativePath: 'assets/hero.png',
    revisionNumber: 1,
    fingerprint: sha('hero'),
    pin: { x: 0.3, y: 0.4 }
   }
  },
  createdAt: '2026-12-19T10:00:00.000Z',
  status: 'pending',
  retryCount: 0
 };
 const commentItem: PendingAddComment = {
  id: 'offline:comment-1',
  organizationId: orgId, userId,
  projectId,
  fileId,
  reportId: offlineId,
  kind: 'add_comment',
  payload: { body: 'Follow-up detail while still offline' },
  createdAt: '2026-12-19T10:01:00.000Z',
  status: 'pending',
  retryCount: 0
 };
 return { storage, orgId, projectId, userId, offlineId, createItem, commentItem };
}

test('account errors pause the queue without changing any drafts', async () => {
 for (const status of [401, 409]) {
  const { storage, orgId, projectId, userId, createItem, commentItem } = offlineFixture();
  await storage.put(createItem);
  await storage.put(commentItem);
  let calls = 0;
  const result = await flushPendingFeedback(orgId, projectId, userId, {
   storage, executor: async () => { calls++; return { ok: false, status, error: 'Account changed' }; }
  });
  assert.equal(calls, 1);
  assert.equal(result.offline, true);
  assert.deepEqual(await storage.list(orgId, projectId, userId), [createItem, commentItem]);
 }
});

test('backoff only holds dependent drafts and permanent parent failures settle both kinds of child', async () => {
 const { storage, orgId, projectId, userId, createItem, commentItem } = offlineFixture();
 await storage.put({ ...createItem, retryAfter: Date.now() + 60_000 });
 await storage.put(commentItem);
 await storage.put({ ...commentItem, kind: 'update_report', id: 'update', payload: { status: 'resolved' } });
 await storage.put({ ...commentItem, reportId: 'other', id: 'reply', payload: { body: 'Hello', clientMutationId: 'live' } });
 const result = await flushPendingFeedback(orgId, projectId, userId, {
  storage, executor: async (path, _, body) => {
   assert.equal(path, 'reports/other/comments');
   assert.deepEqual(body, { body: 'Hello', clientMutationId: 'live' });
   return { ok: true, data: {} };
  }
 });
 assert.equal(result.synced, 1);
 assert.equal(result.failed, 0);
 await storage.put(createItem);
 const failed = await flushPendingFeedback(orgId, projectId, userId, {
  storage, executor: async () => ({ ok: false, status: 400, error: 'Invalid' })
 });
 assert.equal(failed.failed, 3);
 for (const child of (await storage.list(orgId, projectId, userId)).slice(1)) {
  assert.equal(child.lastError, 'Parent feedback item failed to sync.');
 }
});

test('offline feedback queue saves locally while disconnected and reconciles in order when connectivity returns', async () => {
 const { storage, orgId, projectId, userId, offlineId, createItem, commentItem } = offlineFixture();
 await storage.put(createItem);
 await storage.put(commentItem);
 await storage.put({ ...commentItem, userId: 'other', id: 'private' });
 const invalid = await flushPendingFeedback(orgId, projectId, userId, {
  storage, executor: async () => ({ ok: true, data: {} })
 });
 assert.equal(invalid.synced, 0);
 assert.equal(invalid.remaining, 2);
 await storage.put(createItem);

 // Attempt 1: Server still offline -> preserves both items in queue.
 const whileOffline = await flushPendingFeedback(orgId, projectId, userId, {
  storage,
  executor: async () => ({ ok: false, status: 0, error: 'Failed to fetch' })
 });
 assert.equal(whileOffline.offline, true);
 assert.equal(whileOffline.synced, 0);
 assert.equal(whileOffline.remaining, 2);

 // Attempt 2: Connectivity returns -> report syncs first, comment rewrites to new server ID and syncs!
 const calls: Array<{ path: string; method: string; body: any }> = [];
 const serverReportId = 'a'.repeat(24);
 const reconnected = await flushPendingFeedback(orgId, projectId, userId, {
  storage,
  executor: async (path, method, body) => {
   calls.push({ path, method, body });
   if (path === 'reports') return { ok: true, data: { _id: serverReportId } };
   return { ok: true, data: { _id: 'b'.repeat(24) } };
  }
 });
 assert.equal(reconnected.offline, false);
 assert.equal(reconnected.synced, 2);
 assert.equal(reconnected.remaining, 0);
 assert.equal(reconnected.createdReportMap[offlineId], serverReportId);
 assert.equal(calls.length, 2);
 assert.equal(calls[1].body.clientMutationId, commentItem.id);
 assert.equal(calls[0].path, 'reports');
 assert.equal(calls[1].path, `reports/${serverReportId}/comments`);
 assert.equal((await storage.list(orgId, projectId, 'other')).length, 1);

 await storage.put(createItem);
 await storage.put(commentItem);
 const retry = () => flushPendingFeedback(orgId, projectId, userId, {
  storage, executor: async path => path === 'reports' ? { ok: true, data: { _id: serverReportId } }
   : { ok: false, status: 503, error: 'Unavailable' }
 });
 await Promise.all([retry(), retry()]);
 const [pending] = await storage.list(orgId, projectId, userId);
 assert.ok(pending.kind === 'add_comment');
 assert.equal(pending.reportId, serverReportId);
 assert.equal(pending.retryCount, 1);
 for (let i = 0; i < 4; i++) {
  await flushPendingFeedback(orgId, projectId, userId, {
   storage, includeFailed: true, executor: async () => ({ ok: false, status: 500, error: 'Unavailable' })
  });
 }
 assert.equal((await storage.list(orgId, projectId, userId))[0].status, 'failed');

 // An orphaned offline reply whose parent create_report is gone transitions to failed instead of stalling forever.
 await storage.remove(pending.id);
 const orphanId = createOfflineId('comment');
 await storage.put({
  id: orphanId,
  organizationId: orgId,
  userId,
  projectId,
  fileId: 'file-1',
  reportId: createOfflineId('report'),
  kind: 'add_comment',
  payload: { body: 'Orphaned reply' },
  createdAt: new Date().toISOString(),
  status: 'pending',
  retryCount: 0
 });
 const orphanFlush = await flushPendingFeedback(orgId, projectId, userId, {
  storage,
  executor: async () => {
   throw new Error('should not call server for orphaned offline reply');
  }
 });
 assert.equal(orphanFlush.failed, 1);
 const [orphaned] = await storage.list(orgId, projectId, userId);
 assert.equal(orphaned.id, orphanId);
 assert.equal(orphaned.status, 'failed');
});

test('sync rejects a successful HTML response from a proxy', async t => {
 t.mock.method(globalThis, 'fetch', async () => new Response('<html>Login</html>'));
 const result = await defaultSyncExecutor('reports/abc/comments', 'POST', {});
 assert.ok(!result.ok);
 assert.equal(result.status, 502);
});

test('HTTP and SSR routes serve /folders, project file APIs, and inbox file viewer links', async () => {
 const origin = 'http://localhost:5297';
 const pepper = 'synthetic-folder-http-test-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('folder_http_test'));
 await store.init();
 process.env.AUTH_CODE_SECRET = pepper;

 const auth = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 const project = await store.createProject(auth.user, { name: 'Studio Files' });
 const projectId = String(project._id);

 const app = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5297', '--strictPort'],
  {
   env: {
    ...process.env,
    APP_ENV: 'development',
    NODE_ENV: 'development',
    AUTH_CODE_SECRET: pepper,
    APP_ORIGIN: origin,
    MONGODB_URI: mongo.getUri(),
    MONGODB_DATABASE: 'folder_http_test'
   },
   stdio: 'ignore'
  }
 );

 const headers = { Cookie: 'feedback_session=' + auth.token, Origin: origin, 'Content-Type': 'application/json' };

 try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
   try { ready = (await fetch(origin + '/api/me')).status === 401; } catch {}
   if (ready) break;
   await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'dev server became ready');

  // Unauthenticated /folders redirects to /login with next=/folders
  const unauth = await fetch(origin + '/folders', { redirect: 'manual' });
  assert.equal(unauth.status, 303);
  assert.equal(new URL(unauth.headers.get('location')!, origin).searchParams.get('next'), '/folders');

  // Sync files via HTTP API
  const syncRes = await fetch(origin + `/api/projects/${projectId}/files/sync`, {
   method: 'POST',
   headers,
   body: JSON.stringify({
    rootLabel: 'SampleAssets',
    entries: [
     { relativePath: 'photos/banner.png', mimeType: 'image/png', size: 4200, lastModified: 1700000000000, fingerprint: sha('banner-bytes') },
     { relativePath: 'guides/handbook.pdf', mimeType: 'application/pdf', size: 15000, lastModified: 1700000001000, fingerprint: sha('handbook-pdf') }
    ]
   })
  });
  assert.equal(syncRes.status, 200);
  const synced = await syncRes.json();
  assert.equal(synced.summary.added, 2);
  const banner = synced.files.find((f: any) => f.relativePath === 'photos/banner.png');
  assert.ok(banner);

  // Update local dimensions metadata via PATCH
  const metaRes = await fetch(origin + `/api/projects/${projectId}/files/${banner._id}`, {
   method: 'PATCH',
   headers,
   body: JSON.stringify({ meta: { width: 1200, height: 630 } })
  });
  assert.equal(metaRes.status, 200);
  assert.deepEqual((await metaRes.json()).meta, { width: 1200, height: 630 });

  // Create a file-pinned report with a screenshot via POST /api/reports
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const reportRes = await fetch(origin + '/api/reports', {
   method: 'POST',
   headers,
   body: JSON.stringify({
    projectId,
    title: 'Banner logo contrast',
    description: 'Increase contrast against the background.',
    screenshot: tinyPng,
    fileFeedback: { fileId: banner._id, pin: { x: 0.5, y: 0.25 } }
   })
  });
  assert.equal(reportRes.status, 201);
  const report = await reportRes.json();
  assert.equal(report.fileFeedback.fileId, banner._id);
  assert.equal(report.hasScreenshot, true);

  const comment = (clientMutationId: string) => fetch(origin + `/api/reports/${report._id}/comments`, {
   method: 'POST', headers, body: JSON.stringify({ body: 'Retry this', clientMutationId })
  });
  assert.equal((await comment('x'.repeat(201))).status, 400);
  const created = await comment('x'.repeat(200));
  assert.equal(created.status, 201);
  assert.deepEqual(await (await comment('x'.repeat(200))).json(), await created.json());

  // Update screenshot on file feedback via POST /api/reports/:id/screenshot
  const updateShotRes = await fetch(origin + `/api/reports/${report._id}/screenshot`, {
   method: 'POST',
   headers,
   body: JSON.stringify({ screenshot: tinyPng, screenshotPin: { x: 0.5, y: 0.25 } })
  });
  assert.equal(updateShotRes.status, 201);
  assert.equal((await updateShotRes.json()).version, 2);

  // SSR /folders renders the unified connected files summary and navigation
  const foldersHtml = await (await fetch(origin + `/folders?projectId=${projectId}`, { headers: { Cookie: headers.Cookie } })).text();
  assert.ok(foldersHtml.includes('Connected files'));
  assert.ok(foldersHtml.includes('SampleAssets'));

  // Legacy /folders?projectId=...&file=... redirects to the dedicated full-screen file viewer
  const legacyViewerRes = await fetch(origin + `/folders?projectId=${projectId}&file=${banner._id}`, {
   headers: { Cookie: headers.Cookie },
   redirect: 'manual'
  });
  assert.equal(legacyViewerRes.status, 302);
  assert.equal(legacyViewerRes.headers.get('location'), `/folders/view/${banner._id}`);

  // Dedicated full-screen extension-style file viewer renders file & feedback
  const viewerHtml = await (await fetch(origin + `/folders/view/${banner._id}`, { headers: { Cookie: headers.Cookie } })).text();
  assert.ok(viewerHtml.includes('banner.png'));
  assert.ok(viewerHtml.includes('Banner logo contrast'));

  // SSR /inbox/:id links straight back to the dedicated file viewer and shows the captured screenshot
  const inboxDetailHtml = await (await fetch(origin + `/inbox/${report._id}`, { headers: { Cookie: headers.Cookie } })).text();
  assert.ok(inboxDetailHtml.includes('Open in file viewer'));
  assert.ok(inboxDetailHtml.includes(`/folders/view/${banner._id}?pin=${report._id}`));
  assert.ok(inboxDetailHtml.includes('photos/banner.png'));
  assert.ok(inboxDetailHtml.includes('screenshot-preview'));

  // --- Per-proof multiple folder/file connections & unified summary ---

  // 1. Create a file-only proof (no website URLs required when title is given)
  const proofRes = await fetch(origin + '/api/proofs', {
   method: 'POST',
   headers,
   body: JSON.stringify({
    projectId,
    title: 'Autumn Print Campaign',
    pages: [],
    notes: 'Review local NAS folders and selected PDFs.'
   })
  });
  assert.equal(proofRes.status, 201);
  const proof = await proofRes.json();
  assert.equal(proof.title, 'Autumn Print Campaign');
  assert.deepEqual(proof.pages, []);
  await store.updateProof(auth.user, proof._id, { pages: [] });

  // 2. Attach TWO separate connections (a folder + picked files) to the same proof,
  //    both containing a file named "cover.png" (verifies per-connection path isolation).
  const connFolderRes = await fetch(origin + '/api/folder-connections', {
   method: 'POST',
   headers,
   body: JSON.stringify({ projectId, proofId: proof._id, label: 'Print Folder', kind: 'folder' })
  });
  assert.equal(connFolderRes.status, 201);
  const connFolder = await connFolderRes.json();

  const connFilesRes = await fetch(origin + '/api/folder-connections', {
   method: 'POST',
   headers,
   body: JSON.stringify({ projectId, proofId: proof._id, label: 'Selected PDFs', kind: 'files' })
  });
  assert.equal(connFilesRes.status, 201);
  const connFiles = await connFilesRes.json();

  const syncFolderRes = await fetch(origin + `/api/folder-connections/${connFolder._id}/sync`, {
   method: 'POST',
   headers,
   body: JSON.stringify({
    rootLabel: 'Print Folder',
    entries: [
     { relativePath: 'cover.png', mimeType: 'image/png', size: 8100, lastModified: 1700000100000, fingerprint: sha('print-cover-v1') },
     { relativePath: 'spreads/page2.png', mimeType: 'image/png', size: 9200, lastModified: 1700000101000, fingerprint: sha('spread-page2') }
    ]
   })
  });
  assert.equal(syncFolderRes.status, 200);
  const syncedFolder = await syncFolderRes.json();
  assert.equal(syncedFolder.summary.added, 2);

  const syncPickedRes = await fetch(origin + `/api/folder-connections/${connFiles._id}/sync`, {
   method: 'POST',
   headers,
   body: JSON.stringify({
    rootLabel: 'Selected PDFs',
    entries: [
     { relativePath: 'cover.png', mimeType: 'image/png', size: 6400, lastModified: 1700000200000, fingerprint: sha('digital-cover-v1') },
     { relativePath: 'brochure.pdf', mimeType: 'application/pdf', size: 22000, lastModified: 1700000201000, fingerprint: sha('brochure-pdf-v1') }
    ]
   })
  });
  assert.equal(syncPickedRes.status, 200);
  const syncedPicked = await syncPickedRes.json();
  assert.equal(syncedPicked.summary.added, 2);

  const staleSync = await fetch(origin + '/api/reports', {
   method: 'POST', headers: { ...headers, 'X-Feedback-Account': 'another-user:another-organization' },
   body: JSON.stringify({ projectId, title: 'Stale tab', page: 'https://example.test/', environment: 'files' })
  });
  assert.equal(staleSync.status, 409);

  // 3. Proof detail returns both connections and all 4 connected files
  const proofDetailRes = await fetch(origin + `/api/proofs/${proof._id}`, { headers });
  assert.equal(proofDetailRes.status, 200);
  const proofDetail = await proofDetailRes.json();
  assert.equal(proofDetail.connections.length, 2);
  assert.equal(proofDetail.connectedFiles.length, 4);
  const brochure = proofDetail.connectedFiles.find((f: any) => f.relativePath === 'brochure.pdf');
  assert.ok(brochure);
  assert.equal(brochure.proofId, proof._id);
  assert.equal(brochure.connectionId, connFiles._id);

  // 4. Pinning feedback on a proof-connected file auto-links to the proof and gates resolution
  const proofPinRes = await fetch(origin + '/api/reports', {
   method: 'POST',
   headers,
   body: JSON.stringify({
    projectId,
    title: 'Fix bleed margin on cover',
    description: 'Extend bleed by 3mm.',
    fileFeedback: { fileId: brochure._id, pin: { x: 0.2, y: 0.8, pageNumber: 2 } }
   })
  });
  assert.equal(proofPinRes.status, 201);
  const proofPin = await proofPinRes.json();
  assert.equal(proofPin.proofId, proof._id);
  assert.equal(proofPin.fileFeedback.proofId, proof._id);
  assert.equal(proofPin.fileFeedback.connectionId, connFiles._id);

  // Resolving proof is blocked while proof-file pin is open
  const blockedResolve = await fetch(origin + `/api/proofs/${proof._id}`, {
   method: 'PATCH',
   headers,
   body: JSON.stringify({ status: 'resolved' })
  });
  assert.equal(blockedResolve.status, 409);

  // Inbox detail for the proof pin deep-links directly into the dedicated file viewer
  const proofPinInboxHtml = await (await fetch(origin + `/inbox/${proofPin._id}`, { headers: { Cookie: headers.Cookie } })).text();
  assert.ok(proofPinInboxHtml.includes('Open in file viewer'));
  assert.ok(proofPinInboxHtml.includes(`/folders/view/${brochure._id}?pin=${proofPin._id}`));

  // Dedicated file viewer for proof file links back to the parent Proof
  const proofFileViewerHtml = await (await fetch(origin + `/folders/view/${brochure._id}?pin=${proofPin._id}`, { headers: { Cookie: headers.Cookie } })).text();
  assert.ok(proofFileViewerHtml.includes('brochure.pdf'));
  assert.ok(proofFileViewerHtml.includes('Fix bleed margin on cover'));
  assert.ok(proofFileViewerHtml.includes(`/proofs/${proof._id}`));

  // SSR /proofs/:id renders both connections and connected files in Pages & files linking to the viewer
  const proofPageHtml = await (await fetch(origin + `/proofs/${proof._id}`, { headers: { Cookie: headers.Cookie } })).text();
  assert.ok(proofPageHtml.includes('Print Folder'));
  assert.ok(proofPageHtml.includes('Selected PDFs'));
  assert.ok(proofPageHtml.includes('brochure.pdf'));
  assert.ok(proofPageHtml.includes(`/folders/view/${brochure._id}`));

  // 5. GET /api/folder-connections returns unified summary across all connections + legacy files
  const summaryRes = await fetch(origin + '/api/folder-connections', { headers });
  assert.equal(summaryRes.status, 200);
  const summaryData = await summaryRes.json();
  assert.equal(summaryData.connections.length, 2);
  assert.equal(summaryData.files.length, 6); // 2 legacy + 4 proof-connected
  const selectedPdfsSummary = summaryData.connections.find((c: any) => c._id === connFiles._id);
  assert.equal(selectedPdfsSummary.activeFileCount, 2);
  assert.equal(selectedPdfsSummary.openFeedbackCount, 1);
  assert.equal(selectedPdfsSummary.proofTitle, 'Autumn Print Campaign');

  // SSR /folders renders both proof connections in the unified overview
  const allFoldersHtml = await (await fetch(origin + '/folders', { headers: { Cookie: headers.Cookie } })).text();
  assert.ok(allFoldersHtml.includes('Print Folder'));
  assert.ok(allFoldersHtml.includes('Selected PDFs'));
  assert.ok(allFoldersHtml.includes('Autumn Print Campaign'));

  // 6. Deleting a connection removes unannotated files but preserves annotated files as deleted
  const delConnRes = await fetch(origin + `/api/folder-connections/${connFiles._id}`, {
   method: 'DELETE',
   headers
  });
  assert.equal(delConnRes.status, 200);
  const delConn = await delConnRes.json();
  assert.equal(delConn.removedFiles, 1); // cover.png had no pins
  const archived = await store.projectFileDetail(projectId, brochure._id);
  assert.equal(archived.file.connectionId, null);
  assert.equal(archived.file.revisions.at(-1)?.event, 'deleted');
  assert.equal(delConn.preservedAnnotatedFiles, 1); // brochure.pdf had 1 pin -> preserved!

  // Resolve the pin and verify the proof can now be resolved
  const resolvePinRes = await fetch(origin + `/api/reports/${proofPin._id}`, {
   method: 'PATCH',
   headers,
   body: JSON.stringify({ status: 'resolved' })
  });
  assert.equal(resolvePinRes.status, 200);
  const resolveProofRes = await fetch(origin + `/api/proofs/${proof._id}`, {
   method: 'PATCH',
   headers,
   body: JSON.stringify({ status: 'resolved' })
  });
  assert.equal(resolveProofRes.status, 200);

  // 7. Uploaded files open in the same unified viewer with spatial pins, screenshots, recapture, and external review pins
  const pngBytes = Buffer.from(
   'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
   'base64'
  );
  const pngDataUrl = 'data:image/png;base64,' + pngBytes.toString('base64');
  const minimalPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

  const uploadPdfRes = await fetch(
   origin + '/api/uploads?' + new URLSearchParams({ projectId, name: 'Jackhammer sump crock MVP.pdf' }),
   {
    method: 'POST',
    headers: { Origin: origin, Cookie: headers.Cookie, 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(minimalPdf)
   }
  );
  assert.equal(uploadPdfRes.status, 201);
  const uploadedPdf = await uploadPdfRes.json();

  // Attach uploaded PDF to a new proof with custom label
  const uploadProofRes = await fetch(origin + '/api/proofs', {
   method: 'POST',
   headers,
   body: JSON.stringify({
    projectId,
    title: 'Estimate Review',
    pages: [uploadedPdf.page],
    fileLabels: { [uploadedPdf.id]: 'Sump Estimate PDF' }
   })
  });
  assert.equal(uploadProofRes.status, 201);
  const uploadProof = await uploadProofRes.json();

  // Proof page links uploaded file directly to the unified viewer with proofId
  const uploadProofHtml = await (await fetch(origin + `/proofs/${uploadProof._id}`, { headers: { Cookie: headers.Cookie } })).text();
  assert.ok(uploadProofHtml.includes('Sump Estimate PDF'));
  assert.ok(uploadProofHtml.includes(`/files/${uploadedPdf.id}?proofId=${uploadProof._id}`));

  // Pin spatial feedback with screenshot on the uploaded PDF
  const uploadPinRes = await fetch(origin + '/api/reports', {
   method: 'POST',
   headers,
   body: JSON.stringify({
    projectId,
    proofId: uploadProof._id,
    title: 'Check estimate date',
    description: 'Confirm Dec 12 date on page 1.',
    environment: 'files',
    screenshot: pngDataUrl,
    screenshotPin: { x: 0.55, y: 0.42 },
    fileFeedback: {
     source: 'upload',
     fileId: uploadedPdf.id,
     pin: { x: 0.55, y: 0.42, pageNumber: 1 }
    }
   })
  });
  assert.equal(uploadPinRes.status, 201);
  const uploadPin = await uploadPinRes.json();
  assert.equal(uploadPin.proofId, uploadProof._id);
  assert.equal(uploadPin.page, uploadedPdf.page);
  assert.equal(uploadPin.fileFeedback.source, 'upload');
  assert.equal(uploadPin.fileFeedback.fileId, uploadedPdf.id);
  assert.equal(uploadPin.fileFeedback.pin.pageNumber, 1);
  assert.equal(uploadPin.feedbackNumber, 1);
  assert.equal(uploadPin.hasScreenshot, true);

  // Screenshot recapture works on uploaded file pins
  const recaptureRes = await fetch(origin + `/api/reports/${uploadPin._id}/screenshot`, {
   method: 'POST',
   headers,
   body: JSON.stringify({ screenshot: pngDataUrl, screenshotPin: { x: 0.55, y: 0.42 } })
  });
  assert.equal(recaptureRes.status, 201);

  // SSR /files/:id for workspace user renders unified viewer with pins, back link to proof, and open original link
  const uploadViewerHtml = await (await fetch(origin + `/files/${uploadedPdf.id}?proofId=${uploadProof._id}`, { headers: { Cookie: headers.Cookie } })).text();
  assert.ok(uploadViewerHtml.includes('Sump Estimate PDF'));
  assert.ok(uploadViewerHtml.includes('Check estimate date'));
  assert.ok(uploadViewerHtml.includes(`/proofs/${uploadProof._id}`));
  assert.ok(uploadViewerHtml.includes(`/files/${uploadedPdf.id}/content`));
  assert.ok(uploadViewerHtml.includes('Feedback tools'));
  assert.ok(uploadViewerHtml.includes('Drop pin'));
  assert.ok(uploadViewerHtml.includes('Hide comments'));
  assert.ok(uploadViewerHtml.includes('Light mode'));
  assert.ok(uploadViewerHtml.includes('Dark mode'));
  assert.ok(uploadViewerHtml.includes('aria-label="Breadcrumb"'));
  assert.ok(uploadViewerHtml.includes(uploadProof.title));
  assert.ok(uploadViewerHtml.indexOf('class="extension-brand') < uploadViewerHtml.indexOf('class="viewer-breadcrumb'));
  assert.ok(!uploadViewerHtml.includes('aria-label="PDF controls"'));

  // Inbox detail for uploaded file issue deep-links directly into /files/:id?pin=...
  const uploadInboxHtml = await (await fetch(origin + `/inbox/${uploadPin._id}`, { headers: { Cookie: headers.Cookie } })).text();
  assert.ok(uploadInboxHtml.includes('Open in file viewer'));
  assert.ok(uploadInboxHtml.includes(`/files/${uploadedPdf.id}?pin=${uploadPin._id}`));

  // External reviewer with review token can submit spatial pin + screenshot via POST /files/:id?review=...
  const reviewGuideRes = await fetch(origin + '/api/review-requests', {
   method: 'POST',
   headers,
   body: JSON.stringify({
    proofId: uploadProof._id,
    recipients: ['client@example.test']
   })
  });
  assert.equal(reviewGuideRes.status, 201);
  const reviewGuide = await reviewGuideRes.json();
  const reviewToken = new URL(reviewGuide.url).pathname.split('/').at(-1)!;

  // External reviewer GET renders the unified viewer WITHOUT leaking internal workspace pins
  const reviewerHtml = await (await fetch(origin + `/files/${uploadedPdf.id}?review=${reviewToken}&email=client@example.test`)).text();
  assert.ok(reviewerHtml.includes('Sump Estimate PDF'));
  assert.doesNotMatch(reviewerHtml, /Jackhammer/);
  const reviewedContent = await fetch(uploadedPdf.page + '/content?review=' + reviewToken);
  assert.equal(reviewedContent.headers.get('content-disposition'), "inline; filename*=UTF-8''Sump%20Estimate%20PDF");
  assert.ok(reviewerHtml.includes('Leave feedback'));
  assert.ok(!reviewerHtml.includes('Check estimate date'));

  // External reviewer submitting a dropped pin creates a linked issue on the proof (not a flat comment)
  const reviewerPinRes = await fetch(origin + `/files/${uploadedPdf.id}?review=${reviewToken}`, {
   method: 'POST',
   headers: { Origin: origin },
   body: new URLSearchParams({
    title: 'Client pin on page 2',
    description: 'Clarify sump crock placement',
    email: 'client@example.test',
    name: 'Client Reviewer',
    pin: JSON.stringify({ x: 0.3, y: 0.65, pageNumber: 2 }),
    screenshot: pngDataUrl
   })
  });
  assert.equal(reviewerPinRes.status, 200);
  const clientReport = await store.db.collection('reports').findOne({ title: 'Client pin on page 2' });
  assert.ok(clientReport);
  assert.equal(clientReport.proofId, uploadProof._id);
  assert.equal(clientReport.page, uploadedPdf.page);
  assert.equal(clientReport.feedbackNumber, 2);
  assert.equal(clientReport.fileFeedback.source, 'upload');
  assert.equal(clientReport.fileFeedback.fileId, uploadedPdf.id);
  assert.deepEqual(clientReport.fileFeedback.pin, { x: 0.3, y: 0.65, pageNumber: 2 });
  assert.equal(clientReport.hasScreenshot, true);

  // A differently named upload replaces one page, retaining its label, prior pins and bytes.
  assert.match(uploadProofHtml, /Add revision for Sump Estimate PDF/);
  assert.match(uploadViewerHtml, /Add revision for Sump Estimate PDF/);
  assert.doesNotMatch(reviewerHtml, /Add revision/);
  const revisionUrl = origin + '/api/proofs/' + uploadProof._id + '/file-revisions';
  const revise = (currentFileId: string, fileId: string, source = 'upload') => fetch(revisionUrl, {
   method: 'POST', headers, body: JSON.stringify({ currentFileId, fileId, source })
  });
  const upload = async (name: string) => {
   const response = await fetch(origin + '/api/uploads?' + new URLSearchParams({ projectId, name }), {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body: pngBytes
   });
   assert.equal(response.status, 201);
   return response.json();
  };
  const replacement = await upload('Estimate [v2].png');
  const choices = await (await fetch(revisionUrl + '?q=%5Bv2%5D', { headers })).json();
  assert.deepEqual(choices.map((file: any) => file.fileId), [replacement.id]);
  assert.ok(!('bytes' in choices[0]));
  assert.equal((await revise(uploadedPdf.id, uploadedPdf.id)).status, 409);
  assert.equal((await revise(uploadedPdf.id, brochure._id, 'local')).status, 404);
  const added = await revise(uploadedPdf.id, replacement.id);
  assert.equal(added.status, 201);
  assert.equal((await added.json()).number, 2);
  const proofAfterRevision = await store.proof(uploadProof._id);
  assert.deepEqual(proofAfterRevision.pages, [replacement.page]);
  assert.deepEqual(proofAfterRevision.fileLabels, { [replacement.id]: 'Sump Estimate PDF' });
  assert.deepEqual(proofAfterRevision.fileRevisions.map((rev: any) => rev.fileId), [uploadedPdf.id, replacement.id]);
  const oldContent = await fetch(uploadedPdf.page + '/content', { headers });
  assert.match(oldContent.headers.get('content-disposition') || '', /Jackhammer/);
  assert.deepEqual(Buffer.from(await oldContent.arrayBuffer()), minimalPdf);
  assert.equal((await fetch(uploadedPdf.page + '/content?review=' + reviewToken)).status, 410);
  const shared = await fetch(replacement.page + '/content?review=' + reviewToken);
  assert.equal(shared.headers.get('content-disposition'), "inline; filename*=UTF-8''Sump%20Estimate%20PDF");
  assert.deepEqual(Buffer.from(await shared.arrayBuffer()), pngBytes);
  const external = await (await fetch(replacement.page + '?review=' + reviewToken)).text();
  assert.match(external, /Revision 2/);
  assert.ok(!external.includes(replacement.name));
  assert.ok(!external.includes(uploadedPdf.id) && !external.includes('Add revision'));
  assert.doesNotMatch(external, /All comments|Check estimate date|Client pin on page 2/);
  await store.addComment(auth.user, uploadPin._id, 'The date is correct.');
  const viewer = async (url: string) => (await fetch(url + '?proofId=' + uploadProof._id, { headers })).text();
  const thread = (html: string, id: string) => {
   const card = html.split('data-report-id="' + id + '"')[1]?.split('</article>')[0];
   assert.ok(card, 'Missing feedback card for ' + id);
   return card;
  };
  const oldView = await viewer(uploadedPdf.page);
  assert.match(oldView, /Revision 1 of 2/);
  assert.match(oldView, /Check estimate date/);
  const newView = await viewer(replacement.page);
  assert.match(newView, /Revision 2 for Sump Estimate PDF/);
  assert.match(newView, /All comments/);
  assert.match(newView, /Current revision/);
  assert.match(thread(newView, uploadPin._id), /Check estimate date[\s\S]*Revision 1/);
  assert.match(thread(newView, String(clientReport._id)), /Revision 1/);
  assert.doesNotMatch(newView, /Banner logo contrast/);
  const pinV2 = await (await fetch(origin + '/api/reports', {
   method: 'POST', headers, body: JSON.stringify({
    projectId, proofId: uploadProof._id, title: 'New artwork pin',
    fileFeedback: { source: 'upload', fileId: replacement.id, revisionNumber: 99, pin: { x: 0.1, y: 0.2 } }
   })
  })).json();
  assert.equal(pinV2.fileFeedback.revisionNumber, 2);
  assert.equal(pinV2.fileFeedback.relativePath, 'Estimate [v2].png');
  assert.match(thread(await viewer(uploadedPdf.page), pinV2._id), /New artwork pin[\s\S]*Revision 2/);
  const originalIssue = await (await fetch(origin + '/inbox/' + uploadPin._id, { headers })).text();
  assert.match(originalIssue, /Revision 1 of 2/);
  const revisedProofHtml = await (await fetch(origin + '/proofs/' + uploadProof._id, { headers })).text();
  assert.match(revisedProofHtml, /3 open issues/);
  assert.match(revisedProofHtml, /Estimate \[v2\]\.png · Revision 2/);

  // Fold an existing file on the proof into the history, even if it has a separate filename.
  const existing = await upload('Estimate-final.png');
  const attach = await fetch(origin + '/api/proofs/' + uploadProof._id, {
   method: 'PATCH', headers, body: JSON.stringify({ pages: [existing.page, replacement.page] })
  });
  assert.equal(attach.status, 200);
  assert.equal((await revise(uploadedPdf.id, existing.id)).status, 409);
  assert.equal((await revise(replacement.id, existing.id)).status, 201);
  assert.deepEqual((await store.proof(uploadProof._id)).pages, [existing.page]);
  assert.equal((await revise(existing.id, uploadedPdf.id)).status, 409);

  // A connected revision remains local, including when it follows an upload.
  const localConnection = await (await fetch(origin + '/api/folder-connections', {
   method: 'POST', headers, body: JSON.stringify({
    projectId, proofId: uploadProof._id, label: 'New estimates', kind: 'files'
   })
  })).json();
  const localVersions = ['local-4.png', 'local-5.png'].map(relativePath => ({
   relativePath, size: 320, lastModified: 123, fingerprint: sha(relativePath)
  }));
  const sync = () => fetch(origin + '/api/folder-connections/' + localConnection._id + '/sync', {
   method: 'POST', headers, body: JSON.stringify({ entries: localVersions })
  });
  const [four, five] = (await (await sync()).json()).files;
  assert.equal((await revise(existing.id, four._id, 'local')).status, 201);
  const localPin = await store.createReport(auth.user, {
   title: 'Local drawing note', projectId, proofId: uploadProof._id,
   fileFeedback: { fileId: four._id, pin: { x: 0.2, y: 0.7 } }
  });
  assert.equal(localPin.fileFeedback?.revisionNumber, 1);
  const legacyNote = await store.createReport(auth.user, {
   title: 'Page-only note', environment: 'files', page: uploadedPdf.page, projectId, proofId: uploadProof._id
  });
  assert.deepEqual((await store.proof(uploadProof._id)).pages, []);
  assert.equal((await fetch(existing.page + '/content?review=' + reviewToken)).status, 410);
  assert.equal((await revise(four._id, five._id, 'local')).status, 201);
  assert.equal((await (await sync()).json()).summary.unchanged, 2);
  // Saved local handles can match the current revision with or without a session.
  // The guide itself never exposes the file path or the original connection.
  const guideHtml = async (cookie?: string) => (await fetch(reviewGuide.url, {
   headers: cookie ? { Cookie: cookie } : {}
  })).text();
  const memberGuide = await guideHtml(headers.Cookie);
  assert.ok(!memberGuide.includes('href="/folders/view/'));
  assert.ok(memberGuide.includes(sha(reviewToken+':'+five._id)));
  assert.doesNotMatch(memberGuide, /local-[45]\.png|brochure\.pdf/);
  assert.ok(!memberGuide.includes(four._id));
  const guestGuide = await guideHtml();
  assert.doesNotMatch(guestGuide, /local-[45]\.png|folders\/view|brochure\.pdf/);
  for(const secret of [five._id, localConnection._id, five.currentFingerprint, sha(reviewToken+':'+four._id)]) {
   assert.ok(!guestGuide.includes(secret));
  }
  const key=sha(reviewToken+':'+five._id);
  assert.ok(guestGuide.includes(key));
  const savedKey = connectionKey(store.organizationId, localConnection._id);
  assert.ok(guestGuide.includes(sha(reviewToken + ':' + savedKey)));
  assert.ok(guestGuide.includes(sha(reviewToken + ':' + savedKey + ':local-5.png')));
  assert.doesNotMatch(guestGuide, /Choose folder|Choose files|type="file"/);
  assert.ok(guestGuide.includes(sha(reviewToken+':'+five.currentFingerprint)));
  const submitLocal = (reviewKey=key,fingerprint=five.currentFingerprint,url=reviewGuide.url) => fetch(url, {
   method:'POST',headers:{Origin:origin,Accept:'application/json','x-sveltekit-action':'true'},
   body:new URLSearchParams({reviewKey,fingerprint,email:'client@example.test',title:'Local client note'})
  });
  for(const [reviewKey,fingerprint] of [
   [key,sha('wrong content')],[sha(reviewToken+':'+four._id),four.currentFingerprint],
   [sha(reviewToken+':'+brochure._id),brochure.currentFingerprint]
  ]){
   assert.equal((await (await submitLocal(reviewKey,fingerprint)).json()).status,410);
  }
  const localReply=await (await submitLocal()).json();
  assert.equal(localReply.type,'success');
  assert.doesNotMatch(localReply.data,/local-5\.png/);
  const localNote=await store.db.collection('proofComments').findOne({proofId:uploadProof._id,body:/Local client note/});
  assert.match(localNote?.body,/Revision 5 · local-5\.png/);
  const connectedOnly=await store.createReviewRequest(auth.user,{proofId:uploadProof._id,recipients:['local@example.test']});
  assert.equal(connectedOnly.connectedFiles,true);
  assert.equal(connectedOnly.filesOnly,true);
  assert.deepEqual(connectedOnly.pages,[]);
  await store.revokeInvitation(auth.user,connectedOnly.id);
  const revoked=await submitLocal(sha(connectedOnly.token+':'+five._id),five.currentFingerprint,origin+'/join/'+connectedOnly.token);
  assert.equal((await revoked.json()).status,410);
  const localView = await (await fetch(origin + '/folders/view/' + five._id, { headers })).text();
  assert.match(localView, /Revision 5 for local-5.png/);
  assert.match(thread(localView, String(localPin._id)), /Revision 4/);
  assert.match(thread(localView, String(legacyNote._id)), /Revision 1/);
  assert.match(thread(localView, pinV2._id), /Revision 2/);
  const detail = await store.projectFileById(five._id);
  const firstPin = detail.reports.find(r => String(r._id) === uploadPin._id);
  assert.equal(firstPin?.revisionFileId, uploadedPdf.id);
  assert.equal(firstPin?.commentCount, 1);
  // Connected files have their own local version number, separate from their place on the proof.
  const fromLocal = await fetch(origin + `/api/reports/${uploadPin._id}/screenshot`, {
   method: 'POST', headers, body: JSON.stringify({
    screenshot: pngDataUrl, screenshotSource: { proofId: uploadProof._id, fileId: five._id }
   })
  });
  assert.equal(fromLocal.status, 201);
  const saved = await fromLocal.json();
  assert.deepEqual(saved.screenshotSource, { fileId: five._id, revisionNumber: 5 });
  assert.equal(saved.screenshotPin, null);
  const updatedInbox = await (await fetch(origin + '/inbox/' + uploadPin._id, { headers })).text();
  assert.match(updatedInbox, /Revision 1 of 5/);
  assert.match(updatedInbox, /Revision 5 · /);
  const localProof = await (await fetch(origin + '/proofs/' + uploadProof._id, { headers })).text();
  assert.match(localProof, /Pages &amp; files \(1\)/);
  assert.ok(!localProof.includes('href="/folders/view/' + four._id + '"'));
  assert.ok(localProof.includes('href="/folders/view/' + five._id + '"'));
  const proofList = await (await fetch(origin + '/api/proofs', { headers })).json();
  const listEntry = proofList.find((item: any) => item._id === uploadProof._id);
  assert.equal(listEntry?.connectedFileCount, 1);
  const last = await upload('Final for client.png');
  assert.equal((await revise(five._id, last.id)).status, 201);
  const revisedProofList = await (await fetch(origin + '/api/proofs', { headers })).json();
  const afterUpload = revisedProofList.find((item: any) => item._id === uploadProof._id);
  assert.equal(afterUpload?.connectionCount, 0);
  assert.equal((await store.proofDetail(auth.user, uploadProof._id)).proof.connectionCount, 0);
  assert.equal((await fetch(last.page + '/content?review=' + reviewToken)).status, 200);
  assert.equal((await (await submitLocal()).json()).status,410);
  for (const html of [await guideHtml(), await guideHtml(headers.Cookie)]) {
   assert.ok(html.includes('/files/' + last.id + '?review=' + reviewToken));
   assert.doesNotMatch(html, /local-5\.png|folders\/view/);
  }
  assert.equal((await store.projectFileById(four._id)).history.length, 6);
  assert.match(thread(await viewer(last.page), String(localPin._id)), /Local drawing note[\s\S]*Revision 4/);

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
