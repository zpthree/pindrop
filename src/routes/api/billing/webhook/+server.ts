import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readBoundedBody } from '#lib/server/asset-http.ts';
import { asProblem, loadBillingAdapter } from '#lib/server/billing-adapter.ts';
import { getStore } from '#lib/server/db.ts';

// Provider webhooks sign the unparsed request body and never use session cookies.
export const POST: RequestHandler = async ({ request }) => {
 try {
  const adapter = await loadBillingAdapter();
  if (!adapter.isEnabled()) return json({ error: 'Not found' }, { status: 404 });
  const payload = await readBoundedBody(request, 1024 * 1024, 'Webhook payload too large.', 'Missing webhook payload.');
  const result = await adapter.handleWebhook((await getStore()).db, { payload, headers: request.headers });
  return json(result);
 } catch (error) {
  const problem = asProblem(error);
  if (problem) return json({ error: problem.message }, { status: problem.status });
  console.error('Billing webhook failed', error instanceof Error ? error.name : 'unknown');
  return json({ error: 'Could not sync subscription.' }, { status: 500 });
 }
};
