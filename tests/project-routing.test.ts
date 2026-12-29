import {approveCreator} from './team-fixture.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {spawn} from 'node:child_process';
import {Store} from '../src/lib/server/store.js';

const testExtensionId='b'.repeat(32);
const testExtensionOrigin='chrome-extension://'+testExtensionId;

test('browser devices respect team boundaries and removal, and legacy devices remain blocked',async()=>{
 const origin='http://localhost:5185',pepper='synthetic-project-routing-secret-32-bytes';
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect(),store=new Store(client.db('project_routing'));await store.init();process.env.AUTH_CODE_SECRET=pepper;
 const admin=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!.user;
 const home=await store.createProject(admin,{name:'Acme'});
 const target=await store.createProject(admin,{name:'Catalogs'});
 const closed=await store.createProject(admin,{name:'Private'});
 async function device(email:string){const invite=await store.createInvitation(admin,{projectId:String(home._id),rules:[email]});const code=await store.requestExtensionCode(invite.token,email);return (await store.exchangeExtensionCode(email,code!.code))!;}
 const internal=await device(admin.email),external=await device('reviewer@outside.test'),workspace=await device('approved@outside.test');
 const app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5185','--strictPort'],{env:{...process.env,APP_ENV:'development',PRIVATE_DEV_SETUP:'true',CHROME_EXTENSION_IDS:testExtensionId,NODE_ENV:'development',AUTH_CODE_SECRET:pepper,APP_ORIGIN:origin,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'project_routing',ALLOWED_EMAIL_DOMAINS:'example.test',EXTENSION_WORKSPACE_EMAILS:'approved@outside.test'},stdio:'ignore'});
 const get=(token:string,path:string)=>fetch(origin+'/api/'+path,{headers:{Origin:testExtensionOrigin,Authorization:'Bearer '+token}});
 const post=(token:string,body:any)=>fetch(origin+'/api/reports',{method:'POST',headers:{Origin:testExtensionOrigin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const payload={projectId:String(target._id),page:'file:///D:/Shared/Book.pdf',title:'PDF feedback',environment:'production'};
 try{
  let ready=false;for(let i=0;i<150;i++){try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}if(ready)break;await new Promise(resolve=>setTimeout(resolve,100));}assert.ok(ready);
  const {issueDevice}=await import('../src/lib/server/extension-api.js');
  const browser=await issueDevice(store,admin,store.organizationId);
  assert.equal((await get(browser.token,'projects')).status,200);
  await approveCreator(store,'another@example.test');
  const otherTeam=await store.organizations.create('another@example.test','Second team');
  const otherStore=store.forOrganization(otherTeam);
  const outsider=(await store.consumeLogin(await store.issueLogin('another@example.test'),''))!.user;
  const otherProject=await otherStore.createProject(outsider,{name:'Other project'});
  const otherReport=await otherStore.createReport(outsider,{...payload,projectId:String(otherProject._id)});
  assert.equal((await get(browser.token,'reports/'+otherReport._id)).status,404);
  assert.equal((await post(browser.token,{...payload,projectId:String(otherProject._id)})).status,404);
  await store.organizations.invite(store.organizationId,admin.email,'member@example.test','member');
  await store.organizations.accept(store.organizationId,'member@example.test');
  const member=(await store.consumeLogin(await store.issueLogin('member@example.test'),''))!.user;
  const memberDevice=await issueDevice(store,member,store.organizationId);
  assert.equal((await get(memberDevice.token,'projects')).status,200);
  await store.organizations.change(store.organizationId,admin.email,member.email,null);
  assert.equal((await get(memberDevice.token,'projects')).status,401);
  const profileResponse=await fetch(origin+'/api/me',{method:'PATCH',headers:{Origin:testExtensionOrigin,Authorization:'Bearer '+external.token,'Content-Type':'application/json'},body:JSON.stringify({firstName:'External',lastName:'Reviewer',username:'reviewer',role:'admin',email:admin.email})});
  assert.equal(profileResponse.status,401);
  for(const {token} of [internal,workspace,external]){
   assert.ok(await store.device(token),'fixture has an unexpired device credential');
   for(const path of ['me','projects','users','reports?projectId='+home._id,'reports?projectId='+closed._id]){
    assert.equal((await get(token,path)).status,path==='users'?403:401);
   }
   assert.equal((await post(token,payload)).status,401);
   const noOrigin=await fetch(origin+'/api/projects',{headers:{'X-Fieldnote-Extension':testExtensionOrigin,Authorization:'Bearer '+token}});
   assert.equal(noOrigin.status,401);
  }
  assert.equal(await store.db.collection('reports').countDocuments(store.scope),0);
  await store.updateProject(admin,String(target._id),{memberEmails:[' REVIEWER@outside.test ','reviewer@outside.test']});
  assert.deepEqual((await store.project(String(target._id))).memberEmails,['reviewer@outside.test']);
  assert.equal((await get(external.token,'projects')).status,401);
  assert.equal((await post(external.token,payload)).status,401);
  const reviewer=(await store.db.collection('users').findOne({email:'reviewer@outside.test'}))!;
  assert.ok((await store.mentionableUsers(String(target._id))).some(user=>user.email===reviewer.email));
  assert.ok((await store.userProfile(String(reviewer._id))).projects.some(project=>String(project._id)===String(target._id)));
  await assert.rejects(()=>store.updateProject({...admin,role:'member'},String(target._id),{memberEmails:[]}),/Admin role required/);
  await assert.rejects(()=>store.updateProject(admin,String(target._id),{memberEmails:['not an email']}),/Invalid email/);
  assert.deepEqual((await store.project(String(target._id))).memberEmails,['reviewer@outside.test']);
  await store.updateProject(admin,String(target._id),{memberEmails:[]});
  assert.equal((await post(external.token,payload)).status,401);
  const createProject=(token:string)=>fetch(origin+'/api/projects',{method:'POST',headers:{Origin:testExtensionOrigin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({name:'Extension project'})});
  assert.equal((await createProject(external.token)).status,401);
  assert.equal((await createProject(workspace.token)).status,401);
  assert.equal((await createProject(internal.token)).status,401);
 }finally{if(app.exitCode===null){const done=new Promise(resolve=>app.once('exit',resolve));app.kill('SIGTERM');await done;}await client.close();await mongo.stop();}
});
