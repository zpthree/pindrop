import type { Document } from 'mongodb';
import { Problem } from './policy.js';
import type { Store } from './store.js';
import type { Removal } from './storage-removals.js';

export type Kind = 'issue' | 'proof' | 'project' | 'organization' | 'unused';
export type Target = { kind: Kind; id: string };
export type Row = Target & {
 title: string; project: string; bytes: number; count: number; shared: number;
 createdAt: number; lastActivityAt: number;
};
export type FileEntry = Removal & { collection: Exclude<Removal['collection'], 'avatars'>; bytes: number; created?: Date; owners: Set<string>; projectId?: string };
export const owner = (kind: string, id: unknown) => kind + ':' + id;
const day = 86_400_000;
const idPattern = /^[a-f0-9]{24}$/;
export function targetOf(value: Record<string, unknown>): Target {
 const { kind, id } = value;
 if (kind !== 'issue' && kind !== 'proof' && kind !== 'project' && kind !== 'organization' && kind !== 'unused')
  throw new Problem(400, 'Choose a storage category.');
 if (typeof id !== 'string' || (kind === 'organization' || kind === 'unused' ? id !== '' : !idPattern.test(id)))
  throw new Problem(400, 'Invalid storage selection.');
 return { kind, id };
}

export function linkId(url: string) {
 const parsed = URL.parse(url);
 if (parsed?.origin !== new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin) return;
 return /^\/files\/([a-f0-9]{24})\/?$/.exec(parsed.pathname)?.[1];
}
const paths = /\/(api\/comment-images|files)\/([a-f0-9]{24})\b/gi;
const media = (field: string) => ({
 bytes: { $cond: [{ $eq: [{ $type: '$' + field }, 'binData'] }, { $binarySize: '$' + field }, '$' + field + '.size'] },
 key: '$' + field + '.r2Key'
});

