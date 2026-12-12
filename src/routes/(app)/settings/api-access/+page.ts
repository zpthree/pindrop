import { loadApi } from '#lib/app/api.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, url, parent, depends }) => {
 const { user } = await parent();
 depends('app:api-keys');
 const apiKeys = user.role === 'admin' ? await loadApi(fetch, 'api-keys?kind=api', url) : [];
 return { apiKeys };
};
