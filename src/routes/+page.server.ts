import { redirect } from '@sveltejs/kit';
import { getStore } from '#lib/server/db.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ cookies, url, setHeaders }) => {
 setHeaders({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
 if (url.searchParams.has('login')) redirect(303, '/login' + url.search);
 const session = cookies.get('feedback_session');
 if (session) {
  const identity = await (await getStore()).identity(session);
  if (identity) redirect(303, identity.active ? '/issues' : '/organizations');
 }
 redirect(303, '/login');
};
