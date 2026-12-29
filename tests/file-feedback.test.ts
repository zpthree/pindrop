import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { spawn } from 'node:child_process';
import { Store } from '../src/lib/server/store.js';
import { filePinInput } from '../src/lib/server/policy.js';
import { fileViewerUrl } from '../src/lib/file-feedback.js';
import { classifyFile, inferMimeType } from '../src/lib/files/registry.js';
import { reportRecordFor } from '../src/lib/files/viewer/threads.js';
import { loginDestination } from '../src/lib/app/api.js';

test('viewer details yield to a strictly newer report but survive an equal or older refresh', () => {
 const detailed = { _id: 'r', updatedAt: '2026-01-01T00:00:00.000Z', status: 'open', description: 'Full text' };
 const cache = { r: { report: detailed } };
 const refreshed = { _id: 'r', updatedAt: '2026-01-01T00:00:00.001Z', status: 'resolved' };
 assert.equal(reportRecordFor(refreshed, cache), refreshed);
 assert.equal(reportRecordFor({ ...refreshed, updatedAt: detailed.updatedAt }, cache), detailed);
 assert.equal(reportRecordFor({ ...refreshed, updatedAt: '2025-12-31T23:59:59Z' }, cache), detailed);
 assert.equal(reportRecordFor(refreshed, {}), refreshed);
});

test('file viewer URLs, media classification, and normalized pin validation', () => {
 assert.equal(fileViewerUrl('b'.repeat(24), { pinId: 'c'.repeat(24) }), `/files/${'b'.repeat(24)}?pin=${'c'.repeat(24)}`);
 assert.equal(fileViewerUrl('b'.repeat(24), { source: 'upload', pinId: 'c'.repeat(24), proofId: 'd'.repeat(24) }), `/files/${'b'.repeat(24)}?pin=${'c'.repeat(24)}&proofId=${'d'.repeat(24)}`);
 assert.equal(loginDestination('/files/' + 'a'.repeat(24)), '/files/' + 'a'.repeat(24));
 assert.equal(loginDestination('/folders?projectId=' + 'a'.repeat(24)), '/issues');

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

test('HTTP and SSR routes serve uploaded file viewer, spatial pins, revisions, and external reviews', async () => {
 const origin = 'http://localhost:5297';
 const pepper = 'synthetic-folder-http-test-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('file_feedback_http_test'));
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
    MONGODB_DATABASE: 'file_feedback_http_test'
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

  // Removed local-folder endpoints return 404
  assert.equal((await fetch(origin + '/api/folder-connections', { headers })).status, 404);
  assert.equal((await fetch(origin + `/api/projects/${projectId}/files/sync`, { method: 'POST', headers, body: '{}' })).status, 404);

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

  // Mismatched X-Feedback-Account header is rejected
  const wrongAccount = await fetch(origin + '/api/reports', {
   method: 'POST',
   headers: { ...headers, 'X-Feedback-Account': 'another-user:another-organization' },
   body: JSON.stringify({ projectId, title: 'Wrong account', fileFeedback: { source: 'upload', fileId: uploadedPdf.id } })
  });
  assert.equal(wrongAccount.status, 409);

  // Non-upload fileFeedback source is rejected
  const badSource = await fetch(origin + '/api/reports', {
   method: 'POST',
   headers,
   body: JSON.stringify({ projectId, title: 'Local source rejected', fileFeedback: { source: 'local', fileId: uploadedPdf.id } })
  });
  assert.equal(badSource.status, 400);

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

  // Pin spatial feedback with screenshot and clientMutationId idempotency on the uploaded PDF
  const pinPayload = {
   projectId,
   proofId: uploadProof._id,
   title: 'Check estimate date',
   description: 'Confirm Dec 12 date on page 1.',
   environment: 'files',
   clientMutationId: 'viewer:report:pin-1',
   screenshot: pngDataUrl,
   screenshotPin: { x: 0.55, y: 0.42 },
   fileFeedback: {
    source: 'upload',
    fileId: uploadedPdf.id,
    pin: { x: 0.55, y: 0.42, pageNumber: 1 }
   }
  };
  const uploadPinRes = await fetch(origin + '/api/reports', {
   method: 'POST',
   headers,
   body: JSON.stringify(pinPayload)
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
  assert.equal(uploadPin.clientMutationId, undefined);

  // Retrying the same clientMutationId returns the existing report without creating a duplicate
  const retryPinRes = await fetch(origin + '/api/reports', {
   method: 'POST',
   headers,
   body: JSON.stringify(pinPayload)
  });
  assert.equal(retryPinRes.status, 201);
  assert.equal((await retryPinRes.json())._id, uploadPin._id);

  // Comment idempotency via clientMutationId
  const comment = (clientMutationId: string) => fetch(origin + `/api/reports/${uploadPin._id}/comments`, {
   method: 'POST', headers, body: JSON.stringify({ body: 'The date is correct.', clientMutationId })
  });
  assert.equal((await comment('x'.repeat(201))).status, 400);
  const createdComment = await comment('x'.repeat(200));
  assert.equal(createdComment.status, 201);
  assert.deepEqual(await (await comment('x'.repeat(200))).json(), await createdComment.json());

  // Screenshot recapture works on uploaded file pins
  const recaptureRes = await fetch(origin + `/api/reports/${uploadPin._id}/screenshot`, {
   method: 'POST',
   headers,
   body: JSON.stringify({ screenshot: pngDataUrl, screenshotPin: { x: 0.55, y: 0.42 } })
  });
  assert.equal(recaptureRes.status, 201);
  assert.equal((await recaptureRes.json()).version, 2);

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
  const uploadInboxHtml = await (await fetch(origin + `/issues/${uploadPin._id}`, { headers: { Cookie: headers.Cookie } })).text();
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
  assert.equal((await revise(uploadedPdf.id, replacement.id, 'local')).status, 400);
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
  const pinV2 = await (await fetch(origin + '/api/reports', {
   method: 'POST', headers, body: JSON.stringify({
    projectId, proofId: uploadProof._id, title: 'New artwork pin',
    fileFeedback: { source: 'upload', fileId: replacement.id, revisionNumber: 99, pin: { x: 0.1, y: 0.2 } }
   })
  })).json();
  assert.equal(pinV2.fileFeedback.revisionNumber, 2);
  assert.equal(pinV2.fileFeedback.relativePath, 'Estimate [v2].png');
  assert.match(thread(await viewer(uploadedPdf.page), pinV2._id), /New artwork pin[\s\S]*Revision 2/);
  const originalIssue = await (await fetch(origin + '/issues/' + uploadPin._id, { headers })).text();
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

  // Screenshot capture from a newer upload revision records screenshotSource and omits the original pin marker
  const fromRevision = await fetch(origin + `/api/reports/${uploadPin._id}/screenshot`, {
   method: 'POST', headers, body: JSON.stringify({
    screenshot: pngDataUrl, screenshotSource: { proofId: uploadProof._id, fileId: existing.id }
   })
  });
  assert.equal(fromRevision.status, 201);
  const saved = await fromRevision.json();
  assert.deepEqual(saved.screenshotSource, { fileId: existing.id, revisionNumber: 3 });
  assert.equal(saved.screenshotPin, null);
  const updatedInbox = await (await fetch(origin + '/issues/' + uploadPin._id, { headers })).text();
  assert.match(updatedInbox, /Revision 1 of 3/);
  assert.match(updatedInbox, /Revision 3 · /);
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
