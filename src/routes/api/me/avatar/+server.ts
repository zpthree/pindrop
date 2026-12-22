import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { workspaceUser } from '#lib/server/uploads.ts';
import { requestGate } from '#lib/server/security.ts';
import { BASE_HEADERS, handleAssetError, readBoundedBody } from '#lib/server/asset-http.ts';
import { MAX_AVATAR_BYTES } from '#lib/server/avatar-assets.ts';

export const POST: RequestHandler = async (event) => {
 try {
  const portal = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
  requestGate(event.request, portal, []);
  const { store, user } = await workspaceUser(event);
  await store.rate(`avatar:${user._id}`, 30, 60 * 60e3);

  const bytes = await readBoundedBody(event.request, MAX_AVATAR_BYTES, 'Profile picture must be 2 MB or smaller', 'Choose an image file');
  const updated = await store.setUserAvatar(user, bytes);
  return json({ user: updated }, { status: 200, headers: BASE_HEADERS });
 } catch (cause) {
  return handleAssetError(cause);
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
  return handleAssetError(cause);
 }
};
