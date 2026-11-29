import { loadApi } from '$lib/app/api';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, url, parent, depends }) => {
 const { user } = await parent();
 depends('app:invitations');
 const invitations = user.role === 'admin' ? await loadApi(fetch, 'invitations', url) : [];
 return { invitations };
};
