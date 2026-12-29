import { createHash } from 'node:crypto';
import { z } from 'zod';
import { apiKeyScopes, Problem } from './policy.js';
import { hash, oid, secret, type Store } from './store.js';

export const portalOrigin = () => new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;
export const mcpResource = () => portalOrigin() + '/mcp';
export const oauthHeaders = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };

export function oauthFailure(reason: unknown) {
 const known = reason instanceof Problem;
 const status = known ? reason.status : 503;
 return Response.json({ error: known ? reason.code || 'invalid_request' : 'server_error' },
  { status, headers: status === 413 ? { ...oauthHeaders, Connection: 'close' } : oauthHeaders });
}

const redirectUri = z.string().max(2048).refine(raw => {
 if (!URL.canParse(raw) || raw.includes('#')) return false;
 const url = new URL(raw);
 const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
 return !url.username && !url.password && (url.protocol === 'https:' || (loopback && url.protocol === 'http:'));
});

// Public clients prove possession with PKCE. Never fetch client-supplied URLs.
const registration = z.object({
 client_name: z.string().trim().min(1).max(100).optional(),
 redirect_uris: z.array(redirectUri).min(1).max(10)
});

const activeClient = (now: Date) => ({ $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }] });
const clientExpiry = () => new Date(Date.now() + 90 * 86400e3);

export async function registerClient(store: Store, body: unknown) {
 const parsed = registration.safeParse(body);
 if (!parsed.success) throw new Problem(400, 'Invalid registration', 'invalid_client_metadata');
 const client = { ...parsed.data, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] };
 const { insertedId } = await store.db.collection('mcpClients').insertOne({ ...client, createdAt: new Date(), expiresAt: clientExpiry() });
 return { ...client, client_id: String(insertedId) };
}

const requestSchema = z.object({
 client_id: z.string().regex(/^[a-f0-9]{24}$/),
 response_type: z.literal('code'),
 redirect_uri: redirectUri,
 code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
 code_challenge_method: z.literal('S256'),
 state: z.string().max(2048).optional(),
 scope: z.string().max(100).optional(),
 resource: z.string().optional()
});

export async function authorizationRequest(store: Store, params: URLSearchParams) {
 const parsed = requestSchema.safeParse(Object.fromEntries(params));
 if (!parsed.success || params.size !== new Set(params.keys()).size) throw new Problem(400, 'Invalid authorization request.');
 const request = parsed.data;
 if (request.resource !== undefined && request.resource !== mcpResource()) throw new Problem(400, 'Invalid MCP resource.');
 const scopes = request.scope ? [...new Set(request.scope.split(' '))] : [...apiKeyScopes];
 if (scopes.some(scope => !apiKeyScopes.some(s => s === scope))) throw new Problem(400, 'Invalid permissions.');
 const client = await store.db.collection('mcpClients').findOneAndUpdate(
  { _id: oid(request.client_id), redirect_uris: request.redirect_uri, ...activeClient(new Date()) },
  { $max: { expiresAt: clientExpiry() } });
 if (!client) throw new Problem(400, 'Unregistered callback URL.');
 return { ...request, scopes, clientName: client.client_name || 'MCP client' };
}

export async function issueCode(store: Store, request: Awaited<ReturnType<typeof authorizationRequest>>, keyId: string) {
 const code = secret();
 await store.db.collection('mcpGrants').insertOne({
  keyId: oid(keyId), clientId: request.client_id, resource: mcpResource(), codeHash: hash(code),
  redirectUri: request.redirect_uri, challenge: request.code_challenge, expiresAt: new Date(Date.now() + 300_000)
 });
 return code;
}

export async function exchangeToken(store: Store, params: URLSearchParams) {
 const clientId = params.get('client_id');
 const resource = mcpResource();
 if (!clientId || params.size !== new Set(params.keys()).size) throw new Problem(400, 'Invalid request');
 if (params.has('resource') && params.get('resource') !== resource) throw new Problem(400, 'Invalid resource', 'invalid_target');
 const invalid = new Problem(400, 'Invalid grant', 'invalid_grant');
 const now = new Date();
 const type = params.get('grant_type');
 if (type !== 'authorization_code' && type !== 'refresh_token') {
  throw new Problem(400, 'Unsupported grant', 'unsupported_grant_type');
 }
 const isCode = type === 'authorization_code';
 const digest = hash(params.get(isCode ? 'code' : 'refresh_token') || '');
 const current = isCode ? { codeHash: digest } : { refreshHash: digest };
 const previous = isCode ? 'usedCodeHash' : 'previousRefreshHash';
 const grants = store.db.collection('mcpGrants');
 const grant = await grants.findOne({ clientId, resource, $or: [current, { [previous]: digest }] });
 if (!grant) throw invalid;
 const keys = store.db.collection('apiKeys');
 const invalidate = async () => {
  await keys.updateOne({ _id: grant.keyId, revokedAt: { $exists: false } }, { $set: { revokedAt: now } });
  await grants.deleteOne({ _id: grant._id });
  throw invalid;
 };
 if (grant[previous] === digest || grant.expiresAt <= now) return invalidate();
 if (isCode) {
  const verifier = params.get('code_verifier') || '';
  if (params.get('redirect_uri') !== grant.redirectUri || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) ||
   createHash('sha256').update(verifier).digest('base64url') !== grant.challenge) return invalidate();
 }
 const key = await keys.findOne({ _id: grant.keyId, prefix: /^mcp_/, revokedAt: { $exists: false }, expiresAt: { $gt: now } });
 if (!key || !await store.organizations.hasAccess(key.organizationId)) throw invalid;
 const creator = await store.db.collection('users').findOne({
  _id: key.createdBy, guest: { $ne: true }, mergedInto: { $exists: false }
 }, { projection: { email: 1 } });
 if (!creator || !await store.organizations.role(key.organizationId, creator.email)) return invalidate();
 const client = await store.db.collection('mcpClients').updateOne(
  { _id: oid(clientId), ...activeClient(now) }, { $max: { expiresAt: clientExpiry() } });
 if (!client.matchedCount) throw invalid;
 const access = 'fnm_' + secret(), refresh = secret();
 const seconds = Math.min(3600, Math.floor((key.expiresAt.getTime() - now.getTime()) / 1000));
 if (seconds < 1) throw invalid;
 // Consume each code or refresh token exactly once, even on concurrent exchanges.
 const updated = await grants.updateOne({ _id: grant._id, ...current, expiresAt: { $gt: now } }, {
  $unset: { codeHash: '', challenge: '', redirectUri: '' },
  $set: { [previous]: digest, accessHash: hash(access), accessUntil: new Date(now.getTime() + seconds * 1000), refreshHash: hash(refresh), expiresAt: key.expiresAt }
 });
 // Losing a concurrent rotation is also a replay.
 if (!updated.matchedCount) return invalidate();
 return { token_type: 'Bearer', access_token: access, expires_in: seconds, refresh_token: refresh, scope: key.scopes.join(' ') };
}
