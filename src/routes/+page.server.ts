import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url, setHeaders }) => {
 setHeaders({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
 if (url.searchParams.has('login')) redirect(303, '/login' + url.search);
};
