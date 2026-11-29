import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getStore } from '$lib/server/db';
import { workspaceUser } from '$lib/server/uploads';
import { requestGate } from '$lib/server/security';
import { Problem, requireAdmin } from '$lib/server/policy';
import { brandAssetLimit, type BrandAssetKind } from '$lib/server/branding-assets';

const BASE_HEADERS: Record<string, string> = {
 'Cache-Control': 'no-store',
 'X-Content-Type-Options': 'nosniff',
 'Referrer-Policy': 'no-referrer'
};

function parseKind(asset: string | undefined): BrandAssetKind {
 if (asset === 'logo' || asset === 'favicon') return asset;
 throw new Problem(404, 'Asset not found');
}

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

export const GET: RequestHandler = async ({ params, url }) => {
 try {
  const kind = parseKind(params.asset);
  const store = await getStore();
  const asset = await store.getBrandingAsset(kind);
  if (!asset) throw new Problem(404, `No custom ${kind} configured`);
  const immutable = url.searchParams.get('v') === asset.version;
  return new Response(new Uint8Array(asset.bytes), {
   status: 200,
   headers: {
    'Content-Type': asset.type,
    'Content-Disposition': 'inline',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-store'
   }
  });
 } catch (cause) {
  return handleError(cause);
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

  const limit = brandAssetLimit(kind);
  const limitLabel = kind === 'favicon' ? 'Favicon must be 256 KB or smaller' : 'Logo must be 1 MB or smaller';
  if (Number(event.request.headers.get('content-length')) > limit) throw new Problem(413, limitLabel);
  const reader = event.request.body?.getReader();
  if (!reader) throw new Problem(400, `Choose a ${kind} file`);
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
   const { done, value } = await reader.read();
   if (done) break;
   size += value.length;
   if (size > limit) {
    await reader.cancel();
    throw new Problem(413, limitLabel);
   }
   chunks.push(value);
  }
  const bytes = Buffer.concat(chunks);
  const branding = await store.setBrandingAsset(user, kind, bytes);
  return json(branding, { status: 200, headers: BASE_HEADERS });
 } catch (cause) {
  return handleError(cause);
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
  return handleError(cause);
 }
};
