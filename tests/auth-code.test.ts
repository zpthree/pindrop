import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {Store,hash} from '../src/lib/server/store.js';
Object.assign(process.env,{APP_ENV:'development',NODE_ENV:'development',MAILPIT_API_URL:'',DEV_FILE_MAIL:'true',PRIVATE_DEV_SETUP:'true',AUTH_CODE_SECRET:'synthetic-test-pepper-only-32-bytes-minimum'});
async function fixture(run:(store:Store)=>Promise<void>){
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect();
 try{const store=new Store(client.db('auth_code'));await store.init();await run(store);}finally{await client.close();await mongo.stop();}
}
test('one email challenge has independent hash-only code and link with one atomic winner',()=>fixture(async store=>{
 const challenge=await store.issueChallenge(' ADMIN@example.test ');
 assert.ok(/^\d{6}$/.test(challenge.code));
 const doc=await store.db.collection('links').findOne({hash:hash(challenge.token)});
 assert.equal(doc?.email,'admin@example.test');assert.ok(typeof doc?.codeHash==='string');
 assert.ok(!JSON.stringify(doc).includes(challenge.token));assert.ok(!JSON.stringify(doc).includes('"'+challenge.code+'"'));
 const results=await Promise.all([store.consumeLogin(challenge.token,'admin@example.test'),store.consumeCode('admin@example.test',challenge.code,'admin@example.test')]);
 assert.equal(results.filter(Boolean).length,1);const auth=results.find(Boolean)!;
 assert.equal(auth.user.role,'admin');assert.equal((await store.session(auth.token))?.email,'admin@example.test');
 assert.equal(await store.consumeCode('admin@example.test',challenge.code,''),null);
 assert.equal(await store.db.collection('sessions').countDocuments({hash:auth.token}),0);
}));
test('concurrent initial sign-in requests leave one usable challenge',()=>fixture(async store=>{
 const email='concurrent@example.test';
 const challenges=await Promise.all(Array.from({length:10},()=>store.issueChallenge(email)));
 assert.equal(await store.db.collection('links').countDocuments({email}),1);
 const results=await Promise.all(challenges.map(({token})=>store.consumeLogin(token,'')));
 assert.equal(results.filter(Boolean).length,1);
}));
test('wrong email, expiry, resend, persistent five-attempt lock and legacy links',()=>fixture(async store=>{
 const first=await store.issueChallenge('member@example.test');
 assert.equal(await store.consumeCode('other@example.test',first.code,''),null);
 const wrong=first.code==='000000'?'000001':'000000';
 await Promise.all(Array.from({length:12},()=>new Store(store.db).consumeCode('member@example.test',wrong,'')));
 assert.equal((await store.db.collection('links').findOne({hash:hash(first.token)}))?.attempts,5);
 assert.equal(await store.consumeCode('member@example.test',first.code,''),null);
 assert.equal(await store.consumeLogin(first.token,''),null);
 const second=await store.issueChallenge('member@example.test');
 assert.ok(await store.consumeCode(' MEMBER@example.test ',second.code,'admin@example.test'));
 const old=await store.issueChallenge('resend@example.test');const fresh=await store.issueChallenge('resend@example.test');
 assert.equal(await store.consumeLogin(old.token,''),null);
 if(old.code!==fresh.code)assert.equal(await store.consumeCode('resend@example.test',old.code,''),null);
 assert.ok(await store.consumeLogin(fresh.token,''));
 const expired=await store.issueChallenge('expired@example.test');await store.db.collection('links').updateOne({hash:hash(expired.token)},{$set:{expiresAt:new Date(0)}});
 assert.equal(await store.consumeCode('expired@example.test',expired.code,''),null);assert.equal(await store.consumeLogin(expired.token,''),null);
 await store.db.collection('links').insertOne({hash:hash('synthetic-legacy-link'),email:'legacy@example.test',expiresAt:new Date(Date.now()+60000)});
 assert.equal((await store.consumeLogin('synthetic-legacy-link','admin@example.test'))?.user.role,'member');
 const races=await Promise.all(Array.from({length:12},()=>store.issueChallenge('race@example.test')));
 assert.equal(await store.db.collection('links').countDocuments({email:'race@example.test'}),1);
 const winners=await Promise.all(races.map(c=>store.consumeLogin(c.token,'')));assert.equal(winners.filter(Boolean).length,1);
}));
