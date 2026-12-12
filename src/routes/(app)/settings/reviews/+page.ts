import { loadApi } from '#lib/app/api.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, url, depends }) => {
 depends('app:invitations');
 const invitations = await loadApi(fetch, 'invitations', url);
 return { invitations };
};