// Build the reference graph from metadata only. Never load image payloads or
// list the bucket. A reused file has one entry even across multiple projects.
export async function inventory(store: Store) {
 const { db, scope } = store;
 const read = (name: string, projection: Document) => db.collection(name).aggregate([
  { $match: scope }, { $sort: { _id: 1 } }, { $project: projection }
 ]).toArray();
 const [projects, reports, proofs, comments, proofComments, guides, uploads, images, history, gridFiles, branding] = await Promise.all([
  read('projects', { name: 1, createdAt: 1, updatedAt: 1 }),
  read('reports', { projectId: 1, title: 1, page: 1, description: 1, proofId: 1, fileFeedback: 1, videos: 1,
   createdAt: 1, updatedAt: 1, screenshotSource: 1, screenshotVersion: 1, ...media('screenshot') }),
  read('proofs', { projectId: 1, title: 1, notes: 1, pages: 1, fileLabels: 1, fileRevisions: 1, stateVersion: 1, createdAt: 1, updatedAt: 1 }),
  read('comments', { reportId: 1, body: 1, revision: 1 }),
  read('proofComments', { proofId: 1, body: 1, revision: 1 }),
  read('invitations', { projectId: 1, proofId: 1, reviewPages: 1, fileLabels: 1, reviewNotes: 1 }),
  read('uploads', { projectId: 1, createdAt: 1, size: 1, gridfsId: 1, retiredGridfsId: 1, ...media('bytes') }),
  read('commentImages', { createdAt: 1, ...media('bytes') }),
  read('screenshotHistory', { reportId: 1, screenshotSource: 1, ...media('screenshot') }),
  db.collection('uploadFiles.files').find({ 'metadata.organizationId': store.organizationId },
   { projection: { uploadDate: 1, length: 1 } }).sort({ _id: 1 }).toArray(),
  db.collection('settings').aggregate([{ $match: { _id: store.brandingId } },
   { $project: { logo: media('logo.bytes'), favicon: media('favicon.bytes') } }]).next()
 ]);
 const files: FileEntry[] = [];
 const rows = new Map<string, Row>();
 const parent = new Map<string, string>();
 const names = new Map(projects.map(p => [String(p._id), p.name]));
 function projectActivity(projectId: string, time: number) {
  const project = rows.get(owner('project', projectId));
  if (project) project.lastActivityAt = Math.max(project.lastActivityAt, time);
 }
 function row(kind: Kind, title: string, doc?: Document) {
  const id = doc ? String(doc._id) : '';
  const projectId = doc?.projectId;
  const createdAt = doc ? +(doc.createdAt ?? doc._id.getTimestamp()) : 0;
  const lastActivityAt = Math.max(createdAt, +(doc?.updatedAt ?? 0));
  const token = owner(kind, id);
  rows.set(token, { kind, id, title, project: names.get(projectId) ?? '', createdAt, lastActivityAt, bytes: 0, count: 0, shared: 0 });
  if (projectId) {
   parent.set(token, owner('project', projectId));
   projectActivity(projectId, lastActivityAt);
  }
  return token;
 }
 const all = row('organization', 'Organization');
 const unused = row('unused', 'Unused files');
 for (const p of projects) row('project', p.name, p);
 for (const upload of uploads) projectActivity(upload.projectId, +(upload.createdAt ?? 0));
 function add(collection: FileEntry['collection'], doc: Document, field: string, ref?: string) {
  const grid = doc.gridfsId ?? doc.retiredGridfsId;
  const file: FileEntry = { collection, source: String(doc._id), field, bytes: doc.bytes ?? doc.size ?? 0,
   projectId: doc.projectId, created: doc.createdAt, key: doc.key, grid: grid && String(grid), owners: new Set(ref ? [ref] : []) };
  files.push(file);
  return file;
 }
 const byUpload = new Map(uploads.map(doc => [String(doc._id), add('uploads', doc, 'bytes')]));
 const linkedGrids = new Set(files.map(f => f.grid));
 for (const grid of gridFiles) {
  if (!linkedGrids.has(String(grid._id))) add('uploads', {
   _id: grid._id, gridfsId: grid._id, bytes: grid.length, createdAt: grid.uploadDate
  }, 'bytes');
 }
 const byImage = new Map(images.map(doc => [String(doc._id), add('commentImages', doc, 'bytes')]));
 function textRefs(body: string | undefined, ref: string) {
  if (!body) return;
  for (const [, path, id] of body.matchAll(paths))
   (path === 'files' ? byUpload : byImage).get(id.toLowerCase())?.owners.add(ref);
 }
 for (const doc of reports) {
  const ref = row('issue', doc.title, doc);
  if (doc.bytes != null) add('reports', doc, 'screenshot', ref);
  for (const id of [doc.fileFeedback?.fileId, doc.screenshotSource?.fileId, linkId(doc.page), ...(doc.videos ?? []).map((v: { fileId?: string }) => v?.fileId)])
   byUpload.get(id)?.owners.add(ref);
  textRefs(doc.description, ref);
 }
 for (const doc of history) {
  const ref = owner('issue', doc.reportId);
  add('screenshotHistory', doc, 'screenshot', ref);
  byUpload.get(doc.screenshotSource?.fileId)?.owners.add(ref);
 }
 for (const doc of proofs) {
  const ref = row('proof', doc.title, doc);
  for (const revision of doc.fileRevisions ?? []) byUpload.get(revision.fileId)?.owners.add(ref);
  textRefs(doc.notes, ref);
 }
 for (const doc of [...proofs, ...guides]) {
  const ref = doc.reviewPages ? (doc.proofId ? owner('proof', doc.proofId) : owner('project', doc.projectId)) : owner('proof', doc._id);
  for (const url of doc.pages ?? doc.reviewPages ?? []) byUpload.get(linkId(url) ?? '')?.owners.add(ref);
  for (const id of Object.keys(doc.fileLabels ?? {})) byUpload.get(id)?.owners.add(ref);
  textRefs(doc.reviewNotes, ref);
 }
 for (const doc of comments) textRefs(doc.body, owner('issue', doc.reportId));
 for (const doc of proofComments) textRefs(doc.body, owner('proof', doc.proofId));
 for (const kind of ['logo', 'favicon']) {
  if (branding?.[kind]?.bytes != null) add('settings', { ...branding[kind], _id: store.brandingId }, kind + '.bytes', all);
 }

 const eligible = new Map<string, FileEntry[]>();
 const shared = new Map<string, FileEntry[]>();
 const cutoff = Date.now() - day;
 for (const file of files) {
  const refs = [...file.owners];
  const parents = new Set(refs.map(ref => parent.get(ref) ?? ref));
  if (file.projectId) parents.add(owner('project', file.projectId));
  const targets = new Set([all, ...refs, ...parents]);
  // A freshly uploaded file may still be in a comment or proof composer.
  if (!refs.length && file.created && +file.created < cutoff) targets.add(unused);
  for (const token of targets) {
   const item = rows.get(token);
   if (!item) continue;
   if ((item.kind === 'project' && parents.size > 1) ||
       ((item.kind === 'issue' || item.kind === 'proof') && (refs.length > 1 || parents.size > 1))) {
    if (!shared.has(token)) shared.set(token, []);
    shared.get(token)!.push(file);
    item.shared++;
    continue;
   }
   item.count++;
   item.bytes += file.bytes;
   if (!eligible.has(token)) eligible.set(token, []);
   eligible.get(token)!.push(file);
  }
 }
 return { projects, reports, proofs, comments, proofComments, guides, rows, eligible, shared };
}
export type Inventory = Awaited<ReturnType<typeof inventory>>;

export async function storageList(store: Store, params: URLSearchParams) {
 const kind = params.get('kind');
 if (kind !== 'issue' && kind !== 'proof' && kind !== 'project') throw new Problem(400, 'Invalid category.');
 const sort = params.get('sort') ?? 'size';
 const direction = params.get('direction') ?? 'desc';
 if (sort !== 'size' && sort !== 'created' && sort !== 'activity') throw new Problem(400, 'Invalid sort field.');
 if (direction !== 'asc' && direction !== 'desc') throw new Problem(400, 'Invalid sort direction.');
 const field = sort === 'size' ? 'bytes' : sort === 'created' ? 'createdAt' : 'lastActivityAt';
 const order = direction === 'asc' ? 1 : -1;
 const query = (params.get('q') ?? '').trim().toLowerCase();
 const page = Number(params.get('page') ?? 1);
 if (!Number.isSafeInteger(page) || page < 1 || query.length > 200) throw new Problem(400, 'Invalid search.');
 const [{ rows }, pending] = await Promise.all([inventory(store), store.db.collection('storageRemovals').countDocuments(store.scope)]);
 const items = [...rows.values()].filter(r => r.kind === kind && (r.title + ' ' + r.project).toLowerCase().includes(query))
  .sort((a, b) => order * (a[field] - b[field]) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
 return { pending, items: items.slice((page - 1) * 10, page * 10), total: items.length, unused: rows.get('unused:')! };
}
