import { approveCreator } from './team-fixture.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Store, hash } from '../src/lib/server/store.js';

const testExtensionOrigin = 'chrome-extension://' + 'b'.repeat(32);

const admin = 'owner@shared.test';
const domain = 'shared.test';
const pepper = 'synthetic-organization-test-secret-32-bytes';
Object.assign(process.env, { ALLOWED_EMAIL_DOMAINS: domain, AUTH_CODE_SECRET: pepper });
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const binary = { downloadDir: '.data/mongodb-binaries' };

test('upgrade retains original workspace and sessions once, excluding visitors and external reviewers', async () => {
 const mongo = await MongoMemoryServer.create({ binary });
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const db = client.db('upgrade');
  const store = new Store(db);
  const member = 'sam@shared.test';
  const users = await db.collection('users').insertMany([
   { email: admin, role: 'admin' }, { email: member, role: 'member' },
   { email: 'outside@partner.test', role: 'member' },
   { email: 'guest@shared.test', role: 'member', guest: true }
  ]);
  const projectId = String((await db.collection('projects').insertOne({ name: 'Existing site' })).insertedId);
  const reportId = String((await db.collection('reports').insertOne({ title: 'Existing issue', projectId, page: 'https://example.test/' })).insertedId);
  await db.collection('comments').insertOne({ reportId, body: 'Keep this' });
  await db.collection('sessions').insertOne({ userId: users.insertedIds[1], hash: hash('old-session'), expiresAt: new Date(Date.now()+60000) });
  await db.collection<any>('settings').insertOne({ _id: 'branding', appName: 'Old identity' });
  const token = 'fnk_' + 'a'.repeat(43);
  await db.collection('apiKeys').insertOne({ hash: hash(token), createdBy: users.insertedIds[0], expiresAt: null });
  await store.init();
  await store.init();
  assert.equal(await db.collection('organizations').countDocuments(), 1);
  assert.deepEqual(new Set(await store.memberEmails()), new Set([admin, member]));
  assert.equal((await store.session('old-session'))?.email, member);
  assert.equal((await store.authenticateApiKey(token))?.store.organizationId, store.organizationId);
  assert.equal((await store.detail(reportId)).comments[0].body, 'Keep this');
  assert.equal((await store.getBranding()).appName, 'Old identity');
  await assert.rejects(store.organizations.create(member, 'Separate team'), {status:403});
  await store.organizations.change(store.organizationId, admin, member, null);
  await approveCreator(store, member);
  const id = await store.organizations.create(member, 'Separate team');
  // An interrupted or malformed later write must never fall back to the original roster.
  await db.collection('projects').insertOne({ name: 'No tenant' });
  const separate = store.forOrganization(id);
  await store.consumeLogin(await store.issueLogin('new@shared.test'), admin);
  await store.init();
  assert.equal(await store.session('old-session'), null);
  assert.deepEqual(await store.memberEmails(), [admin]);
  assert.deepEqual(await separate.memberEmails(), [member]);
  assert.deepEqual(await separate.projects(), []);
  assert.equal((await store.projects()).length, 1);
  assert.deepEqual(await separate.reportComments(reportId).then(result => result.comments), []);
  assert.equal((await separate.getBranding()).appName, 'pindrop');
  assert.equal((await store.project(projectId)).name, 'Existing site');

  // Pre-upgrade guests kept their original ID when verified. Joining the
  // organization must not duplicate that identity in the team directory.
  const guestEmail = 'guest@shared.test';
  await store.organizations.invite(store.organizationId, admin, guestEmail, 'member');
  const promoted = await store.consumeLogin(await store.issueLogin(guestEmail), admin);
  assert.ok(promoted);
  await store.organizations.accept(store.organizationId, guestEmail);
  const matches = (await store.users()).filter(person => person._id.equals(promoted.user._id));
  assert.equal(matches.length, 1);
  assert.equal(matches[0].email, guestEmail);
  assert.ok(!(await separate.users()).some(person => person._id.equals(promoted.user._id)));
 } finally { await client.close(); await mongo.stop(); }
});

