import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { discoverOAuthServerInfo, registerClient, startAuthorization, exchangeAuthorization, refreshAuthorization } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Store, hash, oid } from '../src/lib/server/store.js';
import { addTeammate, approveCreator } from './team-fixture.js';
import { keyPlaceholder, mcpClients, mcpSnippet } from '../src/lib/app/mcp-setup.js';
import { loginDestination } from '../src/lib/app/api.js';

test('MCP shares chat summaries and reads team feedback with live API key restrictions', async t => {
 const origin = 'http://127.0.0.1:5197';
 const endpoint = new URL('/mcp', origin);
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const db = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(db.db('mcp_test'));
 const clients: Client[] = [];
 const email = 'admin@example.test';
 process.env.AUTH_CODE_SECRET = 'synthetic-mcp-test-secret-32-bytes';
 const built = process.env.MCP_TEST_BUILD === '1';
 const mode = built ? 'production' : 'development';
 const app = spawn(process.execPath, built ? ['build'] : ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', endpoint.port, '--strictPort'], {
  env: {
   ...process.env, APP_ENV: mode, NODE_ENV: mode, APP_ORIGIN: origin, ORIGIN: origin,
   HOST: '127.0.0.1', PORT: endpoint.port,
   MONGODB_URI: mongo.getUri(), MONGODB_DATABASE: 'mcp_test', ALLOWED_EMAIL_DOMAINS: 'example.test',
   BOOTSTRAP_ADMIN_EMAIL: email
  }, stdio: 'ignore'
 });
 t.after(async () => {
  await Promise.all(clients.map(c => c.close()));
  if (app.exitCode === null && app.signalCode === null) {
   const done = once(app, 'exit');
   app.kill('SIGTERM');
   await done;
  }
  await db.close();
  await mongo.stop();
 });

 await store.init();
 const { user, token } = (await store.consumeLogin(await store.issueLogin(email), email))!;
 await addTeammate(store, 'member@example.test');
 const member = (await store.consumeLogin(await store.issueLogin('member@example.test'), email))!;
 const projectId = String((await store.createProject(user, { name: 'Alpha' }))._id);
 const other = String((await store.createProject(user, { name: 'Beta' }))._id);
 const reader = await store.createApiKey(user, { name: 'Read', scopes: ['issues:read'], projectId });
 const writer = await store.createApiKey(user, { name: 'Post', scopes: ['issues:write'], projectId });
 const full = await store.createApiKey(user, { name: 'Workspace' });

 let ready = false;
 for (let i = 0; i < 150 && !ready; i++) {
  try { ready = (await fetch(origin + '/api/me')).status === 401; } catch {}
  if (!ready) await new Promise(resolve => setTimeout(resolve, 100));
 }
 assert.ok(ready, 'isolated app ready');

 const connect = async (key: string) => {
  const client = new Client({ name: 'test-chat', version: '1.0.0' });
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
   requestInit: { headers: { Authorization: 'Bearer ' + key } }
  }));
  return client;
 };
 const post = (headers: Record<string, string>, body = '{}') => fetch(endpoint, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body
 });
 const auth = { 'X-API-Key': reader.token };
 const session = { Cookie: 'feedback_session=' + token };
 for (const method of ['GET', 'DELETE', 'PUT', 'OPTIONS']) {
  const unsupported = await fetch(endpoint, { method });
  assert.equal(unsupported.status, 405);
  assert.equal(unsupported.headers.get('allow'), 'POST');
  assert.deepEqual((await unsupported.json()).error, { code: -32000, message: 'Method not allowed. Use POST.' });
 }
 const preflight = await fetch(endpoint, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } });
 assert.equal(preflight.status, 204);
 assert.match(preflight.headers.get('access-control-allow-headers')!, /Mcp-Protocol-Version, Mcp-Session-Id/i);
 assert.equal((await post({ Authorization: 'Bearer invalid' })).status, 401);
 assert.equal((await post(session)).status, 401);
 assert.equal((await post({ ...auth, Origin: 'https://other.test' })).status, 403);
 const mixed = await post({ ...auth, 'Content-Type': 'Application/JSON; charset=utf-8' }, JSON.stringify({jsonrpc:'2.0',id:1,method:'ping'}));
 assert.equal(mixed.status, 200);
 assert.equal((await post(auth, '[]')).status, 400);
 assert.equal((await post(auth, 'x'.repeat(65537))).status, 413);
 if (built) assert.equal((await fetch(origin + '/auth/extension-callback?state=' + 'a'.repeat(64))).status, 404);
 assert.equal((await fetch(origin + '/files/' + projectId, { method: 'POST', headers: session })).status, 403);
 const missingType = await fetch(origin + '/oauth/register', { method:'POST' });
 assert.equal(missingType.status,415);
 assert.equal((await missingType.json()).error,'UNSUPPORTED_MEDIA_TYPE');
 assert.equal((await fetch(origin + '/oauth/register', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
 })).status, 400);
 assert.equal((await fetch(origin + '/oauth/token', {
  method: 'POST', headers: { 'Content-Type': 'Application/X-WWW-Form-Urlencoded ; charset=UTF-8' }, body: 'grant_type=unknown'
 })).status, 400);
 for (const type of ['text/ping', 'application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data', 'application/x-sveltekit-formdata']) {
  for (const headers of [{ ...session }, { ...session, Origin: 'https://other.test' }]) {
   const form = await fetch(origin + '/files/' + projectId, { method: 'POST', headers: { ...headers, 'Content-Type': type }, body: 'title=test' });
   assert.equal(form.status, 403);
  }
 }
 assert.equal((await fetch(origin + '/oauth/token', {
  method: 'POST', headers: { Origin: 'https://other.test' }, body: new URLSearchParams()
 })).status, 403);

 const read = await connect(reader.token);
 const write = await connect(writer.token);
 const all = await connect(full.token);
 assert.deepEqual((await read.listTools()).tools.map(x => x.name).sort(), ['get_issue', 'get_issue_screenshot', 'list_projects', 'search_issues']);
 assert.deepEqual((await write.listTools()).tools.map(x => x.name).sort(), ['add_comment', 'create_issue']);
 const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const response = await client.callTool({ name, arguments: args });
  assert.ok(!response.isError, JSON.stringify(response.content));
  return response.structuredContent as Record<string, any>;
 };
 const denied = async (client: Client, name: string, args: Record<string, unknown>) => {
  const response = await client.callTool({ name, arguments: args });
  assert.equal(response.isError, true);
 };
 assert.deepEqual((await call(read, 'list_projects')).projects, [{ id: projectId, name: 'Alpha' }]);
 const extraProjects=await store.db.collection('projects').insertMany(Array.from({length:201},(_,i)=>({...store.scope,name:'Additional '+i,createdAt:new Date()})));
 const available=(await call(all,'list_projects')).projects;
 assert.ok(available.length>200&&available.some((p:any)=>p.id===projectId));
 await store.db.collection('projects').deleteMany({_id:{$in:Object.values(extraProjects.insertedIds)}});
 const summary = { title: 'Checkout fails', summary: 'Only mobile Safari. Can someone reproduce?', idempotencyKey: 'chat-1' };
 await denied(read, 'create_issue', summary);
 await denied(write, 'create_issue', { ...summary, projectId: other });
 await denied(write, 'create_issue', { ...summary, summary: ' ' });
 await denied(all, 'create_issue', summary);
 const created = await call(write, 'create_issue', summary);
 const issue = created.url;
 assert.equal(issue, origin + '/inbox/' + created.id);
 assert.deepEqual(await call(write, 'create_issue', summary), { ...created, created: false });
 assert.equal(await store.reportCount(), 1);
 await denied(write, 'get_issue', { issue });
 const portal = await fetch(issue, { headers: session });
 assert.equal(portal.status, 200);
 const html = await portal.text();
 assert.ok(html.includes(summary.summary));
 assert.doesNotMatch(html, /Copy AI review prompt|connected via MCP/);
 const accessPage = async (kind: 'api' | 'mcp', headers = session) => {
  const response = await fetch(origin + '/settings/' + kind + '-access', { headers });
  assert.equal(response.status, 200);
  return response.text();
 };
 const settings = await accessPage('mcp');
 assert.ok(settings.includes('MCP access'));
 assert.ok(settings.includes(endpoint.href));
 assert.ok(settings.includes('Copy link'));
 assert.ok(settings.includes('pindrop server URL'));
 assert.ok(settings.includes('https://claude.ai/customize/connectors'));
 assert.ok(settings.includes('Connect a chat app'));
 assert.ok(settings.includes('Manage access'));
 assert.ok(settings.includes('Google Gemini'));
 assert.ok(settings.includes('Use a personal key with Claude Desktop'));
 assert.doesNotMatch(settings, /bearer_token_env_var|PINDROP_API_KEY|Opera Neon/);
 // First-time visitors see just the selected sign-in guide, never a dummy credential.
 for (const label of mcpClients) assert.ok(settings.includes(label));
 assert.ok(!settings.includes(keyPlaceholder));
 assert.doesNotMatch(settings, /Create MCP key|config.toml|claude_desktop_config|MCP servers → Add server/);
 assert.ok(settings.includes('No active connections'));
 assert.ok(!settings.includes(reader.key.prefix));
 assert.ok(!settings.includes(reader.token));

 const beta = await call(all, 'create_issue', { ...summary, projectId: other });
 for (const tool of ['get_issue', 'get_issue_screenshot']) await denied(read, tool, { issue: beta.url });
 await denied(write, 'add_comment', { issue: beta.id, body: 'Wrong project' });
 await denied(read, 'get_issue', { issue: 'https://other.test/inbox/' + created.id });
 await denied(read, 'search_issues', { projectId: other });
 assert.deepEqual((await call(read,'search_issues',{query:'x'.repeat(200)})).issues,[]);
 const results = await call(read, 'search_issues', { query: 'check', status: 'open' });
 assert.equal(results.total, 1);
 assert.equal(results.issues[0].url, issue);
 await store.updateReport(member.user, created.id, { status: 'changes_required' });
 for (const status of ['changes_required', 'unresolved']) {
  const matches = await call(read, 'search_issues', { query: 'check', status });
  assert.equal(matches.issues[0].id, created.id);
  assert.equal(matches.issues[0].status, 'changes_required');
 }
 await store.updateReport(member.user, created.id, { status: 'open' });

 await store.addComment(member.user, created.id, 'Confirmed on iOS.');
 const comment = await call(write, 'add_comment', { issue: issue + '?status=open#conversation', body: 'I found a workaround.' });
 assert.equal(comment.issueId, created.id);
 const detail = await call(read, 'get_issue', { issue, commentLimit: 1 });
 assert.equal(detail.issue.description, summary.summary);
 assert.equal(detail.issue.source, 'MCP');
 assert.equal(detail.comments[0].body, 'I found a workaround.');
 assert.equal(detail.nextCommentOffset, 1);
 const older = await call(read, 'get_issue', { issue: created.id, commentOffset: detail.nextCommentOffset });
 assert.equal(older.comments[0].body, 'Confirmed on iOS.');
 assert.equal(older.comments[0].authorId, String(member.user._id));
 assert.equal(older.nextCommentOffset, null);
 const reply=await store.addComment(member.user,created.id,'Reply',{replyToId:comment.commentId});
 const nested=await store.addComment(member.user,created.id,'Nested',{replyToId:String(reply._id)});
 await store.editComment(member.user,created.id,String(nested._id),'Edited reply');
 const thread=await call(read,'get_issue',{issue});
 const last=thread.comments.find((c:any)=>c.id===String(nested._id));
 assert.equal(last.parentId,comment.commentId);
 assert.equal(last.replyToId,String(reply._id));
 assert.ok(last.editedAt);
 const addressed = await store.addComment(member.user, created.id, 'Fix contrast', { action: 'require_changes' });
 const finished = await store.setCommentChangeState(user, created.id, String(addressed._id), true);
 const pending = await store.addComment(user, created.id, 'Check keyboard navigation', { action: 'require_changes' });
 const review = await call(read, 'get_issue', { issue, commentLimit: 1 });
 assert.equal(review.comments.length, 1);
 assert.equal(review.comments[0].id, String(pending._id));
 assert.equal(review.comments[0].changeRequired, true);
 assert.equal(review.comments[0].changeResolvedAt, null);
 assert.equal(review.comments[0].changeResolvedBy, null);
 assert.equal(review.requestedChanges.length, 2);
 assert.deepEqual(review.requestedChanges[1], review.comments[0]);
 const completed = review.requestedChanges[0];
 assert.equal(completed.id, String(addressed._id));
 assert.equal(completed.changeRequired, true);
 assert.equal(completed.changeResolvedAt, finished.comment.changeResolvedAt.toISOString());
 assert.equal(completed.changeResolvedBy, String(user._id));
 const earlier = await call(read, 'get_issue', { issue, commentLimit: 1, commentOffset: review.nextCommentOffset });
 assert.deepEqual(earlier.comments[0], completed);
 await denied(read, 'get_issue_screenshot', { issue });
 const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
 const report = await store.createReport(user, { projectId, page: 'https://alpha.test', environment: 'production', title: 'Screenshot', screenshot: 'data:image/png;base64,' + png });
 const image = await read.callTool({ name: 'get_issue_screenshot', arguments: { issue: String(report._id) } });
 assert.deepEqual(image.content, [{ type: 'image', mimeType: 'image/png', data: png }]);

 await store.revokeApiKey(user, String(reader.key._id));
 assert.equal((await post(auth)).status, 401);
 await assert.rejects(read.listTools(), /revoked API key/i);

 await t.test('OAuth discovery, project consent, PKCE, token rotation and revocation', async () => {
  const challenge = (await post({})).headers.get('www-authenticate');
  assert.match(challenge!, /resource_metadata=/);
  const { authorizationServerMetadata: metadata, resourceMetadata } = await discoverOAuthServerInfo(endpoint);
  assert.equal(resourceMetadata?.resource, endpoint.href);
  assert.equal(metadata?.issuer, origin);
  const redirectUri = 'https://client.example.test/callback';
  const clientInformation = await registerClient(origin, { metadata, clientMetadata: {
   client_name: 'Test assistant', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none'
  } });
  const options = { metadata, clientInformation, resource: endpoint };
  const { authorizationUrl, codeVerifier } = await startAuthorization(origin, {
   ...options, redirectUrl: redirectUri, state: 'test-state', scope: 'issues:read issues:write'
  });
  const invalid = new URL(authorizationUrl);
  invalid.searchParams.set('redirect_uri', 'https://other.test/callback');
  assert.equal((await fetch(invalid, { headers: session, redirect: 'manual' })).status, 400);
  const login = await fetch(authorizationUrl, { redirect: 'manual' });
  assert.equal(login.status, 303);
  assert.equal(loginDestination(new URL(login.headers.get('location')!, origin).searchParams.get('next')), authorizationUrl.pathname + authorizationUrl.search);
  assert.equal((await fetch(authorizationUrl, { headers: { Cookie: 'feedback_session=' + member.token } })).status, 200);
  const approval = await fetch(authorizationUrl, { headers: session });
  assert.equal(approval.status, 200);
  assert.equal(approval.headers.get('x-frame-options'), 'DENY');
  assert.equal(approval.headers.get('referrer-policy'), 'strict-origin');
  const consent = await approval.text();
  assert.match(consent, /name="referrer" content="strict-origin"/);
  assert.ok(consent.includes('Test assistant'));
  assert.ok(consent.includes('connect to pindrop'));
  const account = consent.match(/name="account" value="([^"]+)"/)?.[1];
  assert.equal(account, user._id + ':' + store.organizationId);
  const stale = await fetch(authorizationUrl, {
   method:'POST', headers:{Cookie:'feedback_session='+member.token,Origin:origin},redirect:'manual',
   body:new URLSearchParams({decision:'allow',account,projectId,'issues:read':'on'})
  });
  assert.equal(stale.status,409);
  const deletedProject = await fetch(authorizationUrl, {
   method:'POST', headers:{...session, Origin:origin}, redirect:'manual',
   body:new URLSearchParams({decision:'allow',account,projectId:'0'.repeat(24),'issues:read':'on'})
  });
  assert.equal(deletedProject.status,404);
  assert.equal((await store.listApiKeys(member.user,'mcp')).length,0);
  const decide = async (decision: string, share = false) => {
   const response = await fetch(authorizationUrl, {
    method: 'POST', headers: { ...session, Origin: origin, Accept: 'text/html' }, redirect: 'manual',
    body: new URLSearchParams({ decision, account, projectId, 'issues:read': 'on', ...(share ? { 'issues:write': 'on' } : {}) })
   });
   assert.equal(response.status, 303);
   const callback = new URL(response.headers.get('location')!);
   assert.equal(callback.origin + callback.pathname, redirectUri);
   assert.equal(callback.searchParams.get('state'), 'test-state');
   return callback.searchParams;
  };
  assert.equal((await decide('deny')).get('error'), 'access_denied');
  const authorizationCode = (await decide('allow')).get('code')!;
  const exchange = { ...options, authorizationCode, codeVerifier, redirectUri };
  await assert.rejects(exchangeAuthorization(origin, { ...exchange, codeVerifier: 'a'.repeat(43) }));
  await assert.rejects(exchangeAuthorization(origin, { ...exchange, resource: origin + '/api/v1' }));
  const tokens = await exchangeAuthorization(origin, exchange);
  const stored = await store.db.collection('mcpGrants').findOne({});
  assert.ok(stored && !stored.codeHash);
  for (const credential of [tokens.access_token, tokens.refresh_token!, authorizationCode]) {
   assert.ok(!JSON.stringify(stored).includes(credential));
  }
  await assert.rejects(exchangeAuthorization(origin, exchange));
  assert.equal(tokens.scope, 'issues:read');
  const oauth = await connect(tokens.access_token);
  assert.deepEqual((await call(oauth, 'list_projects')).projects, [{ id: projectId, name: 'Alpha' }]);
  await denied(oauth, 'create_issue', summary);
  assert.equal((await fetch(origin + '/api/v1/me', { headers: { Authorization: 'Bearer ' + tokens.access_token } })).status, 401);
  const refresh = { ...options, refreshToken: tokens.refresh_token! };
  const renewed = await refreshAuthorization(origin, refresh);
  await assert.rejects(refreshAuthorization(origin, refresh));
  await assert.rejects(oauth.listTools());
  const active = await connect(renewed.access_token);
  const connection = (await store.listApiKeys(user)).find(k => k.name === 'Test assistant · client.example.test')!;
  const adminSettings = await accessPage('mcp');
  assert.ok(adminSettings.includes(connection.name));
  assert.ok(adminSettings.includes('Disconnect'));
  assert.ok(adminSettings.includes('Read only'));
  assert.ok(!adminSettings.includes('No active connections'));
  const apiSettings = await accessPage('api');
  assert.ok(apiSettings.includes(writer.key.prefix));
  assert.ok(!apiSettings.includes(connection.name));
  assert.ok(!apiSettings.includes('Gemini 4 Neon'));
  const memberSettings = await accessPage('mcp', { Cookie: 'feedback_session=' + member.token });
  assert.ok(memberSettings.includes(endpoint.href));
  assert.ok(!memberSettings.includes(connection.name));
  const revoked = await fetch(origin + '/api/api-keys/' + connection._id, {
   method: 'DELETE', headers: { ...session, Origin: origin, 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(revoked.status, 200);
  const afterDisconnect = await accessPage('mcp');
  assert.ok(afterDisconnect.includes('Disconnected'));
  assert.ok(afterDisconnect.includes('No active connections'));
  assert.ok(afterDisconnect.includes('Past connections'));
  const expired = await store.createApiKey(user, { name: 'Old sign-in', projectId, days: 30 }, 'mcp');
  await store.db.collection('apiKeys').updateOne({ _id: expired.key._id }, { $set: { expiresAt: new Date(0) } });
  const history = await accessPage('mcp');
  assert.ok(history.includes('No active connections'));
  assert.ok(history.includes('Old sign-in') && history.includes('Expired'));
  assert.ok(!history.includes('aria-label="Disconnect Old sign-in"'));
  await assert.rejects(active.listTools());
  await assert.rejects(refreshAuthorization(origin, { ...options, refreshToken: renewed.refresh_token! }));

  // A new sign-in can grant both workflows without configuring a key in the chat app.
  const both = await exchangeAuthorization(origin, {
   ...exchange, authorizationCode: (await decide('allow', true)).get('code')!
  });
  const chat = await connect(both.access_token);
  const shared = await call(chat, 'create_issue', { title: 'Chat summary', summary: 'Please confirm the fix.' });
  await call(chat, 'add_comment', { issue: shared.url, body: 'Ready to test.' });
  const discussion = await call(chat, 'get_issue', { issue: shared.url });
  assert.equal(discussion.issue.projectId, projectId);
  assert.equal(discussion.comments[0].body, 'Ready to test.');
  await denied(chat, 'get_issue', { issue: beta.url });
 });

 await t.test('personal MCP key creation, isolation, use, revocation and membership lifecycle', async () => {
  const account = { Cookie: 'feedback_session=' + member.token };
  const issueKey = (body: Record<string, unknown>, headers = account) => fetch(origin + '/api/mcp-keys', {
   method: 'POST', headers: { ...headers, Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const list = async (headers = account) => (await fetch(origin + '/api/mcp-keys', { headers })).json();
  const revoke = (id: string, headers = account, path = 'mcp-keys') => fetch(origin + '/api/' + path + '/' + id, {
   method: 'DELETE', headers: { ...headers, Origin: origin, 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal((await fetch(origin + '/api/mcp-keys')).status, 401);
  assert.equal((await fetch(origin + '/api/api-keys', { headers: account })).status, 403);
  assert.equal((await revoke(String(full.key._id), account, 'api-keys')).status, 404);
  for (const name of ['', ' ', 'a'.repeat(81)]) assert.equal((await issueKey({ name })).status, 400);
  assert.equal((await issueKey({ name: 'Bad scope', scopes: ['admin'] })).status, 400);
  const response = await issueKey({ name: 'My laptop', projectId, createdBy: String(user._id) });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const { key, token } = await response.json();
  assert.match(token, /^pdm_[A-Za-z0-9_-]{32}$/);
  assert.equal(key.prefix, token.slice(0, 12));
  assert.equal(key.createdBy, String(member.user._id));
  assert.ok(!('hash' in key));
  const saved = await store.db.collection('apiKeys').findOne({ _id: oid(key._id) });
  assert.equal(saved?.hash, hash(token));
  assert.ok(!JSON.stringify(saved).includes(token));
  assert.deepEqual(await list(), [key]);
  assert.deepEqual(await list(session), []);
  await approveCreator(store, 'other@example.test');
  const separate = store.forOrganization(await store.organizations.create('other@example.test', 'Other team'));
  assert.deepEqual(await separate.listMcpKeys(member.user), []);
  await assert.rejects(separate.createApiKey(member.user, { name: 'Outside team' }, 'personal'), /membership required/);
  await assert.rejects(separate.revokeMcpKey(member.user, key._id), /not found/);
  assert.ok(!(await accessPage('mcp', session)).includes(key.prefix));
  const page = await accessPage('mcp', account);
  assert.ok(page.includes(key.prefix));
  assert.ok(page.includes('Personal key'));
  assert.ok(page.includes('Read and post'));
  assert.ok(!page.includes('No active connections'));
  assert.ok(!page.includes(token) && !page.includes(hash(token)));
  assert.equal((await revoke(key._id, session)).status, 404);
  assert.equal((await revoke(key._id, session, 'api-keys')).status, 404);
  assert.equal((await revoke(String(full.key._id), session)).status, 404);
  const bearer = { Authorization: 'Bearer ' + token };
  assert.equal((await fetch(origin + '/api/v1/me', { headers: bearer })).status, 401);
  const rpc = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
   name: 'create_issue', arguments: { title: 'From a personal key', summary: 'Can we discuss this?' }
  } });
  const issued = await post(bearer, rpc);
  assert.equal(issued.status, 200);
  assert.equal(issued.headers.get('mcp-session-id'), null);
  const result = (await issued.json()).result;
  const created = JSON.parse(result.content[0].text);
  assert.equal(created.appUrl, origin + '/inbox/' + created.id);
  assert.equal((await store.report(created.id)).reporterId, String(member.user._id));
  const personal = await connect(token);
  await denied(personal, 'get_issue', { issue: beta.id });
  await denied(personal, 'create_issue', { ...summary, projectId: other });
  assert.ok((await list())[0].lastUsedAt);
  assert.equal((await revoke(key._id)).status, 200);
  assert.equal((await revoke(key._id)).status, 404);
  assert.deepEqual(await list(), []);
  assert.equal((await post(bearer, rpc)).status, 401);

  const readKey = await (await issueKey({ name: 'Read only', scopes: ['issues:read'] })).json();
  await denied(await connect(readKey.token), 'create_issue', summary);
  const batch = await Promise.all(Array.from({ length: 21 }, (_, n) => issueKey({ name: 'Key ' + n })));
  assert.equal(batch.filter(r => r.status === 201).length, 19);
  assert.equal(batch.filter(r => r.status === 409).length, 2);
  assert.equal((await list()).length, 20);
  assert.equal((await revoke(readKey.key._id)).status, 200);
  const replacement = await (await issueKey({ name: 'Replacement' })).json();
  assert.equal((await list()).length, 20);
  await store.organizations.change(store.organizationId, user.email, member.user.email, null);
  assert.equal((await post({ Authorization: 'Bearer ' + replacement.token })).status, 401);
  assert.equal((await fetch(origin + '/api/mcp-keys', { headers: account })).status, 401);
  await addTeammate(store, member.user.email);
  assert.equal((await store.listMcpKeys(member.user)).length, 0);
  assert.equal((await post({ Authorization: 'Bearer ' + replacement.token })).status, 401);

  const rejoined = await store.createApiKey(member.user, { name: 'New device' }, 'personal');
  assert.equal((await post({ 'X-API-Key': rejoined.token }, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }))).status, 200);
  await store.db.collection('users').deleteOne({ _id: member.user._id });
  assert.equal((await post({ 'X-API-Key': rejoined.token })).status, 401);
 });

 await t.test('MCP endpoints share a dedicated IP limit', async () => {
  // Seed both minute buckets in case the clock rolls over during the test.
  const bucket = Math.floor(Date.now() / 60_000);
  const rates = store.db.collection<{ _id: string; count: number }>('rates');
  for (const minute of [bucket, bucket + 1]) {
   await rates.updateOne({ _id: hash('mcp-ip:127.0.0.1:' + minute) }, { $set: { count: 300 } }, { upsert: true });
  }
  for (const path of ['/mcp', '/mcp/extra']) {
   const limited = await fetch(origin + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
   assert.equal(limited.status, 429);
   assert.ok(Number(limited.headers.get('retry-after')) > 0);
  }
  assert.equal((await fetch(origin + '/api/v1/me', { headers: { 'X-API-Key': full.token } })).status, 200);
 });
});

test('setup snippets include the correct URL and credential without external variables', () => {
 const url = 'https://feedback.example.test/mcp';
 const token = 'pdm_' + 'q'.repeat(32);
 for (const client of mcpClients) {
  assert.ok(mcpSnippet(client, url).includes(keyPlaceholder));
  const snippet = mcpSnippet(client, url, token);
  assert.ok(snippet.includes(url) && snippet.includes(token));
  assert.ok(!snippet.includes(keyPlaceholder));
 }
 assert.equal(JSON.parse(mcpSnippet('T3 Code', url, token)).mcpServers.pindrop.headers.Authorization, 'Bearer ' + token);
 assert.equal(JSON.parse(mcpSnippet('Claude Desktop', url, token)).mcpServers.pindrop.command, 'npx');
 assert.match(mcpSnippet('Codex', url, token), /http_headers = .*Authorization/);
 assert.match(mcpSnippet('Claude Code', url, token), /claude mcp add --transport http/);
});
