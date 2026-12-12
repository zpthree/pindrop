import { error } from '@sveltejs/kit';
import { adminSetting } from '#lib/app/navigation.ts';
import { loadApi } from '#lib/app/api.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ route, url, fetch, depends }) => {
 // Use the matched route even when the request path contains encoded characters.
 if (!adminSetting(route.id.replace('/(app)', ''))) return {};
 depends('app:session', 'app:workspace');
 const { user } = await loadApi(fetch, 'me', url);
 if (user.role !== 'admin') error(403, 'Organization admin access required.');
 return {};
};
