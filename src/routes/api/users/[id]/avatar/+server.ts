import { binaryAssetResponse, handleAssetError } from '#lib/server/asset-http.ts';
import type { RequestHandler } from './$types';
import { workspaceUser } from '#lib/server/uploads.ts';
import { requestGate } from '#lib/server/security.ts';
import { Problem } from '#lib/server/policy.ts';

export const GET: RequestHandler = async (event) => {
 try {
  const portal = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
  requestGate(event.request, portal, []);
  const { store } = await workspaceUser(event);
  const id = event.params.id || '';
  if (!/^[a-f0-9]{24}$/.test(id)) throw new Problem(404, 'Avatar not found');
  const avatar = await store.getUserAvatar(id);
  if (!avatar) throw new Problem(404, 'Avatar not found');
  return binaryAssetResponse(avatar);
 } catch (cause) {
  return handleAssetError(cause);
 }
};
