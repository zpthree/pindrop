import {matchingParticipants} from '../src/lib/mentions.js';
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
 const project=await store.createProject(admin.user,{name:'Visitor project'});
 const other=await store.createProject(admin.user,{name:'Private project'});
 const id=String(project._id);
 await store.db.collection('projects').updateOne({_id:project._id},{$set:{origins:['https://old.test']}});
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
  await assert.rejects(()=>store.updateProject({...admin.user,role:'member'},id,{visitorFeedback:false}),/Admin role required/);
  assert.ok(!Object.hasOwn(await store.project(id),'origins'));
  const script=await fetch(origin+'/widget/'+id);assert.equal(script.status,200);assert.match(script.headers.get('content-type')||'',/javascript/);
  const scriptText=await script.text();assert.ok(scriptText.includes('Visitor project')===false);assert.ok(!scriptText.includes(admin.token));assert.doesNotMatch(scriptText,/Created by|zachpatrick\.com|Zach Patrick/);
  const landing=await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent(submission.page));assert.equal(landing.status,200);
  assert.match(landing.headers.get('content-security-policy')||'',/frame-ancestors 'self' https:\/\/website.test/);
  const html=await landing.text();assert.ok(html.includes('No account needed'));assert.ok(!html.includes('Email code'));
  assert.equal((await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent('https://other.test/'))).status,200);
  assert.equal((await post('visitor-feedback/'+id,{...submission,page:'javascript:alert(1)'})).status,400);
  assert.equal((await post('visitor-feedback/'+id,submission,{Origin:'https://evil.test'})).status,403);
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:''})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,email:undefined})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,email:'invalid'})).status,400);
  const pin={selector:'#checkout',x:0.25,y:0.75,width:.4,height:.2};
  const screenshot='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const screenshotPin={x:0.5,y:0.6,width:.2,height:.1};
  const viewport={width:1000,height:800};
  assert.equal((await post('visitor-feedback/'+id,{...submission,pin:{...pin,x:2}})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,pin,screenshotPin})).status,400);
  await store.db.collection('contacts').insertMany(Array.from({length:500},(_,i)=>({
   ...store.scope,email:'a'+i+'@example.test',name:'Earlier visitor',role:'member',guest:true
  })));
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
  assert.ok(!(await store.users()).some(user=>user._id.equals(guest._id)));
  const foreign=await store.db.collection('contacts').insertOne({organizationId:String(new ObjectId()),guest:true,name:'Foreign visitor',email:'other@example.test'});
  const lookup=await fetch(origin+'/api/users?id='+guest._id+'&id='+foreign.insertedId,{headers:cookie});
  const people=await lookup.json();
  assert.deepEqual(people.map((user:any)=>user.name),['Alex']);
  assert.equal(people[0].email,undefined);assert.equal(people[0].contactEmail,undefined);
  const authors=Array.from({length:51},(_,i)=>({
   ...store.scope,_id:new ObjectId(),email:'writer'+i+'@example.test',name:'External author '+i,role:'member',guest:true
  }));
  await store.db.collection('contacts').insertMany(authors);
  await store.db.collection('comments').insertMany(authors.map(author=>({
   ...store.scope,authorId:String(author._id),reportId:String(report._id),body:'External note',createdAt:new Date(),apiSubmitted:true
  })));
  // Simulate pre-index comments, including a stale cross-organization
  // reference to a real report. Upgrading twice must be safe.
  const legacy=await store.db.collection('comments').insertOne({organizationId:String(new ObjectId()),reportId:String(report._id),authorId:String(guest._id)});
  await store.init();
  await store.init();
  assert.equal((await store.db.collection('comments').findOne({_id:legacy.insertedId}))?.projectId,undefined);
  assert.equal(await store.db.collection('comments').countDocuments({...store.scope,projectId:id}),authors.length);
  for(const path of ['/inbox','/inbox/'+report._id]){
   const page=await fetch(origin+path,{headers:cookie});
   assert.equal(page.status,200);const rendered=await page.text();assert.match(rendered,/Alex/);
   if(path!=='/inbox')for(const author of authors)assert.ok(rendered.includes(author.name));
  }
  assert.equal((await store.userProfile(String(guest._id))).person.contactEmail,'alex@example.test');
  assert.equal(report.reporterId,String(guest._id));
  assert.equal((await fetch(origin+'/api/reports')).status,401);
  assert.equal((await fetch(origin+'/api/reports/'+report._id)).status,401);
  assert.equal((await fetch(origin+'/api/users')).status,401);
  assert.equal((await post('visitor-feedback/'+id,{...submission,email:admin.user.email})).status,201);
  const search=async(query='',after='')=>{
   const response=await post('reports/'+report._id+'/mentions',{query,after},cookie);
   assert.equal(response.status,200);
   return response.json();
  };
  const first=await search();
  assert.equal(first.guests.length,40);
  const second=await search('',first.next);
  assert.equal(second.next,undefined);
  const accounts=await store.mentionableUsers(id);
  assert.ok(accounts.every(user=>!user.guest));
  const choices=[...accounts,...first.guests,...second.guests];
  assert.deepEqual(choices.slice(accounts.length).map(p=>p.email),[guest.email,...authors.map(p=>p.email)].sort());
  assert.deepEqual((await search('WRITER9@')).guests.map((p:any)=>p.email),['writer9@example.test']);
  assert.deepEqual((await search('.*')).guests,[]);
  assert.equal((await search('external')).guests.length,40);
  assert.deepEqual((await store.mentionGuestPage(String(other._id),'','')).guests,[]);
  assert.deepEqual(choices.filter(p=>p.email===admin.user.email).map(p=>p._id),[String(admin.user._id)]);
  assert.equal(choices[0]._id,String(admin.user._id));
  assert.equal(choices.length,authors.length+2);
  assert.equal(matchingParticipants(choices,'').at(-1)?.guest,true);
  assert.deepEqual(matchingParticipants(choices,'ALeX@').map(p=>p._id),[String(guest._id)]);
  assert.ok(!(await store.mentionableUsers(String(other._id),[guest.email,authors[0].email])).some(user=>user.guest));
  const tagged=await store.addComment(admin.user,String(report._id),'Thanks @alex@example.test and @writer1@example.test!');
  assert.deepEqual(tagged.mentions.map(p=>p._id),[String(guest._id),String(authors[1]._id)]);
  assert.equal(await store.db.collection('notifications').countDocuments({commentId:String(tagged._id)}),0);
  assert.equal((await store.db.collection('comments').findOne({_id:tagged._id}))?.projectId,id);
  assert.ok(!('projectId' in tagged));
  assert.ok((await store.reportComments(String(report._id))).comments.every(c=>!('projectId' in c)));
  assert.ok((await store.reportActivity(String(report._id))).activity.every(c=>!('projectId' in c)));
  await store.db.collection('comments').updateOne({authorId:String(authors[1]._id)},{$set:{deletedAt:new Date()}});
  assert.deepEqual((await search('writer1@')).guests,[]);
  const edited=await store.editComment(admin.user,String(report._id),String(tagged._id),'Still @writer1@example.test and @writer9@example.test');
  assert.ok(!('projectId' in edited));
  assert.deepEqual(edited.mentions.map((p:any)=>p._id),[String(authors[9]._id)]);
  // No optional name is needed, and anonymous submissions cannot alter existing reports.
  const otherPage='https://other.test/checkout';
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
  assert.equal((await post('visitor-feedback/'+id,{title:'File note',page:'file:///Documents/Proof.pdf',email:'reader@example.test'})).status,201);
  const widget=origin+'/feedback/'+id+'?embed=1&page='+encodeURIComponent(submission.page);
  await store.createReport(admin.user,{projectId:id,page:submission.page+'?token=private-query',title:'Same path',environment:'production'});
  await store.createReport(admin.user,{projectId:id,page:otherPage,title:'Private review',environment:'review'});
  await store.createReport(admin.user,{projectId:String(other._id),page:submission.page,title:'Different project',environment:'production'});
  const groups=await store.widgetIssues(id,submission.page);
  assert.deepEqual(groups.map(g=>[g.page,g.current,g.issues.length]),[[submission.page,true,4],[otherPage,false,1]]);
  assert.deepEqual(groups[1].issues,[{title:'Another observation',status:'open'}]);
  const embedded=await (await fetch(widget)).text();
  const sections=embedded.match(/<details\b[\s\S]*?<\/details>/g)??[];
  assert.equal(sections.length,2);
  assert.match(sections[0],/<details[^>]*\bopen\b[^>]*>[\s\S]*Current page[\s\S]*Same path/);
  assert.doesNotMatch(sections[1],/<details[^>]*\bopen\b/);
  assert.match(sections[1],/Another observation/);
  assert.doesNotMatch(embedded,/private-query|Private review|Different project|File note|alex@example|writer1@|Please increase contrast|iVBORw0KGgo|reporterId|assigneeId/i);
  assert.ok(!embedded.includes(admin.token));
  await store.db.collection('projects').updateOne({_id:project._id},{$unset:{shareWebsiteIssues:1}});
  assert.deepEqual(await store.widgetIssues(id,submission.page),[{page:submission.page,current:true,issues:[]}]);
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:'Public widget note',widgetPublic:true})).status,201);
  assert.deepEqual((await store.widgetIssues(id,submission.page))[0].issues,[{title:'Public widget note',status:'open'}]);
  await store.updateProject(admin.user,id,{shareWebsiteIssues:true});
  assert.equal((await store.widgetIssues(id,submission.page))[0].issues.length,5);
  await store.db.collection('rates').deleteMany({});
  for(let i=0;i<20;i++)assert.equal((await post('visitor-feedback/'+id,submission)).status,201);
  assert.equal((await post('visitor-feedback/'+id,submission)).status,429);
  await store.db.collection('rates').deleteMany({});
  assert.equal((await post('projects/'+id,{visitorFeedback:false},cookie,'PATCH')).status,200);
  assert.equal((await post('visitor-feedback/'+id,submission)).status,404);
  assert.equal((await fetch(origin+'/widget/'+id)).status,404);
  assert.equal((await fetch(widget)).status,404);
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
