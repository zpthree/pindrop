import type { LayoutServerLoad } from './$types';
import { redirect } from '@sveltejs/kit';
import { loadBillingAdapter } from '#lib/server/billing-adapter.ts';
import { getStore } from '#lib/server/db.ts';
import { DEFAULT_BRANDING } from '#lib/branding.ts';

function configuredSiteOrigin() {
 const raw = process.env.SITE_ORIGIN?.trim();
 if (!raw) return null;
 try {
  const url = new URL(raw);
  return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
 } catch {
  return null;
 }
}

export const load: LayoutServerLoad = async ({ depends, route, cookies, url }) => {
 depends('app:branding');
 const adapter = await loadBillingAdapter();
 const signup = adapter.signupInfo();
 const siteOrigin = configuredSiteOrigin();
 if (route.id?.startsWith('/(app)/')) {
  const root = await getStore();
  const identity = await root.identity(cookies.get('feedback_session') || '');
  if (identity?.active) {
   if (!await root.organizations.hasAccess(identity.active.id)) {
    redirect(303, '/billing?next=' + encodeURIComponent(url.pathname + url.search));
   }
   depends('app:reports');
   depends('app:proofs');
   depends('app:workspace');
   const store = root.forOrganization(identity.active.id);
   const [branding, feedbackTotal, proofsTotal] = await Promise.all([store.getBranding(), store.reportCount(), store.activeProofCount()]);
   return { signup, siteOrigin, branding, feedbackTotal, proofsTotal };
  }
 }
 return { signup, siteOrigin, branding: { ...DEFAULT_BRANDING } };
};
