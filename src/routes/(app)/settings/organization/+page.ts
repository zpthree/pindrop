import { loadApi } from '#lib/app/api.ts';
import type { StorageUsage } from '#lib/billing.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, url, parent, depends }) => {
 const { showBilling } = await parent();
 depends('app:session', 'app:workspace');
 const [notificationSettings, storage] = await Promise.all([
  loadApi(fetch, 'notification-settings', url),
  showBilling ? loadApi(fetch, 'storage', url) as Promise<StorageUsage> : Promise.resolve(null)
 ]);
 return { notificationSettings, storage };
};
