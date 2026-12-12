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
   const store = root.forOrganization(identity.active.id);
   const [branding, feedbackTotal] = await Promise.all([store.getBranding(), store.reportCount()]);
   return { branding, feedbackTotal };
  }
 }
 return { branding: { ...DEFAULT_BRANDING } };
};
