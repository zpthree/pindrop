Object.assign(process.env,{APP_ENV:'development',NODE_ENV:'development',MAILPIT_API_URL:'',DEV_FILE_MAIL:'true',PRIVATE_DEV_SETUP:'true',AUTH_CODE_SECRET:'synthetic-store-fixture-pepper-32-bytes'});
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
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
 await Promise.all(Array.from({length:10},()=>store.rate('race-bucket',10,86400_000)));
 await assert.rejects(store.rate('race-bucket',10,86400_000),{status:429});
 const project=await store.createProject(auth.user,{name:'Concurrent feedback'});
 const id=String(project._id);
 await store.setVisitorFeedback(auth.user,id,true);
 const email='new-contact@example.test';
 const reports=await Promise.all(Array.from({length:10},(_,i)=>store.submitVisitorFeedback(id,{
  title:'Concurrent submission '+i,page:'https://example.test/',email
 })));
 assert.equal(new Set(reports.map(report=>String(report.reporterId))).size,1);
 assert.equal(await db.collection('contacts').countDocuments({...store.scope,email}),1);
 for(const offset of [Number.MAX_SAFE_INTEGER,1_000_000]){
  await assert.rejects(store.reportActivity(String(reports[0]._id),offset),{status:400});
 }
 const another = new Store(db); assert.equal((await another.session(auth.token))?.role,'admin');
 const expired = await store.issueLogin('other@example.test');
 await db.collection('links').updateMany({},{$set:{expiresAt:new Date(0)}});
 assert.equal(await store.consumeLogin(expired,'admin@example.test'),null);
 const member = await store.consumeLogin(await store.issueLogin('member@example.test'),'admin@example.test');
 assert.equal(member?.user.role,'member');
 await store.logout(auth.token); assert.equal(await store.session(auth.token),null);
 } finally { await client.close(); await mongo.stop(); }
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
