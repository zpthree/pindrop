import { redirect } from '@sveltejs/kit';
import { billingDestination } from '#lib/app/api.ts';
import { loadBillingAdapter } from '#lib/server/billing-adapter.ts';
import { getStore } from '#lib/server/db.ts';
import { storageUsage } from '#lib/server/storage.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ cookies, setHeaders, url }) => {
 setHeaders({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
 const adapter = await loadBillingAdapter();
 const root = await getStore();
 const identity = await root.identity(cookies.get('feedback_session') || '');
 if (!identity) redirect(303, '/login?next=' + encodeURIComponent('/billing' + url.search));
 const { user, active: organization } = identity;
 if (!organization) redirect(303, '/organizations');
 if (!adapter.requiresSubscription(organization.id)) redirect(303, '/issues');

 const next = billingDestination(url.searchParams.get('next'));
 const state = await adapter.loadBillingPage(root.db, {
  organizationId: organization.id,
  role: organization.role,
  userId: String(user._id),
  checkout: url.searchParams.get('checkout'),
  refresh: url.searchParams.has('refresh'),
  rateLimit: () => root.rate('billing-sync:' + user._id, 10, 60e3)
 });
 const storage = await storageUsage(root.forOrganization(organization.id));
 return {
  email: user.email,
  userId: String(user._id),
  organization,
  billing: state.billing,
  plans: state.plans,
  providerName: state.providerName,
  storage,
  notice: state.notice,
  next
 };
};
