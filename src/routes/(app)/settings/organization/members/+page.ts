import { error } from '@sveltejs/kit';
import { loadApi } from '#lib/app/api.ts';
import type { PageLoad } from './$types';

type Member = { email: string; role: 'admin' | 'member'; expiresAt?: string };

export const load: PageLoad = async ({ fetch, url, depends, parent }) => {
 await parent();
 depends('app:members');
 const { members } = await loadApi(fetch, 'organizations', url);
 if (!members) error(403, 'Organization admin access required.');
 return { members: members as Member[] };
};
