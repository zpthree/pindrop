import type { LayoutServerLoad } from './$types';
import { redirect } from '@sveltejs/kit';
import { loadBillingAdapter } from '#lib/server/billing-adapter.ts';
import { getStore } from '#lib/server/db.ts';
import { Problem } from '#lib/server/policy.ts';
import { DEFAULT_BRANDING } from '#lib/branding.ts';
import { issueFilterQuery, resolveIssueFilters } from '#lib/app/feedback.ts';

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
   const isIssuesRoute = route.id === '/(app)/issues' || route.id === '/(app)/issues/[id]';
   if (route.id === '/(app)/issues') void url.searchParams.get('page');
   const feedbackView = store.feedbackViewOf(identity.user);
   const issueFilters = resolveIssueFilters(isIssuesRoute ? url.searchParams : null, feedbackView);
   const openIssueCount = store.openReportCount(issueFilterQuery(issueFilters)).catch(error => {
    if (error instanceof Problem && error.status === 400) return 0;
    throw error;
   });
   const [branding, issueTotal, proofsTotal] = await Promise.all([store.getBranding(), openIssueCount, store.activeProofCount()]);
   return { signup, siteOrigin, branding, feedbackView, issueTotal, proofsTotal };
  }
 }
 return { signup, siteOrigin, branding: { ...DEFAULT_BRANDING } };
};