test('upgrading overlapping rosters stops without dropping either membership and can be retried', async () => {
 const mongo = await MongoMemoryServer.create({ binary });
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const store = new Store(client.db('overlap'));
  const teams = store.db.collection<{ _id: string; name: string; members: { email: string; role: string }[] }>('organizations');
  const other = '000000000000000000000002';
  await teams.createIndex({ 'members.email': 1 });
  await teams.insertMany([
   { _id: store.organizationId, name: 'Original workspace', members: [{ email: admin, role: 'admin' }] },
   { _id: other, name: 'Church', members: [{ email: 'pastor@shared.test', role: 'admin' }, { email: admin, role: 'member' }] }
  ]);
  const projects=store.db.collection('projects');
  const origins=['https://legacy.test'];
  const {insertedId}=await projects.insertOne({organizationId:store.organizationId,origins});
  await assert.rejects(store.init(), /duplicate organization memberships/);
  assert.deepEqual((await projects.findOne({_id:insertedId}))?.origins,origins);
  assert.equal(await teams.countDocuments({ 'members.email': admin }), 2);
  await teams.updateOne({ _id: other }, { $pull: { members: { email: admin } } });
  await store.init();
  assert.equal((await store.organizations.list(admin))[0].name, 'My organization');
  assert.deepEqual(await store.forOrganization(other).memberEmails(), ['pastor@shared.test']);
  assert.equal((await projects.findOne({_id:insertedId}))?.origins,undefined);
 } finally { await client.close(); await mongo.stop(); }
});

test('creation releases failed claims and recovers stale claims without racing revocation', async () => {
 const mongo = await MongoMemoryServer.create({ binary });
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const db = client.db('claims');
  const store = new Store(db);
  await store.init();
  await approveCreator(store, admin);
  const requests = db.collection('accessRequests');
  const { _id } = (await requests.findOne({ email: admin }))!;
  await db.command({ collMod: 'organizations', validator: { name: { $ne: 'Fail' } } });
  await assert.rejects(store.organizations.create(admin, 'Fail'), { code: 121 });
  assert.equal((await requests.findOne({ _id }))?.claimingAt, undefined);
  assert.equal(await store.organizations.canCreate(admin), true);
  await requests.updateOne({ _id }, { $set: { claimingAt: new Date() } });
  await assert.rejects(store.organizations.decideAccess(_id, 'revoke'), { status: 409 });
  await assert.rejects(store.organizations.create(admin, 'Concurrent'), { status: 403 });
  await requests.updateOne({ _id }, { $set: { claimingAt: new Date(0) } });
  const results = await Promise.allSettled(['Retry', 'Concurrent'].map(name => store.organizations.create(admin, name)));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(await requests.countDocuments(), 0);
 } finally { await client.close(); await mongo.stop(); }
});

test('concurrent creates and invitation acceptance only grant one membership', async () => {
 const mongo = await MongoMemoryServer.create({ binary });
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const store = new Store(client.db('race'));
  await store.init();
  const teams = store.organizations;
  const email = 'person@shared.test';
  await approveCreator(store, admin);
  const id = await teams.create(admin, 'Team');
  await teams.invite(id, admin, email, 'member');
  await approveCreator(store, email);
  await assert.rejects(teams.create(email, ''), {status:400});
  assert.equal(await teams.canCreate(email), true);
  const attempts = await Promise.allSettled([
   teams.accept(id, email), teams.create(email, 'Second'), teams.create(email.toUpperCase(), 'Third')
  ]);
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  for (const result of attempts) if (result.status === 'rejected') assert.ok([403,409].includes(result.reason.status));
  const joined = (await teams.list(email)).filter(team => !team.pending);
  assert.equal(joined.length, 1);
  assert.equal(await teams.canCreate(email), false);
  const auth = await store.consumeLogin(await store.issueLogin(email), admin);
  assert.equal(auth?.needsOrganization, false);
  assert.equal((await store.identity(auth!.token))?.active?.id, joined[0].id);
 } finally { await client.close(); await mongo.stop(); }
});

