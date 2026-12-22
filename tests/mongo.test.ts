Object.assign(process.env,{APP_ENV:'development',NODE_ENV:'development',MAILPIT_API_URL:'',DEV_FILE_MAIL:'true',PRIVATE_DEV_SETUP:'true',AUTH_CODE_SECRET:'synthetic-store-fixture-pepper-32-bytes'});
import { createHash } from 'node:crypto';
import { authorizationRequest, issueCode, exchangeToken } from '../src/lib/server/mcp-oauth.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Collection, MongoClient, MongoServerError } from 'mongodb';
import { retryUpsert } from '../src/lib/server/mongo.js';
import { Store } from '../src/lib/server/store.js';
test('real Mongo: atomic magic links, expiry, hashed sessions and explicit admin', async () => {
 // Match the bundled portal account. Startup migrations must work without admin access.
 const mongo = await MongoMemoryServer.create({
  binary:{downloadDir:'.data/mongodb-binaries'},
  auth:{enable:true,extraUsers:[{
   database:'acceptance',createUser:'pindrop',pwd:'synthetic-app-password',roles:[{role:'readWrite',db:'acceptance'}]
  }]}
 });
 const client = new MongoClient(mongo.getUri('acceptance'),{auth:{username:'pindrop',password:'synthetic-app-password'}});
 try {
 await client.connect();
 await assert.rejects(client.db('other').collection('users').findOne({}),{code:13});
 const db = client.db('acceptance'); const store = new Store(db); await store.init();
 const token = await store.issueLogin('admin@example.test');
 const results = await Promise.all([store.consumeLogin(token,'admin@example.test'),store.consumeLogin(token,'admin@example.test')]);
 assert.equal(results.filter(Boolean).length,1);
 const auth = results.find(Boolean)!;
 assert.equal(auth.user.role,'admin');
 assert.equal((await store.session(auth.token))?.email,'admin@example.test');
 assert.equal(await db.collection('sessions').countDocuments({hash:auth.token}),0);
 const indexKeys=(await db.collection('notifications').indexes()).map(index=>Object.keys(index.key).join(','));
 assert.ok(indexKeys.includes('organizationId,reportId,commentId'));
 const expected = {
  devices:['organizationId_1'],sessions:['userId_1_organizationId_1','organizationId_1_expiresAt_1'],
  invitations:['organizationId_1_kind_1_createdAt_-1','organizationId_1_proofId_1'],links:['email_1'],
  screenshotHistory:['organizationId_1_reportId_1_externalId_1'],mcpGrants:['usedCodeHash_1','previousRefreshHash_1'],
  uploads:['organizationId_1_projectId_1'],accessRequests:['requestedAt_-1__id_-1']
 };
 for(const [collection,names] of Object.entries(expected)){
  const indexes=await db.collection(collection).indexes();
  for(const name of names)assert.ok(indexes.some(index=>index.name===name),collection+'.'+name);
 }
 const clients=db.collection('mcpClients');
 const redirect_uri='https://client.test/callback';
 const {insertedId}=await clients.insertOne({redirect_uris:[redirect_uri]});
 const client_id=String(insertedId),code_verifier='a'.repeat(43);
 const params=new URLSearchParams({client_id,redirect_uri,response_type:'code',code_challenge_method:'S256',
  code_challenge:createHash('sha256').update(code_verifier).digest('base64url')});
 const request=await authorizationRequest(store,params);
 assert.ok((await clients.findOne({_id:insertedId}))?.expiresAt>new Date());
 const {key}=await store.createApiKey(auth.user,{name:'Legacy client',days:30,scopes:request.scopes},'mcp');
 const code=await issueCode(store,request,String(key._id));
 await clients.updateOne({_id:insertedId},{$unset:{expiresAt:''}});
 const result=await exchangeToken(store,new URLSearchParams({client_id,redirect_uri,code,code_verifier,grant_type:'authorization_code'}));
 assert.equal(result.token_type,'Bearer');
 assert.ok((await clients.findOne({_id:insertedId}))?.expiresAt>new Date());
 await clients.updateOne({_id:insertedId},{$set:{expiresAt:new Date(0)}});
 await assert.rejects(authorizationRequest(store,params),{status:400});
 await Promise.all(Array.from({length:10},()=>store.rate('race-bucket',10,86400_000)));
 await assert.rejects(store.rate('race-bucket',10,86400_000),{status:429});
 const project=await store.createProject(auth.user,{name:'Concurrent feedback'});
 const id=String(project._id);
 const badSearch=new URLSearchParams('q=a%00b');
 await assert.rejects(store.projectFiles(id,badSearch),{status:400});
 await assert.rejects(store.listFolderConnections(badSearch),{status:400});
 const proof=await store.createProof(auth.user,{projectId:id,title:'Search',pages:['https://example.test/']});
 await assert.rejects(store.proofRevisionChoices(auth.user,String(proof._id),'a\0b'),{status:400});
 await store.setVisitorFeedback(auth.user,id,true);
 const email='new-contact@example.test';
 const reports=await Promise.all(Array.from({length:10},(_,i)=>store.submitVisitorFeedback(id,{
  title:'Concurrent submission '+i,page:'https://example.test/',email
 })));
 assert.equal(new Set(reports.map(report=>String(report.reporterId))).size,1);
 assert.equal(await db.collection('contacts').countDocuments({...store.scope,email}),1);
 const reportId=String(reports[0]._id);
 for(const offset of [Number.MAX_SAFE_INTEGER,100_001]){
  const query=new URLSearchParams({offset:String(offset)});
  await assert.rejects(store.reportPage(query),{status:400});
  await assert.rejects(store.reports(query),{status:400});
  await assert.rejects(store.reportComments(reportId,offset),{status:400});
  await assert.rejects(store.reportActivity(String(reports[0]._id),offset),{status:400});
 }
 await assert.rejects(store.userProfile(String(auth.user._id),2001),{status:400});
 await assert.rejects(store.organizations.accessOverview(2001),{status:400});
 const root=await store.addComment(auth.user,reportId,'Thread');
 const parentId=String(root._id);
 await db.collection('comments').insertMany(Array.from({length:2001},(_,i)=>({
  ...store.scope,reportId,parentId,body:'Reply '+i,createdAt:new Date(i)
 })));
 assert.equal((await store.reportActivity(reportId)).activity.filter(entry=>entry.parentId===parentId).length,2000);
 const another = new Store(db); assert.equal((await another.session(auth.token))?.role,'admin');
 const expired = await store.issueLogin('other@example.test');
 await db.collection('links').updateMany({},{$set:{expiresAt:new Date(0)}});
 assert.equal(await store.consumeLogin(expired,'admin@example.test'),null);
 const member = await store.consumeLogin(await store.issueLogin('member@example.test'),'admin@example.test');
 assert.equal(member?.user.role,'member');
 await store.logout(auth.token); assert.equal(await store.session(auth.token),null);
 } finally { await client.close(); await mongo.stop(); }
});

