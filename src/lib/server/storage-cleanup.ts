import { createHash } from 'node:crypto';
import { ObjectId, type Document } from 'mongodb';
import { loadBillingAdapter } from './billing-adapter.js';
import { ORIGINAL_ORG } from './organizations.js';
import { Problem } from './policy.js';
import { recountStorage } from './storage.js';
import { inventory, linkId, owner, targetOf, type Inventory, type Target } from './storage-inventory.js';
import { withContentLock } from './storage-lock.js';
import { drainRemovals, stageRemovals } from './storage-removals.js';
import { abortSessionsForScope } from './chunked-uploads.js';
import type { Store, User } from './store.js';

function select(index: Inventory, target: Target) {
 const token = owner(target.kind, target.id);
 const row = index.rows.get(token);
 if (!row) throw new Problem(404, 'This item no longer exists.');
 const all = target.kind === 'organization';
 const projects = index.projects.filter(p => all || owner('project', p._id) === token);
 const included = (kind: string, doc: Document) => all || owner(kind, doc._id) === token || owner('project', doc.projectId) === token;
 const reports = index.reports.filter(doc => included('issue', doc));
 const proofs = index.proofs.filter(doc => included('proof', doc));
 const reportIds = new Set(reports.map(doc => String(doc._id)));
 const proofIds = new Set(proofs.map(doc => String(doc._id)));
 const comments = index.comments.filter(doc => all || reportIds.has(doc.reportId));
 const proofComments = index.proofComments.filter(doc => all || proofIds.has(doc.proofId));
 const guides = index.guides.filter(doc => all || proofIds.has(doc.proofId) || owner('project', doc.projectId) === token);
 const files = index.eligible.get(token) ?? [];
 return { row, files, shared: index.shared.get(token) ?? [], projects, reports, proofs, comments, proofComments, guides, reportIds, proofIds };
}
type Selection = ReturnType<typeof select>;

async function plan(store: Store, user: User, body: Record<string, unknown>) {
 const target = targetOf(body);
 const { mode } = body;
 if (mode !== 'assets' && mode !== 'delete' || target.kind === 'unused' && mode !== 'assets')
  throw new Problem(400, 'Invalid cleanup action.');
 const team = await store.organizations.team(store.organizationId);
 if (body.organizationId !== team._id || !team.members.some(m => m.email === user.email && !m.expiresAt && m.role === 'admin'))
  throw new Problem(403, 'Organization admin required.');
 const orgDelete = target.kind === 'organization' && mode === 'delete';
 const admin = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
 if (orgDelete && team._id === ORIGINAL_ORG && admin && admin !== user.email)
  throw new Problem(403, 'Only the site owner can delete the original workspace.');
 const selection = select(await inventory(store), target);
 const { row, projects, reports, proofs, comments, proofComments, guides, files } = selection;
 const title = target.kind === 'organization' ? team.name : row.title;
 const token = createHash('sha256').update(JSON.stringify([
  team._id, user._id, target, mode, title, orgDelete && team.members, projects, reports, proofs, comments, proofComments, guides,
  [...files, ...selection.shared].map(({ owners, ...file }) => [file, [...owners]])
 ])).digest('hex');
 const groups = { 'Uploaded files': 0, 'Comment images': 0, 'Screenshots': 0, 'Earlier versions': 0, 'Branding images': 0 };
 const labels = { uploads: 'Uploaded files', commentImages: 'Comment images', reports: 'Screenshots',
  screenshotHistory: 'Earlier versions', settings: 'Branding images' } as const;
 for (const file of files) groups[labels[file.collection]]++;
 const preview = { ...row, title, mode, token, groups, projects: projects.length, issues: reports.length, proofs: proofs.length,
  comments: comments.length + proofComments.length, members: orgDelete ? team.members.length : 0,
  confirmation: orgDelete ? title : mode === 'delete' || target.kind === 'organization' ? 'DELETE' : '' };
 return { preview, selection, orgDelete };
}
export type CleanupPreview = Awaited<ReturnType<typeof plan>>['preview'];

export async function previewCleanup(store: Store, user: User, body: Record<string, unknown>) {
 return (await plan(store, user, body)).preview;
}

// Keep the surrounding prose readable and remove the embedded resource itself.
function stripLinks(text: string, removed: Set<string>) {
 return text.replace(/!?\[[^\]\n]*\]\((?:https?:\/\/[^/\s)]+)?\/(?:api\/comment-images|files)\/([a-f0-9]{24})[^)\n]*\)|(?:https?:\/\/[^/\s)]+)?\/(?:api\/comment-images|files)\/([a-f0-9]{24})\b/gi,
  (link, image, raw) => removed.has((image || raw).toLowerCase()) ? '[Attachment removed]' : link);
}

