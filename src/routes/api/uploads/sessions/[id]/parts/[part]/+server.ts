import { json } from '@sveltejs/kit';
import { BASE_HEADERS, handleAssetError, readBoundedBody } from '#lib/server/asset-http.ts';
import { UPLOAD_PART_SIZE, uploadSessionPart } from '#lib/server/chunked-uploads.ts';
import { Problem, requireAdmin } from '#lib/server/policy.ts';
import { requestGate } from '#lib/server/security.ts';
import { workspaceUser } from '#lib/server/uploads.ts';
import type { RequestHandler } from './$types';

export const PUT: RequestHandler = async (event) => {
 try {
  requestGate(event.request, new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin, []);
  const { store, user } = await workspaceUser(event);
  requireAdmin(user);
  if (!/^\d+$/.test(event.params.part)) throw new Problem(400, 'Invalid upload part number');
  const partNumber = Number(event.params.part);
  const bytes = await readBoundedBody(event.request, UPLOAD_PART_SIZE, 'Upload part is too large', 'Missing upload part');
  const result = await uploadSessionPart(store, {
   sessionId: event.params.id,
   userId: String(user._id),
   partNumber,
   bytes
  });
  return json(result, { status: 200, headers: BASE_HEADERS });
 } catch (cause) {
  return handleAssetError(cause, 'Upload part failed');
 }
};
