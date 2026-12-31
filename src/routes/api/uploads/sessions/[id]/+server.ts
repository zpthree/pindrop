import { json } from '@sveltejs/kit';
import { BASE_HEADERS, handleAssetError } from '#lib/server/asset-http.ts';
import { abortUploadSession } from '#lib/server/chunked-uploads.ts';
import { requireAdmin } from '#lib/server/policy.ts';
import { requestGate } from '#lib/server/security.ts';
import { workspaceUser } from '#lib/server/uploads.ts';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = async (event) => {
 try {
  requestGate(event.request, new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin, []);
  const { store, user } = await workspaceUser(event);
  requireAdmin(user);
  const result = await abortUploadSession(store, {
   sessionId: event.params.id,
   userId: String(user._id)
  });
  return json(result, { status: 200, headers: BASE_HEADERS });
 } catch (cause) {
  return handleAssetError(cause, 'Upload session abort failed');
 }
};
