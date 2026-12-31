import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readBoundedBody } from '#lib/server/asset-http.ts';
import { getStore } from '#lib/server/db.ts';
import { Problem } from '#lib/server/policy.ts';
import { authenticateApiRequest, defaultErrorCode, publicApiHeaders, requireScope } from '#lib/server/public-api.ts';
import { MAX_UPLOAD, sanitizeUploadName, storeUploadBytes } from '#lib/server/uploads.ts';

export const OPTIONS: RequestHandler = async () => new Response(null, { status: 204, headers: { ...publicApiHeaders } });

export const POST: RequestHandler = async (event) => {
 const headers = { ...publicApiHeaders };
 try {
  const root = await getStore();
  const { apiKey, user, store } = await authenticateApiRequest(root, event.request, () => event.getClientAddress());
  requireScope(apiKey, 'issues:write');
  const projectId = store.resolveExternalProjectId(apiKey, event.url.searchParams.get('projectId'));
  const rawName = event.url.searchParams.get('name') || 'recording.webm';
  const name = sanitizeUploadName(rawName);
  await store.rate('video-upload:' + apiKey._id, 60, 60 * 60e3);
  const bytes = await readBoundedBody(event.request, MAX_UPLOAD, 'Files must be 100 MB or smaller', 'Choose a video file');
  const uploaded = await storeUploadBytes(store, {
   projectId,
   name,
   bytes,
   createdBy: String(user._id),
   videoOnly: true
  });
  return json(
   {
    fileId: uploaded.id,
    name: uploaded.name,
    mimeType: uploaded.type,
    size: uploaded.size,
    viewerUrl: uploaded.page,
    page: uploaded.page
   },
   { status: 201, headers }
  );
 } catch (cause) {
  const known = cause instanceof Problem;
  if (!known) console.error('Public API video upload failure', cause instanceof Error ? cause.name : 'unknown');
  const status = known ? cause.status : 503;
  return json(
   {
    error: known ? cause.message : 'Service unavailable; check private server configuration',
    code: known ? (cause.code || defaultErrorCode(status)) : 'SERVICE_UNAVAILABLE'
   },
   { status, headers: status === 413 ? { ...headers, Connection: 'close' } : headers }
  );
 }
};

export const fallback: RequestHandler = () =>
 json(
  { error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' },
  { status: 405, headers: { ...publicApiHeaders, Allow: 'POST, OPTIONS' } }
 );
