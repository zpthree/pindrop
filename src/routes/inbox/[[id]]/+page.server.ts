import { redirect } from '@sveltejs/kit';
import { issuesUrl } from '#lib/app/api.ts';
import type { PageServerLoad } from './$types';

// Keep bookmarks and links from older notification emails working.
export const load: PageServerLoad = ({ params, url }) => {
 const id = params.id === '.' || params.id === '..' ? '' : params.id;
 redirect(308, issuesUrl(id, url.search));
};
