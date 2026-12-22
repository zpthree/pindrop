import { readBoundedForm } from '#lib/server/asset-http.ts';
import { error, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad, RequestEvent } from './$types';
import { getStore } from '#lib/server/db.ts';
import { authorizationRequest, issueCode, oauthHeaders, portalOrigin } from '#lib/server/mcp-oauth.ts';
import { Problem } from '#lib/server/policy.ts';

async function consent({ url, cookies }: RequestEvent) {
 const root = await getStore();
 const request = await authorizationRequest(root, url.searchParams).catch(reason => {
  if (reason instanceof Problem) error(400, reason.message);
  throw reason;
 });
 const identity = await root.identity(cookies.get('feedback_session') || '');
 if (!identity) redirect(303, '/login?next=' + encodeURIComponent(url.pathname + url.search));
 if (!identity.active) error(403, 'Join an organization before connecting a chat app.');
 if (!await root.organizations.hasAccess(identity.active.id)) redirect(303, '/billing?next=' + encodeURIComponent(url.pathname + url.search));
 return { request, user: identity.user, team: identity.active, store: root.forOrganization(identity.active.id) };
}

export const load: PageServerLoad = async event => {
 // Send only the origin so the browser can submit consent without sharing OAuth parameters.
 event.setHeaders({ ...oauthHeaders, 'Referrer-Policy': 'strict-origin', 'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' });
 const { request, user, team, store } = await consent(event);
 const projects = (await store.projects()).map(p => ({ id: String(p._id), name: p.name }));
 return { account: user._id + ':' + store.organizationId, projects, team: team.name, email: user.email, name: request.clientName, callback: new URL(request.redirect_uri).origin, scopes: request.scopes };
};

export const actions: Actions = {
 default: async event => {
  if (event.request.headers.get('origin') !== portalOrigin()) error(403, 'Origin not allowed');
  const { request, user, store } = await consent(event);
  const callback = new URL(request.redirect_uri);
  if (request.state !== undefined) callback.searchParams.set('state', request.state);
  let form: FormData;
  try {
   await store.rate('mcp-consent:' + user._id, 30, 3600_000);
   form = await readBoundedForm(event.request, 16 * 1024);
  } catch (reason) {
   if (!(reason instanceof Problem)) throw reason;
   if (reason.status === 413) event.setHeaders({ Connection: 'close' });
   error(reason.status, reason.message);
  }
  if (form.get('decision') !== 'allow') {
   callback.searchParams.set('error', 'access_denied');
   redirect(303, callback, { external: [callback.origin] });
  }
  if (form.get('account') !== user._id + ':' + store.organizationId)
   error(409, 'Your account changed. Reopen the connection request to continue.');
  const projectId = form.get('projectId');
  const scopes = request.scopes.filter(scope => form.has(scope));
  if (!scopes.length || typeof projectId !== 'string' || !/^[a-f0-9]{24}$/.test(projectId)) error(400, 'Select a project and permission.');
  try {
   // Keep the same revocation controls as API keys. The client only receives MCP tokens.
   const name = (request.clientName.slice(0, 40) + ' · ' + callback.host).slice(0, 100);
   const { key } = await store.createApiKey(user, { name, projectId, scopes, days: 30 }, 'mcp');
   try {
    callback.searchParams.set('code', await issueCode(store, request, String(key._id)));
   } catch (reason) {
    await store.db.collection('apiKeys').deleteOne({ _id: key._id, ...store.scope });
    throw reason;
   }
  } catch (reason) {
   if (reason instanceof Problem) error(reason.status, reason.message);
   throw reason;
  }
  redirect(303, callback, { external: [callback.origin] });
 }
};