test('invites expire, can be revoked, and racing admin removals retain one administrator', async () => {
 const mongo = await MongoMemoryServer.create({ binary });
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const store = new Store(client.db('memberships'));
  await store.init();
  const teams = store.organizations, second = 'second@external.test';
  await approveCreator(store, admin);
  const id = await teams.create(admin, 'New team');
  await teams.invite(id, admin, second, 'admin');
  assert.equal(await teams.canSignIn(second), true);
  await teams.change(id, admin, second, null);
  assert.equal(await teams.canSignIn(second), false);
  await assert.rejects(teams.accept(id, second));
  await teams.invite(id, admin, second, 'admin');
  await store.db.collection<any>('organizations').updateOne({ _id:id, 'members.email':second }, { $set:{ 'members.$.expiresAt':new Date(0) } });
  assert.deepEqual(await teams.list(second), []);
  await assert.rejects(teams.change(id, admin, second, 'member'), { status: 404 });
  await teams.change(id, admin, second, null);
  assert.equal((await teams.team(id)).members.length, 1);
  await assert.rejects(teams.accept(id, second));
  await teams.invite(id, admin, second, 'admin');
  await teams.accept(id, second);
  const results = await Promise.allSettled([teams.change(id,admin,second,null), teams.change(id,second,admin,null)]);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  const remaining = (await teams.team(id)).members;
  assert.equal(remaining.length,1);
  assert.equal(remaining[0].role,'admin');
 } finally { await client.close(); await mongo.stop(); }
});

