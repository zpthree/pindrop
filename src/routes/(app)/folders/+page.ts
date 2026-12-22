import { redirect } from '@sveltejs/kit';
import { loadApi } from '#lib/app/api.ts';
import { fileViewerUrl } from '#lib/file-feedback.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, url, parent, depends }) => {
 depends('app:folders', 'app:workspace');
 const fileId = url.searchParams.get('file') || '';
 const pinId = url.searchParams.get('pin') || '';
 if (fileId && /^[a-f0-9]{24}$/.test(fileId)) {
  throw redirect(302, fileViewerUrl(fileId, { pinId: pinId || undefined }));
 }

 const { projects, users } = await parent();
 const requestedProject = url.searchParams.get('projectId') || '';
 const validProject = projects.find((p: Record<string, any>) => p._id === requestedProject);
 const initialProjectId = validProject ? validProject._id : '';
 const initialProofId = url.searchParams.get('proofId') || '';
 const initialConnectionId = url.searchParams.get('connectionId') || '';

 const [listing, proofs] = await Promise.all([
  loadApi(fetch, 'folder-connections', url),
  loadApi(fetch, 'proofs', url).catch(() => [])
 ]);
 const connections = (listing.connections || []) as Record<string, any>[];
 const files = (listing.files || []) as Record<string, any>[];

 return {
  connections,
  files,
  proofs: Array.isArray(proofs) ? proofs : [],
  initialProjectId,
  initialProofId,
  initialConnectionId,
  users
 };
};
