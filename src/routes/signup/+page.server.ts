import { redirect } from '@sveltejs/kit';
import { billingDestination, sessionDestination } from '#lib/app/api.ts';
import { loadBillingAdapter } from '#lib/server/billing-adapter.ts';
import { getStore } from '#lib/server/db.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ cookies, setHeaders, url }) => {
 setHeaders({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
 const adapter = await loadBillingAdapter();
 if (!adapter.signupInfo()) redirect(303, '/request-access');
 const session = cookies.get('feedback_session');
 if (session && !url.searchParams.get('login')) {
  const root = await getStore();
  const identity = await root.identity(session);
  if (identity) {
   if (identity.active && !await root.organizations.hasAccess(identity.active.id)) {
    const next = url.searchParams.get('next');
    redirect(303, next ? '/billing?next=' + encodeURIComponent(billingDestination(next)) : '/billing');
   }
   redirect(303, sessionDestination(url.searchParams.get('next'), !identity.active));
  }
 }
 return {};
};
