import { readBoundedForm } from '#lib/server/asset-http.ts';
import { Problem } from '#lib/server/policy.ts';
import { fail, redirect } from '@sveltejs/kit';
import { loadBillingAdapter } from '#lib/server/billing-adapter.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ setHeaders }) => {
 setHeaders({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
 const adapter = await loadBillingAdapter();
 if (adapter.signupInfo()) redirect(303, '/signup');
 if (adapter.isConfigured()) redirect(303, '/login');
 return {};
};

export const actions = {
 default: async ({ request, fetch, setHeaders }) => {
  try {
   const form = await readBoundedForm(request, 64 * 1024);
   const email = String(form.get('email') ?? '');
   const response = await fetch('/api/access-requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: request.headers.get('origin') ?? '' },
    body: JSON.stringify({ email })
   });
   if (!response.ok) return fail(response.status, { error: (await response.json()).error });
   return { notice: 'Request received. If approved, we’ll email ' + email.trim() + '.' };
  } catch (cause) {
   if (!(cause instanceof Problem)) throw cause;
   if (cause.status === 413) setHeaders({ Connection: 'close' });
   return fail(cause.status, { error: cause.message });
  }
 }
} satisfies Actions;
