import type { LayoutServerLoad } from './$types';
import { getStore } from '$lib/server/db';
import { DEFAULT_BRANDING } from '$lib/branding';

export const load: LayoutServerLoad = async ({ depends }) => {
 depends('app:branding');
 try {
  const branding = await (await getStore()).getBranding();
  return { branding };
 } catch {
  return { branding: { ...DEFAULT_BRANDING } };
 }
};
