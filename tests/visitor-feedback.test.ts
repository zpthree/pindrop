import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient,ObjectId} from 'mongodb';
import {spawn} from 'node:child_process';
import {Store} from '../src/lib/server/store.js';

test('website visitors can submit only to enabled projects without access to private feedback',async()=>{
 const origin='http://localhost:5178';
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect();const store=new Store(client.db('visitor_feedback'));await store.init();
 const pepper='synthetic-visitor-test-secret-32-bytes';process.env.AUTH_CODE_SECRET=pepper;
 const admin=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!;
 const project=await store.createProject(admin.user,{name:'Visitor project',origins:['https://website.test']});
 const other=await store.createProject(admin.user,{name:'Private project',origins:['https://other.test']});
 const id=String(project._id);
 const app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5178','--strictPort'],{env:{...process.env,APP_ENV:'development',NODE_ENV:'development',AUTH_CODE_SECRET:pepper,APP_ORIGIN:origin,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'visitor_feedback',ALLOWED_EMAIL_DOMAINS:'example.test'},stdio:'ignore'});
 const post=(path:string,body:any,extra:Record<string,string>={},method='POST')=>fetch(origin+'/api/'+path,{method,headers:{Origin:origin,'Content-Type':'application/json',...extra},body:JSON.stringify(body)});
 const submission={title:'The button is hard to read',description:'Please increase contrast.',page:'https://website.test/products',email:'Alex@EXAMPLE.TEST',name:'Alex'};
 try{
  let ready=false;for(let i=0;i<150;i++){try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}if(ready)break;await new Promise(resolve=>setTimeout(resolve,100));}assert.ok(ready);
  assert.equal((await post('visitor-feedback/'+id,submission)).status,404);
  assert.equal((await fetch(origin+'/widget/'+id)).status,404);
  assert.equal((await post('projects/'+id,{visitorFeedback:true},{},'PATCH')).status,401);
  const cookie={Cookie:'feedback_session='+admin.token};
  assert.equal((await post('projects/'+id,{visitorFeedback:true},cookie,'PATCH')).status,200);
  const locations=['https://website.test','file:///D:/Shared/Projects/2%20Guides/Catalogs/Sample%20catalog/2027/'];
  assert.equal((await post('projects/'+id,{origins:locations},{},'PATCH')).status,401);
  const locationUpdate=await post('projects/'+id,{origins:locations},cookie,'PATCH');assert.equal(locationUpdate.status,200);
  const updated=await locationUpdate.json();assert.deepEqual(updated.origins,locations);assert.equal(updated.visitorFeedback,true);
  assert.equal((await post('projects/'+id,{origins:[]},cookie,'PATCH')).status,400);
  assert.equal((await post('projects/'+id,{origins:['javascript:alert(1)'],visitorFeedback:false},cookie,'PATCH')).status,400);
  assert.deepEqual((await store.project(id)).origins,locations);assert.equal((await store.project(id)).visitorFeedback,true);
  await assert.rejects(()=>store.updateProject({...admin.user,role:'member'},id,{origins:locations}),/Admin role required/);
  const script=await fetch(origin+'/widget/'+id);assert.equal(script.status,200);assert.match(script.headers.get('content-type')||'',/javascript/);
  const scriptText=await script.text();assert.ok(scriptText.includes('Visitor project')===false);assert.ok(!scriptText.includes(admin.token));assert.ok(!scriptText.includes(locations[1]));
  const landing=await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent(submission.page));assert.equal(landing.status,200);
  assert.match(landing.headers.get('content-security-policy')||'',/frame-ancestors 'self' https:\/\/website.test/);
  const html=await landing.text();assert.ok(html.includes('No account needed'));assert.ok(!html.includes('Email code'));
  assert.equal((await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent('https://other.test/'))).status,403);
  assert.equal((await post('visitor-feedback/'+id,{...submission,page:'https://evil.test/'})).status,403);
  assert.equal((await post('visitor-feedback/'+id,submission,{Origin:'https://evil.test'})).status,403);
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:''})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,email:undefined})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,email:'invalid'})).status,400);
  const pin={selector:'#checkout',x:0.25,y:0.75};
  const screenshot='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const screenshotPin={x:0.5,y:0.6};
  const viewport={width:1000,height:800};
  assert.equal((await post('visitor-feedback/'+id,{...submission,pin:{...pin,x:2}})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,pin,screenshotPin})).status,400);
  const response=await post('visitor-feedback/'+id,{...submission,pin,screenshot,screenshotPin,viewport,projectId:String(other._id),status:'resolved',assigneeId:String(admin.user._id)});
  assert.equal(response.status,201);assert.deepEqual(await response.json(),{ok:true});assert.equal(response.headers.get('set-cookie'),null);
  const report=await store.db.collection('reports').findOne({title:submission.title});assert.ok(report);
  assert.equal(report.projectId,id);assert.equal(report.status,'open');assert.equal(report.assigneeId,null);
  assert.deepEqual(report.pin,pin);
  assert.deepEqual(report.screenshotPin,screenshotPin);
  assert.deepEqual(report.viewport,viewport);
  assert.equal(report.hasScreenshot,true);
  const screenshotUrl=origin+'/api/reports/'+report._id+'/screenshot';
  assert.equal((await fetch(screenshotUrl)).status,401);
  const savedScreenshot=await fetch(screenshotUrl,{headers:cookie});
  assert.equal(savedScreenshot.status,200);
  assert.deepEqual(Buffer.from(await savedScreenshot.arrayBuffer()),Buffer.from(screenshot.split(',')[1],'base64'));
  const guest=await store.db.collection('contacts').findOne({name:'Alex'});assert.ok(guest);assert.equal(guest.guest,true);assert.equal(guest.role,'member');
  assert.equal(guest.contactEmail,'alex@example.test');
  assert.equal((await store.userProfile(String(guest._id))).person.contactEmail,'alex@example.test');
  assert.equal(report.reporterId,String(guest._id));
  assert.equal((await fetch(origin+'/api/reports')).status,401);
  assert.equal((await fetch(origin+'/api/reports/'+report._id)).status,401);
  assert.equal((await fetch(origin+'/api/users')).status,401);
  assert.ok(!(await store.mentionableUsers(id)).some(user=>user._id===String(guest._id)));
  // No optional name is needed, and anonymous submissions cannot alter existing reports.
  const otherPage='https://website.test/checkout';
  assert.equal((await post('visitor-feedback/'+id,{title:'Another observation',page:otherPage,email:' alex@example.test '})).status,201);
  const profile=await store.userProfile(String(guest._id));
  assert.deepEqual(new Set(profile.feedback.map((item:any)=>item.page)),new Set([submission.page,otherPage]));
  assert.ok(profile.feedback.every((item:any)=>item.visitorSubmitted));
  const verified=(await store.consumeLogin(await store.issueLogin(submission.email),'admin@example.test'))!.user;
  assert.ok(!verified._id.equals(guest._id),'unverified contact remains local to this organization');
  assert.equal(verified.guest,undefined);
  assert.equal(verified.name,undefined);
  assert.equal((await post('visitor-feedback/'+id,{...submission,name:'Different name'})).status,201);
  assert.equal((await store.userProfile(String(guest._id))).total,3);
  await assert.rejects(store.userProfile(String(verified._id)),/User not found/);
  assert.equal((await post('reports/'+report._id,{status:'resolved'},{},'PATCH')).status,401);
  await store.db.collection('rates').deleteMany({});
  for(let i=0;i<20;i++)assert.equal((await post('visitor-feedback/'+id,submission)).status,201);
  assert.equal((await post('visitor-feedback/'+id,submission)).status,429);
  await store.db.collection('rates').deleteMany({});
  assert.equal((await post('projects/'+id,{visitorFeedback:false},cookie,'PATCH')).status,200);
  assert.equal((await post('visitor-feedback/'+id,submission)).status,404);
  assert.equal((await fetch(origin+'/widget/'+id)).status,404);
 }finally{
  if(app.exitCode===null){const done=new Promise(resolve=>app.once('exit',resolve));app.kill('SIGTERM');await done;}
  await client.close();await mongo.stop();
 }
});

