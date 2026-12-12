import { mediaType } from '#lib/server/media-type.ts';
import type { RequestHandler } from './$types';
import { getStore } from '#lib/server/db.ts';
import { readBoundedText } from '#lib/server/public-api.ts';
import { Problem } from '#lib/server/policy.ts';
import { exchangeToken, oauthFailure, oauthHeaders } from '#lib/server/mcp-oauth.ts';

export const POST: RequestHandler = async event => {
 try {
  const store = await getStore();
  await store.rate('mcp-token:' + event.getClientAddress(), 120);
  const { request } = event;
  if (mediaType(request) !== 'application/x-www-form-urlencoded') throw new Problem(415, 'Expected form data');
  const params = new URLSearchParams(await readBoundedText(request, 16384));
  return Response.json(await exchangeToken(store, params), { headers: oauthHeaders });
 } catch (reason) {
  return oauthFailure(reason);
 }
};
