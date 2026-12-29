import { redirect } from '@sveltejs/kit';
import { loadApi, loginDestination } from '#lib/app/api.ts';
import type { PageLoad } from './$types';

type Invitation = { id: string; name: string; role: 'admin' | 'member' };

export const load: PageLoad = async ({ fetch, url, setHeaders }) => {
 setHeaders({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
 const { active, email, invitations, canCreate } = await loadApi(fetch, 'organizations', url);
 const requested = url.searchParams.get('next');
 const destination = loginDestination(requested);
 const next = requested && !destination.startsWith('/organizations') ? destination : null;
 if (active) redirect(303, next ?? (active.role === 'admin' ? '/settings/organization' : '/issues'));
 return { canCreate: !!canCreate, email: email as string, invitations: invitations as Invitation[], next };
};
