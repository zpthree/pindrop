import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { workspaceUser } from '#lib/server/uploads.ts';
import { requestGate } from '#lib/server/security.ts';
import { Problem } from '#lib/server/policy.ts';
import { BASE_HEADERS, handleAssetError, readBoundedBody } from '#lib/server/asset-http.ts';
import { MAX_COMMENT_IMAGE_BYTES } from '#lib/server/comment-images.ts';

export const POST: RequestHandler = async (event) => {
 try {
  const portal = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
  requestGate(event.request, portal, []);
  const { store, user } = await workspaceUser(event);
  if (user.guest) throw new Problem(403, 'Account required');
  await store.rate(`comment-image:${user._id}`, 60, 60 * 60e3);

  const bytes = await readBoundedBody(event.request, MAX_COMMENT_IMAGE_BYTES, 'Comment images must be 2 MB or smaller', 'Choose an image file');
  const name = event.url.searchParams.get('name');
  const saved = await store.saveCommentImage(user, bytes, name);
  return json(saved, { status: 201, headers: BASE_HEADERS });
 } catch (cause) {
  return handleAssetError(cause);
 }
};
