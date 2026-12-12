import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {spawn} from 'node:child_process';
import {Store} from '../src/lib/server/store.js';
import {bundledExtensionOrigin} from '../src/lib/server/bundled-extension.js';

test('existing devices cannot access projects, even with prior grants or workspace access',async()=>{
 const origin='http://localhost:5185',pepper='synthetic-project-routing-secret-32-bytes';
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect(),store=new Store(client.db('project_routing'));await store.init();process.env.AUTH_CODE_SECRET=pepper;
 const admin=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!.user;
 const home=await store.createProject(admin,{name:'Acme',origins:['https://acme.test']});
 const target=await store.createProject(admin,{name:'Catalogs',origins:['file:///D:/Shared/']});
 const closed=await store.createProject(admin,{name:'Private',origins:['file:///E:/Private/']});
 async function device(email:string){const invite=await store.createInvitation(admin,{projectId:String(home._id),rules:[email]});const code=await store.requestExtensionCode(invite.token,email);return (await store.exchangeExtensionCode(email,code!.code))!;}
 const internal=await device(admin.email),external=await device('reviewer@outside.test'),workspace=await device('approved@outside.test');
 const app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5185','--strictPort'],{env:{...process.env,APP_ENV:'development',PRIVATE_DEV_SETUP:'false',NODE_ENV:'development',AUTH_CODE_SECRET:pepper,APP_ORIGIN:origin,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'project_routing',ALLOWED_EMAIL_DOMAINS:'example.test',EXTENSION_WORKSPACE_EMAILS:'approved@outside.test'},stdio:'ignore'});
 const get=(token:string,path:string)=>fetch(origin+'/api/'+path,{headers:{Origin:bundledExtensionOrigin,Authorization:'Bearer '+token}});
 const post=(token:string,body:any)=>fetch(origin+'/api/reports',{method:'POST',headers:{Origin:bundledExtensionOrigin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const payload={projectId:String(target._id),page:'file:///D:/Shared/Book.pdf',title:'PDF feedback',environment:'production'};
 try{
  let ready=false;for(let i=0;i<150;i++){try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}if(ready)break;await new Promise(resolve=>setTimeout(resolve,100));}assert.ok(ready);
  const profileResponse=await fetch(origin+'/api/me',{method:'PATCH',headers:{Origin:bundledExtensionOrigin,Authorization:'Bearer '+external.token,'Content-Type':'application/json'},body:JSON.stringify({firstName:'External',lastName:'Reviewer',username:'reviewer',role:'admin',email:admin.email})});
  assert.equal(profileResponse.status,403);
  for(const {token} of [internal,workspace,external]){
   assert.ok(await store.device(token),'fixture has an unexpired device credential');
   for(const path of ['me','projects','users','reports?projectId='+home._id,'reports?projectId='+closed._id]){
    assert.equal((await get(token,path)).status,403);
   }
   assert.equal((await post(token,payload)).status,403);
   const noOrigin=await fetch(origin+'/api/projects',{headers:{'X-Fieldnote-Extension':bundledExtensionOrigin,Authorization:'Bearer '+token}});
   assert.equal(noOrigin.status,403);
  }
  assert.equal(await store.db.collection('reports').countDocuments(),0);
  await store.updateProject(admin,String(target._id),{memberEmails:[' REVIEWER@outside.test ','reviewer@outside.test']});
  assert.deepEqual((await store.project(String(target._id))).memberEmails,['reviewer@outside.test']);
  assert.equal((await get(external.token,'projects')).status,403);
  assert.equal((await post(external.token,payload)).status,403);
  const member=(await store.db.collection('users').findOne({email:'reviewer@outside.test'}))!;
  assert.ok((await store.mentionableUsers(String(target._id))).some(user=>user.email===member.email));
  assert.ok((await store.userProfile(String(member._id))).projects.some(project=>String(project._id)===String(target._id)));
  await assert.rejects(()=>store.updateProject({...admin,role:'member'},String(target._id),{memberEmails:[]}),/Admin role required/);
  await assert.rejects(()=>store.updateProject(admin,String(target._id),{memberEmails:['not an email']}),/Invalid email/);
  assert.deepEqual((await store.project(String(target._id))).memberEmails,['reviewer@outside.test']);
  await store.updateProject(admin,String(target._id),{memberEmails:[]});
  assert.equal((await post(external.token,payload)).status,403);
  const createProject=(token:string)=>fetch(origin+'/api/projects',{method:'POST',headers:{Origin:bundledExtensionOrigin,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({name:'Extension project',origins:['https://new-website.test']})});
  assert.equal((await createProject(external.token)).status,403);
  assert.equal((await createProject(workspace.token)).status,403);
  assert.equal((await createProject(internal.token)).status,403);
 }finally{if(app.exitCode===null){const done=new Promise(resolve=>app.once('exit',resolve));app.kill('SIGTERM');await done;}await client.close();await mongo.stop();}
});
