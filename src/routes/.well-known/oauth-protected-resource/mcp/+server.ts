import { mcpResource, portalOrigin } from '$lib/server/mcp-oauth';
import { apiKeyScopes } from '$lib/server/policy';

export function GET() {
 return Response.json({
  resource: mcpResource(), authorization_servers: [portalOrigin()],
  scopes_supported: apiKeyScopes, bearer_methods_supported: ['header']
 });
}
