import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {Store,hash} from '../src/lib/server/store.js';
process.env.AUTH_CODE_SECRET='synthetic-legacy-regression-pepper-32bytes';

test('resend invalidates all legacy links for that email without removing other users links',async()=>{
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect();
 try{
  const store=new Store(client.db('legacy_resend'));await store.init();
  await store.db.collection('links').insertMany([
   {hash:hash('inert-legacy-first'),email:'legacy@example.test',expiresAt:new Date(Date.now()+60000)},
   {hash:hash('inert-legacy-second'),email:'legacy@example.test',expiresAt:new Date(Date.now()+60000)},
   {hash:hash('inert-legacy-unrelated'),email:'other@example.test',expiresAt:new Date(Date.now()+60000)}
  ]);
  const replacement=await store.issueChallenge(' LEGACY@example.test ');
  assert.ok(await store.consumeCode('legacy@example.test',replacement.code,''));
  assert.equal(await store.consumeLogin('inert-legacy-first',''),null);
  assert.equal(await store.consumeLogin('inert-legacy-second',''),null);
  assert.equal(await store.consumeLogin(replacement.token,''),null);
  assert.ok(await store.consumeLogin('inert-legacy-unrelated',''));
 }finally{await client.close();await mongo.stop();}
});
