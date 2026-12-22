import { redirect } from '@sveltejs/kit';
import { loadBillingAdapter } from '#lib/server/billing-adapter.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ setHeaders }) => {
 setHeaders({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
 const adapter = await loadBillingAdapter();
 if (adapter.signupInfo()) redirect(303, '/signup');
 if (adapter.isConfigured()) redirect(303, '/login');
 return {};
};
