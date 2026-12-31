import type { PageServerLoad } from './$types';
import changelogMarkdown from '../../../CHANGELOG.md?raw';
import { normalizeChangelogRef, parseChangelog } from '#lib/changelog.ts';
import { getStore } from '#lib/server/db.ts';

const changelog = parseChangelog(changelogMarkdown);

export const load: PageServerLoad = async ({ cookies, setHeaders, url }) => {
 setHeaders({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
 let workspaceHref: string | null = null;
 const session = cookies.get('feedback_session');
 if (session) {
  const identity = await (await getStore()).identity(session);
  if (identity) {
   workspaceHref = identity.active ? '/issues' : '/organizations';
  }
 }
 const ref = normalizeChangelogRef(url.searchParams.get('ref'));
 return { changelog, workspaceHref, ref };
};
