import { loadApi } from '#lib/app/api.ts';
import type { PageLoad } from './$types';
import type { Access } from '#lib/app/AccessList.svelte';

export const load: PageLoad = async ({ fetch, url, depends }) => {
 depends('app:mcp-keys');
 const [connections, keys]: [Access[], Access[]] = await Promise.all([
  loadApi(fetch, 'api-keys?kind=mcp', url),
  loadApi(fetch, 'mcp-keys', url)
 ]);
 const now = Date.now();
 const current: Access[] = keys.map(key => ({ ...key, personal: true }));
 const past: Access[] = [];
 for (const app of connections) {
  if (app.revokedAt || (app.expiresAt && Date.parse(app.expiresAt) <= now)) past.push({ ...app, inactive: true });
  else current.push(app);
 }
 current.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
 return { current, past, keys };
};
