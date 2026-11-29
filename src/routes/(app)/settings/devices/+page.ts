import { loadApi } from '$lib/app/api';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, url, depends }) => {
 depends('app:devices');
 const devices = await loadApi(fetch, 'devices', url);
 return { devices };
};
