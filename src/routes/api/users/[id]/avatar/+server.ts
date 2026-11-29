import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { workspaceUser } from '$lib/server/uploads';
import { requestGate } from '$lib/server/security';
import { Problem } from '$lib/server/policy';

const BASE_HEADERS: Record<string, string> = {
 'Cache-Control': 'no-store',
 'X-Content-Type-Options': 'nosniff',
 'Referrer-Policy': 'no-referrer'
};

function handleError(cause: unknown): Response {
 if (cause instanceof Problem) {
  return json({ error: cause.message }, { status: cause.status, headers: BASE_HEADERS });
 }
 if (cause && typeof cause === 'object' && 'status' in cause && 'body' in cause) {
  const status = Number((cause as { status: number }).status) || 500;
  const body = (cause as { body?: { message?: string } }).body;
  return json({ error: body?.message || 'Request failed' }, { status, headers: BASE_HEADERS });
 }
 return json({ error: 'Service unavailable; check private server configuration' }, { status: 503, headers: BASE_HEADERS });
}

export const GET: RequestHandler = async (event) => {
 try {
  const portal = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
  requestGate(event.request, portal, []);
  const { store } = await workspaceUser(event);
  const id = event.params.id || '';
  if (!/^[a-f0-9]{24}$/.test(id)) throw new Problem(404, 'Avatar not found');
  const avatar = await store.getUserAvatar(id);
  if (!avatar) throw new Problem(404, 'Avatar not found');
  const immutable = event.url.searchParams.get('v') === avatar.version;
  return new Response(new Uint8Array(avatar.bytes), {
   status: 200,
   headers: {
    'Content-Type': avatar.type,
    'Content-Disposition': 'inline',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': immutable ? 'private, max-age=31536000, immutable' : 'private, no-store'
   }
  });
 } catch (cause) {
  return handleError(cause);
 }
};
