import { json } from '@sveltejs/kit';
import { BASE_HEADERS, handleAssetError, readBoundedBody } from '#lib/server/asset-http.ts';
import { createUploadSession } from '#lib/server/chunked-uploads.ts';
import { Problem, requireAdmin } from '#lib/server/policy.ts';
import { requestGate } from '#lib/server/security.ts';
import { workspaceUser } from '#lib/server/uploads.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async (event) => {
 try {
  requestGate(event.request, new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin, []);
  const { store, user } = await workspaceUser(event);
  requireAdmin(user);
  await store.rate(`upload:${user._id}`, 30, 60 * 60e3);
  const raw = await readBoundedBody(event.request, 4096, 'Request too large', 'Missing upload details');
  let body: Record<string, unknown>;
  try {
   const parsed = JSON.parse(raw.toString('utf8'));
   if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
   body = parsed as Record<string, unknown>;
  } catch {
   throw new Problem(400, 'Invalid upload details');
  }
  const session = await createUploadSession(store, {
   projectId: body.projectId,
   name: body.name,
   size: body.size,
   userId: String(user._id)
  });
  return json(session, { status: 201, headers: BASE_HEADERS });
 } catch (cause) {
  return handleAssetError(cause, 'Upload session start failed');
 }
};
