import type { LayoutServerLoad } from './$types';
import { getStore } from '#lib/server/db.ts';
import { DEFAULT_BRANDING } from '#lib/branding.ts';

export const load: LayoutServerLoad = async ({ depends, route, cookies }) => {
 depends('app:branding');
 // Public pages, including the homepage with a live session, are tenant neutral.
 if (route.id?.startsWith('/(app)/')) {
  const root = await getStore();
  const identity = await root.identity(cookies.get('feedback_session') || '');
  if (identity?.active) {
   depends('app:reports');
   depends('app:proofs');
   depends('app:workspace');
   const store = root.forOrganization(identity.active.id);
   const [branding, feedbackTotal, proofsTotal] = await Promise.all([store.getBranding(), store.reportCount(), store.activeProofCount()]);
   return { branding, feedbackTotal, proofsTotal };
  }
 }
 return { branding: { ...DEFAULT_BRANDING } };
};