test('church team only sees its website, including direct URLs, API keys and files', async () => {
 const origin = 'http://localhost:5193';
 const mongo = await MongoMemoryServer.create({ binary });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('church'));
 const mail: any[] = [];
 const capture = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  mail.push(JSON.parse(body));
  res.end(JSON.stringify({ ID: 'fixture' }));
 });
 await new Promise<void>(resolve => capture.listen(0, '127.0.0.1', resolve));
 const port = (capture.address() as { port: number }).port;
 const app = spawn(process.execPath, ['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5193','--strictPort'], {
  env: { ...process.env, APP_ENV: 'staging', PRIVATE_DEV_SETUP: 'true', NODE_ENV: 'development', APP_ORIGIN: origin,
   MAILPIT_API_URL: 'http://127.0.0.1:' + port, BOOTSTRAP_ADMIN_EMAIL: admin,
   MONGODB_URI: mongo.getUri(), MONGODB_DATABASE: 'church' }, stdio: 'ignore'
 });
 type Headers = Record<string, string>;
 const request = (headers: Headers, path: string, method = 'GET', body?: any) => fetch(origin + path, {
  method, redirect: 'manual', headers: { Origin: origin, ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined
 });
 async function api(headers: Headers, path: string, method = 'GET', body?: any) {
  const response = await request(headers, '/api/' + path, method, body);
  assert.ok(response.ok, method + ' ' + path + ' returned ' + response.status);
  return response.json();
 }
 async function login(email: string, byCode = false) {
  const next = '/issues?status=all';
  await api({}, 'auth/request', 'POST', { email, next });
  const message = mail.at(-1);
  assert.equal(message.To[0].Email, email);
  const link = new URL(message.Text.split('\n')[1]);
  assert.equal(link.searchParams.get('next'), next);
  const response = byCode
   ? await request({}, '/api/auth/code', 'POST', { email, code: message.Text.match(/one-time code: (\d{6})/)[1] })
   : await request({}, '/api/auth/consume', 'POST', { token: link.searchParams.get('login') });
  assert.equal(response.status, 200);
  return { Cookie: response.headers.get('set-cookie')!.split(';')[0] };
 }
 const denied = async (headers: Headers, path: string, method = 'GET', body?: any) => {
  const res = await request(headers, path, method, body);
  assert.ok([401,403,404].includes(res.status), method + ' ' + path + ' returned ' + res.status);
  assert.doesNotMatch(await res.text(), /Office secrets|Confidential issue|Private comment/);
 };
 try {
  for (let i=0; i<150; i++) {
   try { if ((await request({}, '/api/me')).status === 401) break; } catch {}
   await new Promise(resolve => setTimeout(resolve, 100));
  }
  const owner = await login(admin);
  const office = (await api(owner, 'me')).organization.id;
  const officeSite = await api(owner, 'projects', 'POST', { name: 'Office secrets' });
  const issue = await api(owner, 'reports', 'POST', { projectId: officeSite._id, title: 'Confidential issue', page: 'https://office.test/', environment: 'test', screenshot: 'data:image/png;base64,' + png });
  const progress = { screenshot: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=' };
  await denied(owner, '/api/reports/' + issue._id + '/screenshot', 'POST', progress);
  await api(owner, 'reports/' + issue._id + '/comments', 'POST', { body: 'Private comment' });
  await api(owner, 'branding', 'PATCH', { appName: 'Private Office Brand' });
  const key = await api(owner, 'api-keys', 'POST', { name: 'Office API' });
  const file = await (await fetch(origin+'/api/uploads?projectId='+officeSite._id+'&name=office.png', {
   method:'POST', headers: { ...owner, Origin: origin, 'Content-Type':'application/octet-stream' }, body: Buffer.from(png,'base64')
  })).json();
  assert.ok(file.id, file.error || file.message);
  const guestHome = await request({}, '/');
  assert.equal(guestHome.status, 303);
  assert.equal(guestHome.headers.get('location'), '/login');
  const ownerHome = await request(owner, '/');
  assert.equal(ownerHome.status, 303);
  assert.equal(ownerHome.headers.get('location'), '/issues');
  const accessPage = await request({}, '/request-access');
  assert.equal(accessPage.status, 200);
  const accessHtml = await accessPage.text();
  assert.match(accessHtml, /Request/);
  assert.doesNotMatch(accessHtml, /Office secrets|Confidential issue|Private Office Brand|owner@shared.test|Original workspace/);

  const createRequest = async (email: string) => {
   await api({}, 'access-requests', 'POST', {email});
   const list = await api(owner,'access-requests');
   return list.requests.find((entry:any)=>entry.email===email)._id;
  };
  const decide = (id:string,decision:string)=>api(owner,'access-requests/'+id,'PATCH',{decision});
  const sameDomain = 'pastor@shared.test';
  const before = mail.length;
  await api({},'auth/request','POST',{email:sameDomain});
  assert.equal(mail.length,before,'the legacy domain cannot grant sign-in');
  const pastorRequest = await createRequest(sameDomain);
  assert.equal(mail.at(-1).To[0].Email,admin);
  assert.ok(mail.at(-1).Text.includes(origin+'/settings/access-requests'));
  assert.equal(await createRequest(sameDomain),pastorRequest);
  assert.equal(mail.length,before+1,'duplicate requests do not notify twice');
  await api({},'auth/request','POST',{email:sameDomain});
  assert.equal(mail.length,before+1,'pending requests do not grant sign-in');
  await denied({},'/api/access-requests');
  await denied({},'/api/access-requests/'+pastorRequest,'PATCH',{decision:'approve'});
  const ownerPage=await request(owner,'/settings/access-requests');
  assert.equal(ownerPage.status,200);
  assert.match(await ownerPage.text(),/pastor@shared.test/);
  assert.equal((await decide(pastorRequest,'approve')).delivered,true);
  assert.equal(mail.at(-1).To[0].Email,sameDomain);
  assert.match(mail.at(-1).Text,/verify your email/);
  assert.equal((await request(owner,'/api/access-requests/'+pastorRequest,'PATCH',{decision:'approve'})).status,409);
  const pastor = await login(sameDomain, true);
  assert.deepEqual((await api(pastor, 'organizations')).invitations, []);
  const resume = await request(pastor, '/login?next=/projects');
  assert.equal(resume.status, 303);
  assert.equal(resume.headers.get('location'), '/organizations?next=%2Fprojects');
  const chooser = await request(pastor, '/organizations');
  assert.doesNotMatch(await chooser.text(), /href="\/(issues|inbox|projects)"/);
  await denied(pastor, '/api/projects');
  await denied(pastor, '/api/organizations/'+office+'/select','POST',{});
  const { id: church } = await api(pastor, 'organizations', 'POST', { name: 'Grace Church' });
  assert.equal((await api(owner,'access-requests')).total,0);
  assert.equal((await api(owner,'access-requests')).organizations,2);
  assert.equal((await api(owner,'access-requests')).members,2);
  assert.equal((await api(pastor,'me')).siteOwner,false);
  await denied(pastor,'/api/access-requests');
  await denied(pastor,'/settings/access-requests');
  await denied(pastor,'/api/organizations/'+office+'/members','POST',{email:'outsider@shared.test',role:'admin'});
  await denied(owner,'/api/organizations/'+church+'/members','POST',{email:'outsider@shared.test',role:'admin'});
  const churchSite = await api(pastor, 'projects', 'POST', { name: 'Church website', organizationId: office });
  const note = await api(pastor, 'reports', 'POST', { projectId: churchSite._id, page: 'https://church.test/', title: 'Sunday service time', environment: 'test', organizationId: office });
  const members = 'organizations/'+church+'/members';
  await api(pastor, members, 'POST', { email: 'invited@shared.test', role: 'member' });
  assert.equal((await api(owner,'access-requests')).members,2,'invitations do not count as members');
  const independent = await createRequest('invited@shared.test');
  await denied(pastor,'/api/access-requests/'+independent,'PATCH',{decision:'approve'});
  await decide(independent,'approve');
  const invited = await login('invited@shared.test');
  const setup = await (await request(invited, '/organizations')).text();
  assert.match(setup, /Grace Church/);
  assert.match(setup, /Create organization/);
  await api(invited, 'organizations', 'POST', { name: 'Independent team' });
  const revoked = await createRequest('applicant@different.test');
  await decide(revoked,'approve');
  const applicant = await login('applicant@different.test');
  assert.equal((await api(applicant,'organizations')).canCreate,true);
  await decide(revoked,'revoke');
  assert.equal((await api(applicant,'organizations')).canCreate,false);
  await denied(applicant,'/api/organizations','POST',{name:'Revoked'});
  const declined = await createRequest('declined@different.test');
  const coadminEmail = 'coadmin@shared.test';
  await api(owner,'organizations/'+office+'/members','POST',{email:coadminEmail,role:'admin'});
  const coadmin = await login(coadminEmail);
  await api(coadmin,'organizations/'+office+'/accept','POST',{});
  assert.equal((await api(coadmin,'me')).user.role,'admin');
  for (const method of ['PATCH', 'DELETE']) {
   const result = await request(coadmin, '/api/organizations/'+office+'/members', method, {email: admin.toUpperCase(), role: 'member'});
   assert.equal(result.status, 409);
   assert.match(await result.text(), /site owner cannot/);
  }
  await denied(coadmin,'/api/access-requests');
  await denied(coadmin,'/api/access-requests/'+declined,'PATCH',{decision:'approve'});
  await decide(declined,'decline');
  assert.equal((await api(owner,'access-requests')).total,0);
  const volunteer = 'volunteer@external.test';
  await api(pastor, members, 'POST', { email: volunteer, role: 'member' });
  assert.match(mail.at(-1).Text, /Grace Church/);
  const team = await login(volunteer);
  assert.equal((await api(team, 'organizations')).canCreate, false);
  await denied(team, '/api/organizations', 'POST', { name: 'Separate workspace' });
  await denied(team, '/api/projects');
  await denied(owner, '/api/organizations/'+church+'/accept', 'POST', {});
  await api(team, 'organizations/'+church+'/accept','POST',{});
  await denied(team, '/api/organizations/'+church+'/accept','POST',{});
  await denied(team, '/api/'+members, 'POST', { email: admin, role: 'admin' });
  await denied(team, '/api/branding', 'PATCH', { appName: 'Wrong' });
  await denied(team, '/api/projects', 'POST', { name: 'Wrong' });
  const upload = (headers:Headers,projectId:string)=>fetch(origin+'/api/uploads?projectId='+projectId+'&name=test.png',{
   method:'POST',headers:{...headers,Origin:origin,'Content-Type':'application/octet-stream'},body:Buffer.from(png,'base64')
  });
  assert.equal((await upload(team,churchSite._id)).status,403);
  assert.equal((await upload(pastor,officeSite._id)).status,404);
  assert.equal((await request(team,'/auth/extension-callback?state='+'a'.repeat(64))).status,404);
  const person = (await api(team, 'me')).user;
  const ownerId = (await api(owner, 'me')).user._id;
  await api(pastor,'reports/'+note._id,'PATCH',{assigneeId:person._id});
  assert.equal((await api(team,'notifications')).total,1);
  assert.equal((await request(pastor,'/api/reports/'+note._id,'PATCH',{assigneeId:ownerId})).status,400);
  assert.deepEqual((await api(team,'reports')).map((r:any)=>r.title), ['Sunday service time']);
  assert.deepEqual(await api(team,'reports?projectId='+officeSite._id), []);
  assert.deepEqual((await api(team,'projects')).map((p:any)=>p.name), ['Church website']);
  assert.ok(!(await api(team,'users')).some((u:any)=>u._id===ownerId));
  assert.equal((await api(team,'branding')).appName,'pindrop');
  const inbox = await (await request(team,'/issues')).text();
  assert.match(inbox,/Sunday service time/);
  assert.doesNotMatch(inbox,/Office secrets|Confidential issue|Private Office Brand/);
  for (const path of ['/issues/'+issue._id, '/users/'+ownerId, '/api/users/'+ownerId, '/api/users/'+ownerId+'/avatar',
    '/api/reports/'+issue._id, '/api/reports/'+issue._id+'/screenshot', '/files/'+file.id, '/files/'+file.id+'/content']) await denied(team,path);
  await denied(team,'/api/reports/'+issue._id+'/screenshot?version=1');
  await denied(pastor,'/api/reports/'+issue._id+'/screenshot','POST',progress);
  await denied(team,'/api/reports/'+note._id+'/screenshot','POST',progress);
  await denied(pastor,'/api/reports/'+issue._id+'/comments','POST',{body:'Cross-team'});
  await denied(pastor,'/api/reports/'+issue._id,'PATCH',{status:'resolved'});
  await denied(pastor,'/api/reports/'+issue._id+'/approval','POST',{approved:true});
  await denied(pastor,'/api/projects/'+officeSite._id,'PATCH',{visitorFeedback:true});
  await denied(pastor,'/api/review-requests','POST',{projectId:officeSite._id,pages:[file.page],recipients:[volunteer]});
  await denied(pastor,'/api/api-keys/'+key.key._id,'DELETE',{});
  assert.deepEqual(await api(pastor,'api-keys'),[]);
  assert.equal((await api(owner,'reports/'+issue._id)).comments.length,1);
  const integration = { 'X-API-Key': key.token };
  assert.equal((await api(integration,'v1/issues')).total,1);
  assert.equal((await api(integration,'v1/projects')).projects.length,1);
  await denied(integration,'/api/v1/issues/'+note._id);
  await denied(integration,'/api/v1/issues/'+note._id+'/comments','POST',{body:'External'});
  await denied(integration,'/api/v1/issues/'+note._id+'/approval','POST',{approved:true});
  await denied(integration,'/api/v1/issues','POST',{projectId:churchSite._id,title:'Wrong'});

  // Visitors sharing a verified account address cannot expose that account or
  // another organization's submitted name, even across enabled public widgets.
  for (const [headers,projectId,page,name] of [
   [owner, officeSite._id, 'https://office.test/', 'Office visitor'],
   [pastor, churchSite._id, 'https://church.test/', 'Church visitor']
  ] as const) {
   await api(headers,'projects/'+projectId,'PATCH',{visitorFeedback:true});
   await api({},'visitor-feedback/'+projectId,'POST',{page,title:'Visitor note',email:admin,name});
  }
  const directory = await api(team,'users');
  assert.ok(directory.some((u:any)=>u.guest&&u.name==='Church visitor'));
  assert.ok(!directory.some((u:any)=>u._id===ownerId||u.name==='Office visitor'));
  await denied(owner,'/api/reports/'+note._id+'/mentions','POST',{query:'',after:''});
  const accounts=(await api(team,'reports/'+note._id)).mentionable;
  const {guests}=await api(team,'reports/'+note._id+'/mentions','POST',{query:'',after:''});
  const choices=[...accounts,...guests];
  assert.deepEqual(choices.slice(0,-1).map((u:any)=>u.email).sort(),['pastor@shared.test',volunteer]);
  assert.equal(choices.at(-1)._id,directory.find((u:any)=>u.name==='Church visitor')._id);
  assert.equal(choices.at(-1).email,admin);

  const mailCount = mail.length;
  const invite = (email: string) => request(pastor, '/api/'+members, 'POST', { email, role: 'member' });
  const suppressed = await invite(admin);
  assert.equal(suppressed.status, 201);
  assert.equal(mail.length, mailCount);
  assert.ok(!(await api(pastor, 'organizations')).members.some((seat:any) => seat.email === admin));
  const sent = await invite('another@shared.test');
  assert.equal(sent.status, 201);
  assert.deepEqual(await suppressed.json(), await sent.json());
  assert.equal(mail.length, mailCount + 1);
  for (const email of [volunteer, 'another@shared.test', 'invited@shared.test']) assert.equal((await invite(email)).status, 409);
  assert.equal((await request(owner,'/api/organizations','POST',{name:'Second team'})).status,409);
  await denied(owner,'/api/organizations/'+church+'/accept','POST',{});
  await denied(owner,'/api/organizations/'+office+'/select','POST',{});
  const memberSettings = await (await request(team,'/settings/profile')).text();
  assert.doesNotMatch(memberSettings,/Organization settings|White-labeling|href="\/settings\/organization/);
  for (const path of ['/settings/organization','/settings/organization/members','/settings/white-labeling']) {
   await denied(team,path);
   assert.equal((await request(pastor,path)).status,200);
  }
  assert.equal((await api(team,'organizations')).members,undefined);
  assert.equal((await api(pastor,'me')).organization.sessionDays,7);
  await denied(team,'/api/organizations/'+church+'/session-duration','PATCH',{sessionDays:14});
  await denied(owner,'/api/organizations/'+church+'/session-duration','PATCH',{sessionDays:14});
  assert.equal((await request(pastor,'/api/organizations/'+church+'/session-duration','PATCH',{sessionDays:0})).status,400);
  assert.deepEqual(await api(pastor,'organizations/'+church+'/session-duration','PATCH',{sessionDays:14}),{sessionDays:14});
  assert.equal((await api(pastor,'me')).organization.sessionDays,14);
  assert.equal((await api(owner,'me')).organization.sessionDays,7);
  assert.deepEqual(await api(pastor,'organizations/'+church+'/session-duration','PATCH',{sessionDays:null}),{sessionDays:null});
  assert.equal((await api(pastor,'me')).organization.sessionDays,null);
  await api({},'auth/request','POST',{email:volunteer});
  const unlimitedToken=new URL(mail.at(-1).Text.match(/https?:\/\/\S+/)![0]).searchParams.get('login');
  const unlimitedRes=await request({},'/api/auth/consume','POST',{token:unlimitedToken});
  assert.equal(unlimitedRes.status,200);
  assert.match(unlimitedRes.headers.get('set-cookie')||'',/Max-Age=34560000/);
  await api(pastor,'branding','PATCH',{appName:'Grace Church Feedback'});
  assert.equal((await api(team,'branding')).appName,'Grace Church Feedback');
  assert.equal((await api(owner,'branding')).appName,'Private Office Brand');
  const notification = (await api(team,'notifications')).notifications[0];
  assert.equal(notification.reportTitle,'Sunday service time');
  await denied(team,'/api/api-keys');
  await denied(team,'/api/extension/sign-in','POST',{projectId:churchSite._id});
  const bearer = { Origin:testExtensionOrigin, Authorization:'Bearer '+'a'.repeat(43) };
  await denied(bearer,'/api/projects');
  await denied(bearer,'/api/reports/'+issue._id);
  assert.equal((await api(owner,'me')).user.role,'admin');
  assert.equal((await api(owner,'reports/'+issue._id)).report.title,'Confidential issue');
  assert.deepEqual(await api(owner,'devices'), []);
  assert.equal((await api(owner,'notifications')).total,0);
  await denied(owner,'/api/notifications/'+notification._id,'PATCH',{read:true});
  await denied(bearer,'/api/me');
  await api(pastor,members,'PATCH',{email:volunteer,role:'admin'});
  const churchKey = await api(team,'api-keys','POST',{name:'Church key'});
  const { _id: userId } = (await store.db.collection('users').findOne({ email: volunteer }))!;
  const keys = store.db.collection('apiKeys');
  await keys.insertMany(['pdm_', 'mcp_'].map(prefix => ({ organizationId: church, createdBy: userId, prefix, hash: hash(prefix) })));
  const liveKeys = () => keys.countDocuments({ organizationId: church, createdBy: userId, revokedAt: { $exists: false } });
  await api(pastor,members,'PATCH',{email:volunteer,role:'member'});
  assert.equal(await liveKeys(), 2);
  await denied({'X-API-Key':churchKey.token},'/api/v1/issues');
  await api(pastor,members,'PATCH',{email:volunteer,role:'admin'});
  await denied({'X-API-Key':churchKey.token},'/api/v1/issues');
  const sessions = store.db.collection('sessions');
  await sessions.insertMany([office, null].map(organizationId => ({ userId, organizationId, hash: hash(String(organizationId)) })));
  await api(pastor,members,'DELETE',{email:volunteer});
  assert.equal(await liveKeys(), 0);
  assert.deepEqual((await sessions.find({ userId }).toArray()).map(s => s.organizationId), [office]);
  await denied(bearer,'/api/projects');
  await denied(team,'/api/reports');
  await api(team,'auth/logout','POST',{});
  await denied(team,'/api/organizations');
  assert.equal((await request(pastor,'/api/'+members,'DELETE',{email:'pastor@shared.test'})).status,409);
 } finally {
  if(app.exitCode===null){const done=new Promise(resolve=>app.once('exit',resolve));app.kill('SIGTERM');await done;}
  capture.close(); await client.close(); await mongo.stop();
 }
});