test('organization upgrade retries competing legacy contact and roster inserts', async t => {
 const mongo = await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const store = new Store(client.db('upgrade_retry'));
  const guest = await store.db.collection('users').insertOne({email:'visitor@example.test',guest:true});
  const writes = t.mock.method(Collection.prototype,'updateOne');
  const duplicate = async () => { throw new MongoServerError({code:11000,message:'concurrent upsert'}); };
  writes.mock.mockImplementationOnce(duplicate,0);
  writes.mock.mockImplementationOnce(duplicate,2);
  await store.organizations.upgrade();
  assert.equal(writes.mock.callCount(),4);
  writes.mock.restore();
  assert.ok(await store.db.collection('contacts').findOne({...store.scope,_id:guest.insertedId}));
  assert.ok(await store.organizations.team(store.organizationId));
 } finally {
  await client.close();
  await mongo.stop();
 }
});

test('failed store initialization can be retried and concurrent callers share the retry', async () => {
 const { getStore } = await import('../src/lib/server/db.js');
 const previous = process.env.MONGODB_URI;
 try {
  delete process.env.MONGODB_URI;
  await assert.rejects(getStore(), /MONGODB_URI must be configured/);
  process.env.MONGODB_URI = 'invalid-uri';
  const retry = getStore();
  assert.equal(getStore(), retry);
  await assert.rejects(retry, /Invalid scheme/);
 } finally {
  if (previous === undefined) delete process.env.MONGODB_URI;
  else process.env.MONGODB_URI = previous;
 }
});

test('upserts retry duplicate keys at most twice and never retry other failures', async () => {
 for (const code of [11000, 91]) {
  let attempts = 0;
  await assert.rejects(retryUpsert(async () => {
   attempts++;
   throw new MongoServerError({ code, message: 'write failed' });
  }), { code });
  assert.equal(attempts, code === 11000 ? 3 : 1);
 }
});
