import { loadApi, withPeople } from '#lib/app/api.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, params, url, depends, parent }) => {
 depends('app:file-viewer', 'app:workspace');
 const [{ users }, detail] = await Promise.all([
  parent(),
  loadApi(fetch, 'project-files/' + encodeURIComponent(params.id), url)
 ]);

 const file = detail.file as Record<string, any>;
 const reports = (detail.reports || []) as Record<string, any>[];
 const enrichedUsers = await withPeople(fetch, url, users, [
  file.lastSyncedBy,
  ...(file.revisions || []).map((rev: Record<string, any>) => rev.detectedBy),
  ...reports.flatMap((r) => [r.reporterId, ...(r.assigneeIds || [])])
 ]);

 return {
  file,
  history: detail.history || [],
  connection: detail.connection ?? null,
  proof: detail.proof ?? null,
  project: detail.project ?? null,
  reports,
  mentionable: detail.mentionable || [],
  initialPinId: url.searchParams.get('pin') || '',
  users: enrichedUsers
 };
};