async function detach(store: Store, selection: Selection) {
 const { scope, db } = store;
 const { files, reports, comments, proofComments, proofs, guides } = selection;
 const removed = new Set([...files, ...selection.shared].filter(f => f.collection === 'commentImages' || f.collection === 'uploads').map(f => f.source));
 const screenshots = new Set(files.filter(f => f.collection === 'reports').map(f => f.source));
 const clean = (text: string) => removed.size && text ? stripLinks(text, removed) : text;
 for (const [collection, docs] of [['comments', comments], ['proofComments', proofComments]] as const) {
  for (const doc of docs) {
   const body = clean(doc.body);
   if (body === doc.body) continue;
   await db.collection(collection).updateOne({ ...scope, _id: doc._id, body: doc.body }, { $set: { body }, $inc: { revision: 1 } });
   if (collection === 'comments') await db.collection('notifications').updateMany(
    { ...scope, commentId: String(doc._id) }, { $set: { commentBody: body } });
  }
 }
 for (const report of reports) {
  const set: Document = {}, unset: Document = {};
  if (screenshots.has(String(report._id))) {
   set.hasScreenshot = false;
   for (const field of ['screenshot','screenshotVersion','screenshotPin','screenshotSource','screenshotCreatedAt','screenshotAuthorId','screenshotExternalId','pdfPin'])
    unset[field] = '';
  }
  if (removed.has(report.fileFeedback?.fileId) || removed.has(linkId(report.page) ?? '')) {
   // Keep a unique, valid location for API clients without linking to a missing file.
   set.fileRemoved = true;
   set.page = new URL('/issues/' + report._id, process.env.APP_ORIGIN || 'http://localhost:5173').href;
   unset.fileFeedback = '';
   unset.pin = '';
  }
  if (Array.isArray(report.videos) && report.videos.some((v: { fileId?: string }) => removed.has(v?.fileId ?? ''))) {
   set.videos = report.videos.filter((v: { fileId?: string }) => !removed.has(v?.fileId ?? ''));
  }
  if (clean(report.description) !== report.description) set.description = clean(report.description);
  if (Object.keys(set).length) await db.collection('reports').updateOne({ ...scope, _id: report._id },
   { $set: set, $unset: unset, $inc: { stateVersion: 1 } });
 }
 if (!removed.size) return;
 for (const [collection, docs, field, note] of [
  ['proofs', proofs, 'pages', 'notes'], ['invitations', guides, 'reviewPages', 'reviewNotes']
 ] as const) {
  for (const doc of docs) {
   if (!doc[field]) continue;
   const pages = doc[field].filter((url: string) => !removed.has(linkId(url) ?? ''));
   const labels = Object.fromEntries(Object.entries(doc.fileLabels ?? {}).filter(([id]) => !removed.has(id)));
   const revisions = doc.fileRevisions?.filter((r: Document) => !removed.has(r.fileId));
   if (pages.length === doc[field].length && revisions?.length === doc.fileRevisions?.length &&
       Object.keys(labels).length === Object.keys(doc.fileLabels ?? {}).length && clean(doc[note]) === doc[note]) continue;
   const set: Document = { [field]: pages, fileLabels: labels };
   if (doc[note]) set[note] = clean(doc[note]);
   if (revisions) set.fileRevisions = revisions;
   if (collection === 'invitations') {
    set.filesOnly = pages.length === Object.keys(labels).length;
    if (!pages.length) set.revokedAt = new Date();
   }
   await db.collection(collection).updateOne({ ...scope, _id: doc._id },
    { $set: set, ...(collection === 'proofs' ? { $inc: { stateVersion: 1 } } : {}) });
  }
 }
}

