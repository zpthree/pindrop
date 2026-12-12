import { redirect } from '@sveltejs/kit';
import { loadApi, loginDestination } from '$lib/app/api';
import type { PageLoad } from './$types';

type Invitation = { id: string; name: string; role: 'admin' | 'member' };

export const load: PageLoad = async ({ fetch, url, setHeaders }) => {
 setHeaders({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
 const { active, email, invitations } = await loadApi(fetch, 'organizations', url);
 if (active) redirect(303, active.role === 'admin' ? '/settings/organization' : '/inbox');
 const next = loginDestination(url.searchParams.get('next'));
 return { email: email as string, invitations: invitations as Invitation[], next: next.startsWith('/organizations') ? '/inbox' : next };
};
