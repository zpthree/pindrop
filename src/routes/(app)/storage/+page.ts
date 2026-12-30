import { loadApi } from '#lib/app/api.ts';
import type { storageBreakdown } from '#lib/server/storage.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, url, depends }) => {
 depends('app:session', 'app:workspace');
 const storage: Awaited<ReturnType<typeof storageBreakdown>> = await loadApi(fetch, 'storage/breakdown', url);
 return { storage };
};
