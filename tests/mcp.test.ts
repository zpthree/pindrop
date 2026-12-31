import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { crc32 } from 'node:zlib';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../src/lib/server/mcp.js';
import { noopBillingAdapter, setBillingAdapter } from '../src/lib/server/billing-adapter.js';
import { storageUsage } from '../src/lib/server/storage.js';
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
   HOST: '127.0.0.1', PORT: endpoint.port, BODY_SIZE_LIMIT: '105000000',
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
 const tooLarge = async (response: Response, limit: number) => {
  assert.equal(response.status, 413);
  assert.equal(response.headers.get('connection'), 'close');
  assert.deepEqual(await response.json(), {
   jsonrpc: '2.0', id: null, error: { code: -32000, message: `Payload too large (${limit} bytes max)` }
  });
 };
 await tooLarge(await post(auth, 'x'.repeat(65537)), 65536);
 await tooLarge(await post({ 'X-API-Key': writer.token }, 'x'.repeat(3_100_001)), 3_100_000);
 // A stream without Content-Length makes Node send chunked transfer encoding.
 const chunked: RequestInit & { duplex: 'half' } = {
  method: 'POST', headers: { ...auth, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  duplex: 'half', body: new ReadableStream({
   start(controller) {
    controller.enqueue(new Uint8Array(65536));
    controller.enqueue(new Uint8Array(1));
    controller.close();
   }
  })
 };
 await tooLarge(await fetch(endpoint, chunked), 65536);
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
 const writeTools = (await write.listTools()).tools;
 assert.deepEqual(writeTools.map(x => x.name).sort(), ['add_comment', 'attach_issue_video', 'create_issue', 'prepare_video_upload', 'update_issue_screenshot']);
 const createIssueTool = writeTools.find(x => x.name === 'create_issue')!;
 assert.ok(createIssueTool.inputSchema.required?.includes('page'), 'create_issue requires page URL');
 const summarySchema = (createIssueTool.inputSchema.properties as Record<string, { description?: string }>)?.summary;
 assert.match(summarySchema?.description ?? '', /Markdown/i);
 assert.match(summarySchema?.description ?? '', /- \[ \]/);
 assert.match(summarySchema?.description ?? '', /\[label\]\(url\)/);
 const addCommentTool = writeTools.find(x => x.name === 'add_comment')!;
 const commentBodySchema = (addCommentTool.inputSchema.properties as Record<string, { description?: string }>)?.body;
 assert.match(commentBodySchema?.description ?? '', /Markdown/i);
 assert.match(write.getInstructions() ?? '', /page where the issue was found/i);
 assert.match(write.getInstructions() ?? '', /Markdown/i);
 const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const response = await client.callTool({ name, arguments: args });
  assert.ok(!response.isError, JSON.stringify(response.content));
  return response.structuredContent as Record<string, any>;
 };
 const denied = async (client: Client, name: string, args: Record<string, unknown>, expected?: RegExp | string) => {
  const response = await client.callTool({ name, arguments: args });
  assert.equal(response.isError, true);
  if (expected !== undefined) {
   assert.ok(Array.isArray(response.content));
   const [error] = response.content;
   assert.equal(error.type, 'text');
   if (typeof expected === 'string') assert.equal(error.text, expected);
   else assert.match(error.text, expected);
  }
 };
 assert.deepEqual((await call(read, 'list_projects')).projects, [{ id: projectId, name: 'Alpha' }]);
 const extraProjects=await store.db.collection('projects').insertMany(Array.from({length:201},(_,i)=>({...store.scope,name:'Additional '+i,createdAt:new Date()})));
 const available=(await call(all,'list_projects')).projects;
 assert.ok(available.length>200&&available.some((p:any)=>p.id===projectId));
 await store.db.collection('projects').deleteMany({_id:{$in:Object.values(extraProjects.insertedIds)}});
 const summary = { title: 'Checkout fails', summary: 'Only mobile Safari. Can someone reproduce?', page: 'https://alpha.test/checkout', environment: 'production', idempotencyKey: 'chat-1', dueDate: '2028-02-29' };
 await denied(read, 'create_issue', summary);
 await denied(write, 'create_issue', { ...summary, projectId: other });
 await denied(write, 'create_issue', { ...summary, summary: ' ' });
 for (const dueDate of ['2027-02-29', '0000-01-01']) {
  await denied(write, 'create_issue', { ...summary, dueDate }, /dueDate/);
 }
 await denied(all, 'create_issue', summary);
 const created = await call(write, 'create_issue', summary);
 const issue = created.url;
 assert.equal(issue, origin + '/issues/' + created.id);
 assert.equal(created.page, summary.page);
 assert.deepEqual(await call(write, 'create_issue', summary), { ...created, created: false });
 assert.equal(await store.reportCount(), 1);
 await denied(write, 'get_issue', { issue });
 const alias = new URL(issue);
 alias.hostname = 'localhost';
 const portal = await fetch(alias, { headers: session });
 assert.equal(portal.status, 200);
 const html = await portal.text();
 assert.ok(html.includes(summary.summary));
 assert.ok(html.includes(`href="${summary.page}"`), 'issue page links to the production page where the issue was found');
 assert.match(html, /Copy summary for agent/);
 assert.match(html, /Preview summary/);
 const prompt = html.match(/<textarea[^>]*id="agent-instructions"[^>]*>([\s\S]*?)<\/textarea>/)?.[1];
 assert.ok(prompt, 'issue page renders the agent summary preview');
 assert.ok(prompt.includes('get_issue with ' + JSON.stringify({ issue })), 'agent summary uses APP_ORIGIN on an alias');
 assert.ok(prompt.includes('get_issue_screenshot'));
 assert.doesNotMatch(prompt, /investigate and fix|verify the fix/i, 'agent summary stays informative without prescribing a task');
 assert.ok(!prompt.includes(alias.href));
 assert.ok(html.includes('href="/settings/mcp-access"'));
 const legacy = await call(read, 'get_issue', { issue: origin + '/inbox/' + created.id });
 assert.equal(legacy.issue.url, issue);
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
 await denied(read, 'get_issue', { issue: 'https://other.test/issues/' + created.id });
 await denied(read, 'search_issues', { projectId: other });
 assert.deepEqual((await call(read,'search_issues',{query:'x'.repeat(200)})).issues,[]);
 const results = await call(read, 'search_issues', { query: 'check', status: 'open' });
 assert.equal(results.total, 1);
 assert.equal(results.issues[0].url, issue);
 assert.equal(results.issues[0].dueDate, summary.dueDate);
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
 assert.equal(detail.issue.dueDate, summary.dueDate);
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
 assert.equal('requestedChanges' in thread, false);
 await denied(read, 'get_issue_screenshot', { issue });
 const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
 const png2 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=';
 const report = await store.createReport(user, { projectId, page: 'https://alpha.test', environment: 'production', title: 'Screenshot', screenshot: 'data:image/png;base64,' + png });
 const image = await read.callTool({ name: 'get_issue_screenshot', arguments: { issue: String(report._id) } });
 assert.deepEqual(image.content, [{ type: 'image', mimeType: 'image/png', data: png }]);

 // Create issues with a point pin, rectangular area marking, screenshot (including >64 KiB raw base64), and viewport.
 const pointPin = { selector: '#checkout-btn', x: 0.5, y: 0.4, signature: 'BUTTON:Checkout' };
 const pointShotPin = { x: 0.72, y: 0.84 };
 const captureViewport = { width: 1280, height: 800, scrollX: 0, scrollY: 160 };
 const usedBytes = async () => (await storageUsage(store)).usedBytes;
 const pinnedInput = {
  idempotencyKey: 'checkout-pin',
  title: 'Checkout button clipped',
  summary: 'The primary checkout CTA clips against the footer on desktop.',
  page: 'https://alpha.test/cart#footer',
  environment: 'staging',
  pin: { ...pointPin, scrollContent: false },
  screenshot: 'DATA:image/png;base64,' + png,
  screenshotPin: pointShotPin,
  viewport: captureViewport
 };
 const pinned = await call(write, 'create_issue', pinnedInput);
 assert.equal(pinned.created, true);
 const count = await store.reportCount();
 const initialBytes = await usedBytes();
 assert.deepEqual(await call(write, 'create_issue', pinnedInput), { ...pinned, created: false });
 assert.equal(await store.reportCount(), count);
 assert.equal(await usedBytes(), initialBytes);
 const retry = { ...summary, idempotencyKey: pinnedInput.idempotencyKey };
 await denied(write, 'create_issue', { ...retry, screenshotPin: pointShotPin }, /A screenshot is required/);
 for (const page of [undefined, '', '   ']) {
  await denied(write, 'create_issue', { title: 'Missing page', summary: 'No link', ...(page !== undefined ? { page } : {}) }, /page/);
  await denied(write, 'create_issue', { ...retry, page, pin: pointPin }, /page/);
 }
 for (const page of ['not-a-url', 'javascript:alert(1)']) {
  await denied(write, 'create_issue', { title: 'Invalid page', summary: 'Bad link', page }, /Invalid page URL|Only HTTP\(S\) or file URLs allowed/);
 }
 const coderPage = 'https://5173--main--dev.coder.example.test/settings?tab=mcp';
 const markdownSummary = [
  '## Findings',
  '',
  'Observed in [Coder workspace](https://5173--main--dev.coder.example.test/settings?tab=mcp).',
  '',
  '- [x] Reproduced on [production](https://alpha.test/settings)',
  '- [ ] Verify fix on mobile'
 ].join('\n');
 const coderIssue = await call(write, 'create_issue', {
  title: 'Settings link overflow',
  summary: markdownSummary,
  page: coderPage + '#section',
  environment: 'coder'
 });
 assert.equal(coderIssue.page, coderPage);
 assert.equal((await store.report(coderIssue.id)).page, coderPage);
 const coderHtml = await (await fetch(coderIssue.url, { headers: session })).text();
 assert.ok(coderHtml.includes(`href="${coderPage}"`), 'issue page links to the Coder environment page where the issue was found');
 assert.ok(coderHtml.includes('<h2>Findings</h2>'), 'issue details render Markdown headings');
 assert.ok(coderHtml.includes('<li class="task-item"><input type="checkbox" disabled checked> Reproduced on <a href="https://alpha.test/settings" target="_blank" rel="noopener noreferrer nofollow ugc">production</a>'), 'issue details render checked Markdown checkboxes and links');
 assert.ok(coderHtml.includes('<li class="task-item"><input type="checkbox" disabled> Verify fix on mobile'), 'issue details render unchecked Markdown checkboxes');
 assert.ok(coderHtml.includes('<a href="https://5173--main--dev.coder.example.test/settings?tab=mcp" target="_blank" rel="noopener noreferrer nofollow ugc">Coder workspace</a>'), 'issue details render Markdown links');
 await store.updateProject(user, projectId, { visitorFeedback: true, shareWebsiteIssues: true });
 const [cart] = await store.widgetIssues(projectId, 'https://alpha.test/cart');
 assert.ok(!cart.issues.some(item => item.id === pinned.id));
 const pinnedDetail = await call(read, 'get_issue', { issue: pinned.url });
 assert.equal(pinnedDetail.issue.page, 'https://alpha.test/cart');
 assert.equal(pinnedDetail.issue.environment, 'staging');
 assert.deepEqual(pinnedDetail.issue.pin, pointPin);
 assert.deepEqual(pinnedDetail.issue.screenshotPin, pointShotPin);
 assert.deepEqual(pinnedDetail.issue.viewport, captureViewport);
 assert.equal(pinnedDetail.issue.hasScreenshot, true);
 const pinnedImage = await read.callTool({ name: 'get_issue_screenshot', arguments: { issue: pinned.id, version: 1 } });
 assert.deepEqual(pinnedImage.content, [{ type: 'image', mimeType: 'image/png', data: png }]);
 const pinnedHtml = await (await fetch(pinned.url, { headers: session })).text();
 assert.ok(pinnedHtml.includes('Open issue on page'));
 assert.ok(pinnedHtml.includes('#fieldnotes-pin='));
 assert.ok(pinnedHtml.includes('screenshot-pin'));

 // Build a >70 KiB valid PNG (>64 KiB read-only payload cap) and pass as wrapped raw base64 with an area marking.
 const bytes = Buffer.from(png, 'base64');
 const text = Buffer.from('tEXtComment\0' + 'a'.repeat(75_000));
 const length = Buffer.alloc(4);
 length.writeUInt32BE(text.length - 4);
 const crc = Buffer.alloc(4);
 crc.writeUInt32BE(crc32(text));
 const largePng = Buffer.concat([bytes.subarray(0, -12), length, text, crc, bytes.subarray(-12)]).toString('base64');
 const wrappedLargePng = largePng.match(/.{1,76}/g)!.join('\n');
 const areaPin = { selector: '.pricing-grid', x: 0.1, y: 0.2, width: 0.45, height: 0.35, signature: 'SECTION:Pricing', scrollContent: true as const };
 const areaShotPin = { x: 0.15, y: 0.25, width: 0.4, height: 0.3 };
 const marked = await call(write, 'create_issue', {
  title: 'Pricing cards overlap',
  summary: 'Columns collide inside the highlighted region.',
  page: 'https://alpha.test/pricing',
  pin: areaPin,
  screenshot: wrappedLargePng,
  screenshotPin: areaShotPin,
  viewport: { width: 1440, height: 900 }
 });
 const markedDetail = await call(read, 'get_issue', { issue: marked.id });
 assert.deepEqual(markedDetail.issue.pin, areaPin);
 assert.deepEqual(markedDetail.issue.screenshotPin, areaShotPin);
 assert.deepEqual(markedDetail.issue.viewport, { width: 1440, height: 900 });
 const markedImage = await read.callTool({ name: 'get_issue_screenshot', arguments: { issue: marked.url } });
 assert.deepEqual(markedImage.content, [{ type: 'image', mimeType: 'image/png', data: largePng }]);
 const markedHtml = await (await fetch(marked.url, { headers: session })).text();
 assert.ok(markedHtml.includes('pin-selection'));

 // Screenshot + screenshotPin without a DOM pin, and DOM pin without a screenshot both work.
 const shotOnly = await call(write, 'create_issue', {
  title: 'Mobile spacing',
  summary: 'Padding looks cramped in this capture.',
  page: 'https://alpha.test/mobile',
  screenshot: png2,
  screenshotPin: { x: 0.2, y: 0.3, width: 0.5, height: 0.2 }
 });
 const shotOnlyDetail = await call(read, 'get_issue', { issue: shotOnly.id });
 assert.equal(shotOnlyDetail.issue.pin, null);
 assert.deepEqual(shotOnlyDetail.issue.screenshotPin, { x: 0.2, y: 0.3, width: 0.5, height: 0.2 });
 assert.equal(shotOnlyDetail.issue.hasScreenshot, true);

 const pinOnly = await call(write, 'create_issue', {
  title: 'Header link wraps',
  summary: 'Add a screenshot after verifying.',
  page: 'https://alpha.test/about',
  pin: { selector: 'header nav a', x: 0.3, y: 0.5 }
 });
 const pinOnlyDetail = await call(read, 'get_issue', { issue: pinOnly.id });
 assert.deepEqual(pinOnlyDetail.issue.pin, { selector: 'header nav a', x: 0.3, y: 0.5 });
 assert.equal(pinOnlyDetail.issue.hasScreenshot, false);

 // Add and update screenshots on existing issues while preserving screenshot version history.
 await denied(read, 'update_issue_screenshot', { issue: pinOnly.id, screenshot: png });
 await denied(write, 'update_issue_screenshot', { issue: beta.id, screenshot: png });
 const v1 = await call(write, 'update_issue_screenshot', {
  issue: pinOnly.url,
  screenshot: 'data:image/png;base64,' + png,
  screenshotPin: { x: 0.25, y: 0.1, width: 0.2, height: 0.08 },
  viewport: { width: 1024, height: 768 }
 });
 assert.deepEqual(v1, { created: true, issueId: pinOnly.id, version: 1, appUrl: pinOnly.url, url: pinOnly.url });
 const v2 = await call(write, 'update_issue_screenshot', {
  issue: pinOnly.id,
  screenshot: png2,
  screenshotPin: { x: 0.3, y: 0.12 },
  viewport: { width: 1280, height: 720, scrollX: 0, scrollY: 40 }
 });
 assert.deepEqual(v2, { ...v1, version: 2 });
 const latestShot = await read.callTool({ name: 'get_issue_screenshot', arguments: { issue: pinOnly.id } });
 assert.deepEqual(latestShot.content, [{ type: 'image', mimeType: 'image/png', data: png2 }]);
 const firstShot = await read.callTool({ name: 'get_issue_screenshot', arguments: { issue: pinOnly.id, version: 1 } });
 assert.deepEqual(firstShot.content, [{ type: 'image', mimeType: 'image/png', data: png }]);
 await denied(read, 'get_issue_screenshot', { issue: pinOnly.id, version: 99 });
 const updatedDetail = await call(read, 'get_issue', { issue: pinOnly.id });
 assert.deepEqual(updatedDetail.issue.screenshotPin, { x: 0.3, y: 0.12 });
 assert.deepEqual(updatedDetail.issue.viewport, { width: 1280, height: 720, scrollX: 0, scrollY: 40 });
 assert.deepEqual((await store.screenshotHistory(await store.report(pinOnly.id))).map(s => s.version), [2, 1]);

 await t.test('screenshot retries preserve versions, activity and storage even after archival', async () => {
  const issue = pinned.id;
  const original = await store.report(issue);
  assert.equal(original.screenshotVersion, undefined);
  const authorId = String(user._id);
  const first = { version: 1, authorId, createdAt: original.createdAt.toISOString(), screenshotPin: pointShotPin, viewport: captureViewport };
  assert.deepEqual(pinnedDetail.screenshots, [first]);
  for (const version of [0, -1, 1.5]) {
   await denied(read, 'get_issue_screenshot', { issue, version }, /at version/);
  }
  const update = { issue, screenshot: png2, idempotencyKey: 'second-capture' };
  const before = await usedBytes();
  const activity = store.db.collection('reportActivity');
  const events = () => activity.countDocuments({ ...store.scope, reportId: issue });
  const initialEvents = await events();
  const saved = await call(write, 'update_issue_screenshot', update);
  assert.deepEqual(saved, { created: true, issueId: issue, version: 2, appUrl: pinned.url, url: pinned.url });
  const event = await activity.findOne({ ...store.scope, reportId: issue, kind: 'screenshot', version: 2 });
  assert.equal(event?.apiSubmitted, true);
  const second = { version: 2, authorId, createdAt: event!.createdAt.toISOString(), screenshotPin: null, viewport: null };
  const detail = await call(read, 'get_issue', { issue });
  assert.equal(detail.issue.screenshotPin, null);
  assert.equal(detail.issue.viewport, null);
  assert.deepEqual(detail.screenshots, [second, first]);
  const checkRetry = async (current: number, expectedBytes: number) => {
   assert.deepEqual(await call(write, 'update_issue_screenshot', update), { ...saved, created: false });
   assert.equal((await store.report(issue)).screenshotVersion, current);
   assert.equal(await events(), initialEvents + current - 1);
   assert.equal(await usedBytes(), expectedBytes);
  };
  const afterSecond = before + Buffer.byteLength(png2, 'base64');
  await checkRetry(2, afterSecond);
  const third = await call(write, 'update_issue_screenshot', { issue, screenshot: png });
  assert.equal(third.version, 3);
  await checkRetry(3, afterSecond + bytes.length);
  for (const [version, data] of [[1, png], [2, png2], [3, png]] as const) {
   const shot = await read.callTool({ name: 'get_issue_screenshot', arguments: { issue, version } });
   assert.deepEqual(shot.content, [{ type: 'image', mimeType: 'image/png', data }]);
  }
 });

 await t.test('MCP screenshot uploads respect the organization storage limit', async () => {
  // Run the same tool in-process so the billing override stays local to this test.
  const access = (await store.authenticateApiKey(writer.token))!;
  const server = createMcpServer(access, origin);
  const client = new Client({ name: 'quota-test', version: '1' });
  const [local, remote] = InMemoryTransport.createLinkedPair();
  const limitBytes = await usedBytes();
  const input = { screenshot: 'data:image/png;base64,' + png };
  try {
   await server.connect(remote);
   await client.connect(local);
   setBillingAdapter({ ...noopBillingAdapter, storageAllowance: async () => ({ limitBytes, planName: 'Test' }) });
   await assert.rejects(store.updateExternalScreenshot(access.apiKey, user, created.id, input),
    { status: 409, code: 'STORAGE_LIMIT_EXCEEDED' });
   await denied(client, 'update_issue_screenshot', { issue: created.id, ...input }, /exceed your organization’s storage limit/);
   assert.equal(await usedBytes(), limitBytes);
   assert.equal((await store.report(created.id)).hasScreenshot, false);
  } finally {
   setBillingAdapter(null);
   await client.close();
   await server.close();
  }
 });

 await t.test('MCP rejects malformed PNGs and excessive image dimensions', async () => {
  const header = (offset: number, value: number, height?: number) => {
   const copy = Buffer.from(bytes);
   copy.writeUInt32BE(value, offset);
   if (height !== undefined) copy.writeUInt32BE(height, 20);
   copy.writeUInt32BE(crc32(copy.subarray(12, 29)), 29);
   return copy.toString('base64');
  };
  for (const screenshot of [
   png.slice(0, -1), bytes.subarray(0, 24).toString('base64'),
   header(8, 12), header(12, 0x49444154), // IDAT instead of IHDR
   header(16, 0), header(20, 0), header(16, 20001), header(20, 20001), header(16, 10000, 10000)
  ]) {
   await denied(write, 'create_issue', { title: 'Invalid image', summary: 'Bad PNG', page: 'https://alpha.test/image', screenshot }, 'Invalid PNG');
  }
 });

 await t.test('MCP rejects zero remaining space and clamps DOMRect rounding at page and image edges', async () => {
  const base = { title: 'Edge pin', summary: 'Bottom right', page: 'https://alpha.test/edge', screenshot: png };
  const edge = { x: 1, y: 1, width: 1e-17, height: 1e-17 };
  await denied(write, 'create_issue', { ...base, pin: { selector: '#x', ...edge } }, /within element bounds/);
  await denied(write, 'create_issue', { ...base, screenshotPin: edge }, /within screenshot bounds/);
  const area = { x: 0.2, y: 0.3, width: 0.8 + 5e-7, height: 0.7 + 5e-7 };
  const clamped = { ...area, width: 1 - area.x, height: 1 - area.y };
  const result = await call(write, 'create_issue', { ...base, pin: { selector: '#x', ...area }, screenshotPin: area });
  const stored = await store.report(result.id);
  assert.deepEqual(stored.pin, { selector: '#x', ...clamped });
  assert.deepEqual(stored.screenshotPin, clamped);
 });

 await t.test('screenshot updates validate capture metadata, origin and file ownership', async () => {
  const update = { issue: pinOnly.id, screenshot: png };
  await denied(write, 'update_issue_screenshot', { ...update, screenshot: 'AAAA' }, 'Invalid PNG');
  await denied(write, 'update_issue_screenshot', { ...update, screenshotPin: { x: 0.8, y: 0, width: 0.3, height: 0.1 } }, /within screenshot bounds/);
  await denied(write, 'update_issue_screenshot', { ...update, viewport: { width: 800, height: 600, scrollY: 1 } }, /both scrollX and scrollY/);
  await denied(write, 'update_issue_screenshot', { ...update, issue: 'https://other.test/issues/' + pinOnly.id }, /Provide a pindrop issue ID/);
  const file = await store.db.collection('reports').insertOne({
   ...store.scope, projectId, fileFeedback: { fileId: '0123456789abcdef01234567' }, title: 'File feedback'
  });
  await denied(write, 'update_issue_screenshot', { ...update, issue: String(file.insertedId) }, /updated from the file viewer/);
 });

 // Reject invalid pin, marking, viewport, and screenshot combinations.
 const oversizedPng = Buffer.concat([Buffer.from(png, 'base64')], 2 * 1024 * 1024 + 1).toString('base64');
 for (const [invalid, expected] of [
  [{ title: 'Pin without page', summary: 'Missing URL.', pin: { selector: '#x', x: 0.5, y: 0.5 } }, /page/],
  [{ title: 'Pin on file URL', summary: 'Local file.', page: 'file:///tmp/a.pdf', pin: { selector: '#x', x: 0.5, y: 0.5 } }, /page URL is required/],
  [{ title: 'Half area pin', summary: 'Missing height.', page: 'https://alpha.test', pin: { selector: '#x', x: 0.5, y: 0.5, width: 0.2 } }, /both width and height/],
  [{ title: 'Overflow area pin', summary: 'Out of bounds.', page: 'https://alpha.test', pin: { selector: '#x', x: 0.8, y: 0.2, width: 0.3, height: 0.2 } }, /within element bounds/],
  [{ title: 'ScrollContent point', summary: 'Not an area.', page: 'https://alpha.test', pin: { selector: '#x', x: 0.5, y: 0.5, scrollContent: true } }, /scrollContent is only valid/],
  [{ title: 'Pin without shot', summary: 'No screenshot.', page: 'https://alpha.test', screenshotPin: { x: 0.5, y: 0.5 } }, /screenshot is required/],
  [{ title: 'Overflow shot mark', summary: 'Out of bounds.', page: 'https://alpha.test', screenshot: png, screenshotPin: { x: 0.7, y: 0.7, width: 0.4, height: 0.2 } }, /within screenshot bounds/],
  [{ title: 'Half scroll', summary: 'Missing scrollY.', page: 'https://alpha.test', viewport: { width: 800, height: 600, scrollX: 10 } }, /both scrollX and scrollY/],
  [{ title: 'JPEG shot', summary: 'Wrong MIME.', page: 'https://alpha.test', screenshot: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' }, /PNG screenshot too large or invalid/],
  [{ title: 'Truncated PNG', summary: 'Too short.', page: 'https://alpha.test', screenshot: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64') }, /Invalid PNG/],
  [{ title: 'Too big PNG', summary: 'Over 2 MiB.', page: 'https://alpha.test', screenshot: oversizedPng }, /Invalid PNG/],
 ] as const) {
  await denied(write, 'create_issue', invalid, expected);
 }

 await t.test('MCP limits reads by key and charges comments to the shared write budget', async () => {
  const rates = store.db.collection<{ _id: string; count: number }>('rates');
  const minute = Math.floor(Date.now() / 60000);
  for (const bucket of [minute, minute + 1]) {
   await rates.updateOne({ _id: hash('mcp-key:' + reader.key._id + ':' + bucket) }, { $set: { count: 300 } }, { upsert: true });
   await rates.updateOne({ _id: hash('mcp-write:' + writer.key._id + ':' + bucket) }, { $set: { count: 120 } }, { upsert: true });
  }
  const request = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_projects', arguments: {} } });
  assert.equal((await post(auth, request)).status, 429);
  assert.equal((await post({ 'X-API-Key': full.token }, request)).status, 200);
  assert.equal((await fetch(origin + '/api/v1/me', { headers: auth })).status, 200);
  await denied(write, 'add_comment', { issue, body: 'Rate limited' }, /Too many requests/);
 });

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
  const registrations = store.db.collection('mcpClients');
  const registered = { _id: oid(clientInformation.client_id) };
  const expiry = async () => (await registrations.findOne(registered))!.expiresAt;
  assert.ok((await expiry()).getTime() > Date.now() + 89 * 86400e3);
  assert.ok((await registrations.indexes()).some(i => i.key.expiresAt === 1 && i.expireAfterSeconds === 0));
  const nearExpiry = new Date(Date.now() + 60000);
  await registrations.updateOne(registered, { $set: { expiresAt: nearExpiry } });
  const options = { metadata, clientInformation, resource: endpoint };
  const { authorizationUrl, codeVerifier } = await startAuthorization(origin, {
   ...options, redirectUrl: redirectUri, state: 'test-state', scope: 'issues:read issues:read issues:read issues:write'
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
  assert.equal(consent.match(/name="issues:read"/g)?.length, 1);
  assert.ok(await expiry() > nearExpiry);
  assert.ok(consent.includes('connect to pindrop'));
  const account = consent.match(/name="account" value="([^"]+)"/)?.[1];
  assert.equal(account, user._id + ':' + store.organizationId);
  const oversized = await fetch(authorizationUrl, {
   method: 'POST', headers: { ...session, Origin: origin }, redirect: 'manual',
   body: new URLSearchParams({ decision: 'deny', pad: 'x'.repeat(16384) })
  });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers.get('connection'), 'close');
  const stale = await fetch(authorizationUrl, {
   method:'POST', headers:{Cookie:'feedback_session='+member.token,Origin:origin},redirect:'manual',
   body:new URLSearchParams({decision:'allow',account,projectId,'issues:read':'on'})
  });
  assert.equal(stale.status,409);
  const hour = Math.floor(Date.now() / 3600_000);
  for (const bucket of [hour, hour + 1]) {
   await store.db.collection<{ _id: string; count: number }>('rates').updateOne(
    { _id: hash('mcp-consent:' + member.user._id + ':' + bucket) }, { $set: { count: 30 } }, { upsert: true });
  }
  const throttled = await fetch(authorizationUrl, {
   method: 'POST', headers: { Cookie: 'feedback_session=' + member.token, Origin: origin }, redirect: 'manual',
   body: new URLSearchParams({ decision: 'deny' })
  });
  assert.equal(throttled.status, 429);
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
  const grants = store.db.collection('mcpGrants');
  const keys = store.db.collection('apiKeys');
  const count = await keys.countDocuments();
  await store.db.command({ collMod: 'mcpGrants', validator: { codeHash: { $exists: false } } });
  try {
   const failure = await fetch(authorizationUrl, {
    method: 'POST', headers: { ...session, Origin: origin, Accept: 'text/html' }, redirect: 'manual',
    body: new URLSearchParams({ decision: 'allow', account, projectId, 'issues:read': 'on' })
   });
   assert.equal(failure.status, 500);
   assert.equal(await keys.countDocuments(), count);
  } finally {
   await store.db.command({ collMod: 'mcpGrants', validator: {} });
  }
  const fresh = async () => ({ ...options, authorizationCode: (await decide('allow')).get('code')!, codeVerifier, redirectUri });
  for (const mismatch of [{ codeVerifier: 'a'.repeat(43) }, { redirectUri: 'https://other.test/callback' }]) {
   const request = await fresh();
   await assert.rejects(exchangeAuthorization(origin, { ...request, ...mismatch }));
   await assert.rejects(exchangeAuthorization(origin, request));
   assert.equal(await grants.countDocuments({ codeHash: hash(request.authorizationCode) }), 0);
  }
  for (const replay of ['code', 'refresh']) {
   const request = await fresh();
   const grant = (await grants.findOne({ codeHash: hash(request.authorizationCode) }))!;
   const issued = await exchangeAuthorization(origin, request);
   const rotation = { ...options, refreshToken: issued.refresh_token! };
   const current = await refreshAuthorization(origin, rotation);
   if (replay === 'code') await assert.rejects(exchangeAuthorization(origin, request));
   else await assert.rejects(refreshAuthorization(origin, rotation));
   assert.equal(await grants.findOne({ _id: grant._id }), null);
   assert.ok((await keys.findOne({ _id: grant.keyId }))?.revokedAt);
   assert.equal(await store.authenticateApiKey(current.access_token, endpoint.href), null);
   await assert.rejects(refreshAuthorization(origin, { ...options, refreshToken: current.refresh_token! }));
  }
  const removed = await fresh();
  const pending = (await grants.findOne({ codeHash: hash(removed.authorizationCode) }))!;
  await keys.updateOne({ _id: pending.keyId }, { $set: { organizationId: 'missing' } });
  await assert.rejects(exchangeAuthorization(origin, removed));
  const authorizationCode = (await decide('allow')).get('code')!;
  const exchange = { ...options, authorizationCode, codeVerifier, redirectUri };
  await registrations.updateOne(registered, { $set: { expiresAt: nearExpiry } });
  await assert.rejects(exchangeAuthorization(origin, { ...exchange, resource: origin + '/api/v1' }));
  const tokens = await exchangeAuthorization(origin, exchange);
  const stored = await store.db.collection('mcpGrants').findOne({});
  assert.ok(stored && !stored.codeHash);
  for (const credential of [tokens.access_token, tokens.refresh_token!, authorizationCode]) {
   assert.ok(!JSON.stringify(stored).includes(credential));
  }
  assert.ok(await expiry() > nearExpiry);
  assert.equal(tokens.scope, 'issues:read');
  const oauth = await connect(tokens.access_token);
  assert.deepEqual((await call(oauth, 'list_projects')).projects, [{ id: projectId, name: 'Alpha' }]);
  await denied(oauth, 'create_issue', summary);
  assert.equal((await fetch(origin + '/api/v1/me', { headers: { Authorization: 'Bearer ' + tokens.access_token } })).status, 401);
  const refresh = { ...options, refreshToken: tokens.refresh_token! };
  const renewed = await refreshAuthorization(origin, refresh);
  assert.equal(await store.authenticateApiKey(tokens.access_token, endpoint.href), null);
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
  const shared = await call(chat, 'create_issue', { title: 'Chat summary', summary: 'Please confirm the fix.', page: 'https://alpha.test/chat' });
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
  const outside = await separate.db.collection('reports').insertOne({ ...separate.scope, title: 'Private issue' });
  await denied(all, 'update_issue_screenshot', { issue: String(outside.insertedId), screenshot: png }, 'Issue not found');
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
  const personalUrl = origin + '/api/mcp-keys?scope=organization';
  const oauthUrl = origin + '/api/api-keys?kind=mcp&scope=organization';
  for (const url of [personalUrl, oauthUrl]) assert.equal((await fetch(url, { headers: account })).status, 403);
  assert.deepEqual(await (await fetch(personalUrl, { headers: session })).json(), [key]);
  for (const path of ['mcp-keys', 'api-keys']) {
   const personalKey = await (await issueKey({ name: 'Retire' })).json();
   const oauthKey = await store.createApiKey(member.user, { name: 'Retire connection', days: 30 }, 'mcp');
   const connections = await (await fetch(oauthUrl, { headers: session })).json();
   assert.ok(connections.some((item:any) => item._id === String(oauthKey.key._id) && !item.hash));
   assert.ok(connections.every((item:any) => item.prefix.startsWith('mcp_')));
   await assert.rejects(separate.revokeMcpKey(user, personalKey.key._id), /not found/);
   await assert.rejects(separate.revokeApiKey(user, String(oauthKey.key._id)), /not found/);
   assert.equal((await revoke(personalKey.key._id, session, path)).status, 200);
   assert.equal((await revoke(String(oauthKey.key._id), session, path)).status, 200);
   assert.equal(await store.authenticateApiKey(personalKey.token, endpoint.href), null);
   assert.deepEqual(await list(), [key]);
  }
  assert.equal((await revoke(String(full.key._id), session)).status, 404);
  const bearer = { Authorization: 'Bearer ' + token };
  assert.equal((await fetch(origin + '/api/v1/me', { headers: bearer })).status, 401);
  const rpc = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
   name: 'create_issue', arguments: { title: 'From a personal key', summary: 'Can we discuss this?', page: 'https://alpha.test/personal' }
  } });
  const issued = await post(bearer, rpc);
  assert.equal(issued.status, 200);
  assert.equal(issued.headers.get('mcp-session-id'), null);
  const result = (await issued.json()).result;
  const created = JSON.parse(result.content[0].text);
  assert.equal(created.appUrl, origin + '/issues/' + created.id);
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
