import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { RequestHandler } from './$types';
import { getStore } from '#lib/server/db.ts';
import { createMcpServer } from '#lib/server/mcp.ts';
import { mcpResource, portalOrigin } from '#lib/server/mcp-oauth.ts';
import { Problem } from '#lib/server/policy.ts';
import { authenticateApiRequest, readJsonObject } from '#lib/server/public-api.ts';

const handle: RequestHandler = async event => {
 const { request } = event;
 const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Origin' });
 try {
  const portal = portalOrigin();
  const origin = request.headers.get('origin');
  if (origin !== null && origin !== portal) throw new Problem(403, 'Origin not allowed');
  if (origin === portal) {
   headers.set('Access-Control-Allow-Origin', portal);
   headers.set('Access-Control-Allow-Methods', 'POST');
   headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-API-Key, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID');
   headers.set('Access-Control-Expose-Headers', 'WWW-Authenticate, Retry-After, Mcp-Session-Id');
   if (request.method === 'OPTIONS' && request.headers.has('access-control-request-method')) {
    return new Response(null, { status: 204, headers });
   }
  }
  if (request.method !== 'POST') {
   headers.set('Allow', 'POST');
   throw new Problem(405, 'Method not allowed. Use POST.');
  }

  const root = await getStore();
  const address = event.getClientAddress();
  await root.rate('mcp-ip:' + address, 300);
  if (event.params.path) throw new Problem(404, 'MCP endpoint not found.');
  const access = await authenticateApiRequest(root, request, () => address, mcpResource());
  // A single JSON-RPC message per request keeps rate limits per operation.
  // Keys with issues:write can attach PNG screenshots (up to 2 MiB decoded).
  const maxBytes = access.apiKey.scopes.includes('issues:write') ? 3_100_000 : 65536;
  const parsedBody = await readJsonObject(request, maxBytes);
  const server = createMcpServer(access, portal);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
   await server.connect(transport);
   const response = await transport.handleRequest(request, { parsedBody });
   headers.forEach((value, name) => response.headers.set(name, value));
   return response;
  } finally {
   // The SDK closes the connected transport with the server.
   await server.close();
  }
 } catch (error) {
  const known = error instanceof Problem;
  const status = known ? error.status : 503;
  if (status === 413) headers.set('Connection', 'close');
  if (status === 429) headers.set('Retry-After', String(60 - Math.floor(Date.now() / 1000) % 60));
  if (status === 401) headers.set('WWW-Authenticate', `Bearer resource_metadata="${portalOrigin()}/.well-known/oauth-protected-resource/mcp"`);
  const message = known ? error.message : 'Service unavailable';
  const code = known && error.code === 'INVALID_JSON' ? -32700 : -32000;
  return Response.json({ jsonrpc: '2.0', id: null, error: { code, message } }, { status, headers });
 }
};

export const POST = handle;
export const fallback = handle;
