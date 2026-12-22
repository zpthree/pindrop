import {addTeammate} from './team-fixture.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {Store,hash} from '../src/lib/server/store.js';
Object.assign(process.env,{AUTH_CODE_SECRET:'synthetic-portal-extension-secret-32-bytes',ALLOWED_EMAIL_DOMAINS:'internal.test'});
test('workspace members can sign in to an extension with a short-lived, single-use application code',async()=>{
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}}),client=await new MongoClient(mongo.getUri()).connect();
 try{
  const store=new Store(client.db('portal_extension'));await store.init();
  const admin=(await store.consumeLogin(await store.issueLogin('admin@internal.test'),'admin@internal.test'))!.user;
  await addTeammate(store,'member@internal.test','admin@internal.test');
  const member=(await store.consumeLogin(await store.issueLogin('member@internal.test'),'admin@internal.test'))!.user;
  const project=await store.createProject(admin,{name:'Website'});
  const id=String(project._id);
  await assert.rejects(()=>store.portalExtensionCode({...member,guest:true},id));
  await assert.rejects(()=>store.portalExtensionCode({...member,email:'outsider@external.test'},id));
  await assert.rejects(()=>store.portalExtensionCode(member,'0'.repeat(24)));
  const code=await store.portalExtensionCode(member,id);assert.match(code.code,/^\d{8}$/);
  assert.ok(Math.abs(code.expiresAt.getTime()-Date.now()-15*60e3)<5000);
  const stored=await store.db.collection<any>('extensionCodes').findOne({_id:hash(member.email)});assert.ok(stored.codeHash);assert.equal(stored.code,undefined);
  assert.equal(await store.exchangeExtensionCode(admin.email,code.code),null);
  const device=await store.exchangeExtensionCode(member.email,code.code);assert.ok(device);
  assert.equal(await store.exchangeExtensionCode(member.email,code.code),null);
  assert.equal(await store.session(device.token),null);
  assert.equal(String((await store.device(device.token))!.userId),String(member._id));
  assert.ok(Math.abs(device.expiresAt.getTime()-Date.now()-7*86400e3)<5000);
  const devices=store.db.collection('devices');
  const other='2'.repeat(24);
  const {insertedId:adminDevice}=await devices.insertOne({...store.scope,userId:admin._id,hash:'admin',expiresAt:null});
  await devices.insertMany([
   {...store.scope,userId:member._id,hash:'expired',expiresAt:new Date(0)},
   {organizationId:other,userId:member._id,hash:'other',expiresAt:null}
  ]);
  const own=await store.listDevices(member);
  assert.deepEqual(own.map(item=>String(item._id)),[device.id]);
  assert.deepEqual(Object.keys(own[0]).sort(),['_id','createdAt','email','expiresAt','name','userId']);
  assert.equal((await store.listDevices(admin)).length,2);
  await assert.rejects(store.revoke(member,String(adminDevice)),{status:404});
  await assert.rejects(store.forOrganization(other).revoke(admin,device.id),{status:404});
  await store.revoke(member,device.id);assert.equal(await store.device(device.token),null);
  const expired=await store.portalExtensionCode(member,id);
  await store.db.collection<any>('extensionCodes').updateOne({_id:hash(member.email)},{$set:{expiresAt:new Date(0)}});
  assert.equal(await store.exchangeExtensionCode(member.email,expired.code),null);
 }finally{await client.close();await mongo.stop();}
});
