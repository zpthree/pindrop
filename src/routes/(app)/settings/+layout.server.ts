import { error } from '@sveltejs/kit';
import { adminSetting, settingsGroups } from '#lib/app/navigation.ts';
import { loadApi } from '#lib/app/api.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ route, url, fetch, depends }) => {
 // Use the matched route even when the request path contains encoded characters.
 const path = route.id.replace('/(app)', '');
 if (!adminSetting(path)) return {};
 depends('app:session', 'app:workspace');
 const { user, siteOwner } = await loadApi(fetch, 'me', url);
 if (user.role !== 'admin') error(403, 'Organization admin access required.');
 if (!settingsGroups(user.role, siteOwner).some(group => group.pages.some(page => page.href === path))) {
  error(403, 'Site owner access required.');
 }
 return {};
};
