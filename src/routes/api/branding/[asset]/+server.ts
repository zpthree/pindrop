import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { workspaceUser } from '#lib/server/uploads.ts';
import { requestGate } from '#lib/server/security.ts';
import { Problem, requireAdmin } from '#lib/server/policy.ts';
import { BASE_HEADERS, binaryAssetResponse, handleAssetError, readBoundedBody } from '#lib/server/asset-http.ts';
import { brandAssetLimit, type BrandAssetKind } from '#lib/server/branding-assets.ts';

function parseKind(asset: string | undefined): BrandAssetKind {
 if (asset === 'logo' || asset === 'favicon') return asset;
 throw new Problem(404, 'Asset not found');
}

export const GET: RequestHandler = async (event) => {
 try {
  const kind = parseKind(event.params.asset);
  const portal = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
  requestGate(event.request, portal, []);
  const { store } = await workspaceUser(event);
  const asset = await store.getBrandingAsset(kind);
  if (!asset) throw new Problem(404, `No custom ${kind} configured`);
  return binaryAssetResponse(asset);
 } catch (cause) {
  return handleAssetError(cause);
 }
};

export const POST: RequestHandler = async (event) => {
 try {
  const kind = parseKind(event.params.asset);
  const portal = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
  requestGate(event.request, portal, []);
  const { store, user } = await workspaceUser(event);
  requireAdmin(user);
  await store.rate(`branding-asset:${user._id}`, 30, 60 * 60e3);

  const limitLabel = kind === 'favicon' ? 'Favicon must be 256 KB or smaller' : 'Logo must be 1 MB or smaller';
  const bytes = await readBoundedBody(event.request, brandAssetLimit(kind), limitLabel, `Choose a ${kind} file`);
  const branding = await store.setBrandingAsset(user, kind, bytes);
  return json(branding, { status: 200, headers: BASE_HEADERS });
 } catch (cause) {
  return handleAssetError(cause);
 }
};

export const DELETE: RequestHandler = async (event) => {
 try {
  const kind = parseKind(event.params.asset);
  const portal = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
  requestGate(event.request, portal, []);
  const { store, user } = await workspaceUser(event);
  requireAdmin(user);
  await store.rate(`branding-asset:${user._id}`, 30, 60 * 60e3);
  const branding = await store.deleteBrandingAsset(user, kind);
  return json(branding, { status: 200, headers: BASE_HEADERS });
 } catch (cause) {
  return handleAssetError(cause);
 }
};
