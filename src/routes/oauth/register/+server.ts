import type { RequestHandler } from './$types';
import { getStore } from '#lib/server/db.ts';
import { readJsonObject } from '#lib/server/public-api.ts';
import { oauthFailure, oauthHeaders, registerClient } from '#lib/server/mcp-oauth.ts';

export const POST: RequestHandler = async event => {
 try {
  const store = await getStore();
  await store.rate('mcp-register:' + event.getClientAddress(), 30, 3600_000);
  const client = await registerClient(store, await readJsonObject(event.request, 16384));
  return Response.json(client, { status: 201, headers: oauthHeaders });
 } catch (reason) {
  return oauthFailure(reason);
 }
};
