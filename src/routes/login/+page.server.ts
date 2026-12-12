import { redirect } from '@sveltejs/kit';
import { sessionDestination } from '#lib/app/api.ts';
import { getStore } from '#lib/server/db.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ cookies, setHeaders, url }) => {
 setHeaders({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
 const session = cookies.get('feedback_session');
 // A one-time link may be for a different account. Let the client redeem it first.
 if (session && !url.searchParams.get('login')) {
  const identity = await (await getStore()).identity(session);
  if (identity) redirect(303, sessionDestination(url.searchParams.get('next'), !identity.active));
 }
 return {};
};