test('existing visitor records merge by email and keep old profile links',async()=>{
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect();
 try{
  const store=new Store(client.db('legacy_visitors'));
  const users=store.db.collection('users'),reports=store.db.collection('reports');
  const adminId=new ObjectId(),guestId=new ObjectId(),duplicateId=new ObjectId(),knownGuestId=new ObjectId();
  await users.insertMany([
   {_id:adminId,email:'admin@example.test',role:'admin',name:'Admin'},
   ...[{_id:guestId,contactEmail:'ALEX@example.test'},{_id:duplicateId,contactEmail:'alex@example.test'},{_id:knownGuestId,contactEmail:'admin@example.test'}]
    .map(visitor=>({...visitor,email:visitor._id+'@guest.invalid',role:'member',guest:true}))
  ]);
  await reports.insertMany([guestId,duplicateId,knownGuestId].map((reporterId,i)=>({reporterId:String(reporterId),projectId:String(new ObjectId()),page:'https://website.test/'+i,title:'Feedback '+i})));
  await store.init();
  await store.init();
  const profile=await store.userProfile(String(duplicateId));
  assert.ok(profile.person._id.equals(guestId));
  assert.equal(profile.total,2);
  assert.equal(profile.person.contactEmail,'alex@example.test');
  const adminProfile=await store.userProfile(String(knownGuestId));
  assert.ok(adminProfile.person._id.equals(adminId));
  assert.equal(adminProfile.person.name,'Admin');
  assert.equal(adminProfile.total,1);
  assert.equal(adminProfile.feedback[0].visitorSubmitted,true);
 }finally{await client.close();await mongo.stop();}
});
