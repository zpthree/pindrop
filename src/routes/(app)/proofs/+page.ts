import { loadApi } from '#lib/app/api.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, url, depends }) => {
 depends('app:proofs', 'app:workspace');
 const params = new URLSearchParams();
 const projectId = url.searchParams.get('projectId');
 const status = url.searchParams.get('status');
 if (projectId) params.set('projectId', projectId);
 if (status) params.set('status', status);
 const query = params.toString();
 const proofs = await loadApi(fetch, 'proofs' + (query ? '?' + query : ''), url);
 return {
  proofs,
  filters: {
   projectId: projectId || '',
   status: status || ''
  }
 };
};
