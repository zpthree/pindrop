import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { workspaceUser } from '#lib/server/uploads.ts';
import { requestGate } from '#lib/server/security.ts';
import { Problem } from '#lib/server/policy.ts';
import { MAX_AVATAR_BYTES } from '#lib/server/avatar-assets.ts';

const BASE_HEADERS: Record<string, string> = {
 'Cache-Control': 'no-store',
 'X-Content-Type-Options': 'nosniff',
 'Referrer-Policy': 'no-referrer'
};

function handleError(cause: unknown): Response {
 if (cause instanceof Problem) {
  const headers = cause.status === 413 ? { ...BASE_HEADERS, Connection: 'close' } : BASE_HEADERS;
  return json({ error: cause.message }, { status: cause.status, headers });
 }
 if (cause && typeof cause === 'object' && 'status' in cause && 'body' in cause) {
  const status = Number((cause as { status: number }).status) || 500;
  const body = (cause as { body?: { message?: string } }).body;
  return json({ error: body?.message || 'Request failed' }, { status, headers: BASE_HEADERS });
 }
 return json({ error: 'Service unavailable; check private server configuration' }, { status: 503, headers: BASE_HEADERS });
}

export const POST: RequestHandler = async (event) => {
 try {
  const portal = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
  requestGate(event.request, portal, []);
  const { store, user } = await workspaceUser(event);
  await store.rate(`avatar:${user._id}`, 30, 60 * 60e3);

  const limitLabel = 'Profile picture must be 2 MB or smaller';
  if (Number(event.request.headers.get('content-length')) > MAX_AVATAR_BYTES) {
   throw new Problem(413, limitLabel);
  }
  const reader = event.request.body?.getReader();
  if (!reader) throw new Problem(400, 'Choose an image file');
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
   const { done, value } = await reader.read();
   if (done) break;
   size += value.length;
   if (size > MAX_AVATAR_BYTES) {
    await reader.cancel().catch(()=>{});
    throw new Problem(413, limitLabel);
   }
   chunks.push(value);
  }
  const bytes = Buffer.concat(chunks);
  const updated = await store.setUserAvatar(user, bytes);
  return json({ user: updated }, { status: 200, headers: BASE_HEADERS });
 } catch (cause) {
  return handleError(cause);
 }
};

export const DELETE: RequestHandler = async (event) => {
 try {
  const portal = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
  requestGate(event.request, portal, []);
  const { store, user } = await workspaceUser(event);
  await store.rate(`avatar:${user._id}`, 30, 60 * 60e3);
  const updated = await store.deleteUserAvatar(user);
  return json({ user: updated }, { status: 200, headers: BASE_HEADERS });
 } catch (cause) {
  return handleError(cause);
 }
};