async function deleteRecords(store: Store, selection: Selection) {
 const { db, scope, organizationId } = store;
 const { row, reportIds, proofIds, projects } = selection;
 const all = row.kind === 'organization';
 const projectIds = projects.map(doc => String(doc._id));
 const within = (query: Document) => all ? scope : { ...scope, ...query };
 const erase = async (name: string, query: Document) => db.collection(name).deleteMany(within(query));
 const report = { reportId: { $in: [...reportIds] } };
 const proof = { proofId: { $in: [...proofIds] } };
 const project = { projectId: { $in: projectIds } };
 const guides = { $or: [proof, project] };
 const invitations = await db.collection('invitations').distinct('_id', within(guides));
 await db.collection('extensionCodes').deleteMany({ invitationId: { $in: invitations } });
 await erase('invitations', guides);
 await erase('devices', project);
 if (projectIds.length || all) {
  const view = 'feedbackViews.' + organizationId;
  await db.collection('users').updateMany(all ? { [view]: { $exists: true } } : { [view + '.projectId']: project.projectId },
   { $unset: { [all ? view : view + '.projectId']: '' } });
  const keys = await db.collection('apiKeys').distinct('_id', within(project));
  await db.collection('mcpGrants').deleteMany({ keyId: { $in: keys } });
  await erase('apiKeys', project);
  await erase('videoUploadTokens', project);
  await abortSessionsForScope(db, within(project));
 }
 if (row.kind === 'proof') {
  await db.collection('reports').updateMany({ ...scope, proofId: row.id }, { $set: { proofId: null }, $inc: { stateVersion: 1 } });
 }
 for (const collection of ['notifications', 'comments', 'reportActivity', 'screenshotHistory']) await erase(collection, report);
 if (reportIds.size || all) await erase('videoUploadTokens', all ? {} : { issueId: { $in: [...reportIds] } });
 if (reportIds.size || all) await erase('videoAttachClaims', all ? {} : { reportId: { $in: [...reportIds] } });
 for (const collection of ['proofComments', 'proofActivity']) await erase(collection, proof);
 for (const [collection, docs] of [['reports', selection.reports], ['proofs', selection.proofs], ['projects', projects]] as const)
  await erase(collection, { _id: { $in: docs.map(doc => doc._id) } });
 if (!all) return;
 for (const collection of ['contacts', 'sessions', 'pairings']) await erase(collection, {});
 const byId = (name: string) => db.collection<{ _id: string }>(name);
 await byId('settings').deleteOne({ _id: store.brandingId });
 await byId('counters').deleteOne({ _id: 'proof:' + organizationId });
 await byId('organizationStorage').deleteOne({ _id: organizationId });
 // Prevent the one-time legacy roster import from running again on restart.
 if (organizationId === ORIGINAL_ORG) await byId('settings').updateOne({ _id: 'originalOrganizationDeleted' },
  { $set: { deletedAt: new Date() } }, { upsert: true });
 await byId('organizations').deleteOne({ _id: organizationId });
}

async function verifyBilling(store: Store, user: User) {
 const adapter = await loadBillingAdapter();
 if (!adapter.requiresSubscription(store.organizationId)) return;
 const { billing, notice } = await adapter.loadBillingPage(store.db, {
  organizationId: store.organizationId, userId: String(user._id), role: 'admin', checkout: null, refresh: true,
  rateLimit: () => store.rate('billing-sync:' + user._id, 10, 60_000)
 });
 if (notice || !billing.configured || !['none', 'canceled', 'incomplete_expired'].includes(billing.status))
  throw new Problem(409, 'Check Billing first. You can delete this organization once its subscription has ended.');
}

export async function applyCleanup(store: Store, user: User, body: Record<string, unknown>) {
 const { db, scope } = store;
 const result = await withContentLock(store, true, async () => {
  const { preview, selection, orgDelete } = await plan(store, user, body);
  if (body.token !== preview.token) throw new Problem(409, 'Storage changed. Preview the cleanup again.');
  if (preview.confirmation && body.confirmation !== preview.confirmation) throw new Problem(400, 'Confirmation does not match.');
  if (orgDelete) await verifyBilling(store, user);
  const ids = await stageRemovals(db, store.organizationId, selection.files);
  try {
   if (preview.mode === 'assets') await detach(store, selection);
   for (const collection of ['screenshotHistory', 'commentImages', 'uploads'] as const) {
    const selected = selection.files.filter(f => f.collection === collection).map(f => new ObjectId(f.source));
    if (selected.length) await db.collection(collection).deleteMany({ ...scope, _id: { $in: selected } });
   }
   // Remove GridFS headers before recounting. The durable worker removes chunks.
   const grids = selection.files.flatMap(f => f.grid ? [new ObjectId(f.grid)] : []);
   if (grids.length) await db.collection('uploadFiles.files').deleteMany({
    _id: { $in: grids }, 'metadata.organizationId': store.organizationId
   });
   if (preview.kind === 'organization' && !orgDelete) await db.collection<{ _id: string }>('settings')
    .updateOne({ _id: store.brandingId }, { $unset: { logo: '', favicon: '' } });
   if (preview.mode === 'delete') await deleteRecords(store, selection);
  } finally {
   if (!orgDelete || await db.collection<{ _id: string }>('organizations').findOne({ _id: store.organizationId }))
    await recountStorage(store);
  }
  if (ids.length) await db.collection('storageRemovals').updateMany({ _id: { $in: ids } }, { $set: { due: new Date() } });
  return { preview, orgDelete, ids };
 });
 // Bound request latency even when object storage is temporarily unavailable.
 if (result.ids.length) await Promise.race([
  drainRemovals(db, result.ids).catch(() => {}),
  new Promise<void>(resolve => setTimeout(resolve, 1000).unref())
 ]);
 const pending = result.ids.length ? await db.collection('storageRemovals').countDocuments({ _id: { $in: result.ids } }) : 0;
 return { count: result.preview.count, bytes: result.preview.bytes, organizationDeleted: result.orgDelete, pending };
}
