import { loadApi } from '#lib/app/api.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, url, parent, depends }) => {
 await parent();
 depends('app:session', 'app:workspace');
 return { notificationSettings: await loadApi(fetch, 'notification-settings', url) };
};
