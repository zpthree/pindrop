import { redirect } from '@sveltejs/kit';
import { issuesUrl } from '#lib/app/api.ts';
import type { PageServerLoad } from './$types';

// Keep bookmarks and links from older notification emails working.
export const load: PageServerLoad = ({ params, url }) => {
 redirect(308, issuesUrl(params.id, url.search));
};
