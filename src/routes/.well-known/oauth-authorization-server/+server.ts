import { portalOrigin } from '#lib/server/mcp-oauth.ts';
import { apiKeyScopes } from '#lib/server/policy.ts';

export function GET() {
 const issuer = portalOrigin();
 return Response.json({
  issuer, authorization_endpoint: issuer + '/oauth/authorize', token_endpoint: issuer + '/oauth/token',
  registration_endpoint: issuer + '/oauth/register', scopes_supported: apiKeyScopes,
  response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256']
 });
}
