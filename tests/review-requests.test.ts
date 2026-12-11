import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {spawn} from 'node:child_process';
import {Store,hash} from '../src/lib/server/store.js';

test('review emails validate pages, capture separate deliveries and provide revocable visitor guides',async()=>{
 const origin='http://localhost:5181',pepper='synthetic-review-test-secret-32-bytes';
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect(),store=new Store(client.db('reviews'));await store.init();
 process.env.AUTH_CODE_SECRET=pepper;
 const admin=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!;
 const project=await store.createProject(admin.user,{name:'Review website',origins:['https://website.test','file:///D:/Shared/']});
 const id=String(project._id);await store.setVisitorFeedback(admin.user,id,true);
 // Local HTTP capture fixture: no external email is delivered.
 const {createServer}=await import('node:http');const mail:any[]=[];
 const capture=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;mail.push(JSON.parse(body));res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ID:'fixture'}));});
 await new Promise<void>(resolve=>capture.listen(0,'127.0.0.1',resolve));
 const port=(capture.address() as {port:number}).port;
 const app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--host','127.0.0.1','--port','5181','--strictPort'],{env:{...process.env,APP_ENV:'development',NODE_ENV:'development',AUTH_CODE_SECRET:pepper,APP_ORIGIN:origin,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'reviews',ALLOWED_EMAIL_DOMAINS:'example.test',MAILPIT_API_URL:'http://127.0.0.1:'+port},stdio:'ignore'});
 const payload={projectId:id,pages:['https://website.test/one','https://website.test/two'],recipients:['alex@external.test','sam@external.test'],notes:'Check mobile layouts',hours:72};
 const post=(body:any,cookie=true)=>fetch(origin+'/api/review-requests',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(cookie?{Cookie:'feedback_session='+admin.token}:{})},body:JSON.stringify(body)});
 try{
  let ready=false;for(let i=0;i<150;i++){try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}if(ready)break;await new Promise(resolve=>setTimeout(resolve,100));}assert.ok(ready);
  assert.equal((await post(payload,false)).status,401);
  assert.equal((await post({...payload,pages:['https://other.test/']})).status,400);
  assert.equal((await post({...payload,recipients:['not-an-email']})).status,400);
  const response=await post(payload);assert.equal(response.status,201);const result=await response.json();
  assert.deepEqual(result.deliveries.map((d:any)=>d.status),['captured','captured']);
  assert.equal(mail.length,2);assert.equal(mail[0].To.length,1);assert.equal(mail[0].Subject,'Review requested: Review website');
  assert.match(mail[0].Text,/Check mobile layouts/);assert.match(mail[0].Text,/No account/);assert.ok(mail[0].Text.includes(payload.pages[1]));
  assert.ok(!mail[0].Text.includes('sam@external.test'));
  const token=new URL(result.url).pathname.split('/').at(-1)!;
  const stored=await store.db.collection('invitations').findOne({hash:hash(token)});assert.ok(stored);assert.ok(!JSON.stringify(stored).includes(token));
  const guide=await fetch(result.url);assert.equal(guide.status,200);const html=await guide.text();assert.match(html,/Pages to review/);assert.match(html,/Leave feedback/);assert.ok(!html.includes('alex@external.test'));
  const reviewer=(await store.consumeLogin(await store.issueLogin(payload.recipients[0]),''))!.user;
  const other=await store.createProject(admin.user,{name:'Home',origins:['https://home.test']});
  const assertSubmissionOnly=async(guideToken:string)=>{
   assert.equal(await store.requestExtensionCode(guideToken,reviewer.email),null);
   assert.equal((await store.extensionProjects(reviewer,String(other._id))).some(p=>String(p._id)===id),false);
   assert.equal((await store.mentionableUsers(id)).some(u=>u.email===reviewer.email),false);
   assert.equal((await store.userProfile(String(reviewer._id))).projects.some(p=>String(p._id)===id),false);
  };
  await assertSubmissionOnly(token);
  assert.ok(!html.includes('file:///D:/Shared/'));
  await store.setVisitorFeedback(admin.user,id,false);
  const disabled=await (await fetch(result.url)).text();
  assert.ok(!disabled.includes('Email me a code'));
  await store.setVisitorFeedback(admin.user,id,true);
  const file='file:///D:/Shared/Sample%20catalog_2027.pdf';
  const fileRequest=await post({...payload,pages:[file]});assert.equal(fileRequest.status,201);
  const fileGuide=await (await fetch((await fileRequest.json()).url)).text();assert.match(fileGuide,/Copy file URL/);
  assert.equal((await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent(file))).status,200);
  const fileReport=await store.createReport(admin.user,{projectId:id,page:file,title:'PDF feedback',environment:'production'});
  assert.equal(fileReport.page,file);
  const visitorReport=await store.submitVisitorFeedback(id,{page:file,title:'Review PDF',email:'reviewer@example.test'});
  await store.revokeInvitation(admin.user,String(stored._id));assert.equal((await fetch(result.url)).status,410);
  // Uploaded files are private until included in a live review guide.
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  const upload=(bytes:Buffer,cookie=true,requestOrigin=origin)=>fetch(origin+'/api/uploads?'+new URLSearchParams({projectId:id,name:'Review image.png'}),{method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/octet-stream',...(cookie?{Cookie:'feedback_session='+admin.token}:{})},body:new Uint8Array(bytes)});
  assert.equal((await upload(png,false)).status,401);
  assert.equal((await upload(png,true,'https://other.test')).status,403);
  assert.equal((await upload(Buffer.from('<svg onload="alert(1)"></svg>'))).status,400);
  assert.equal((await upload(Buffer.alloc(10*1024*1024+1))).status,413);
  const uploadedResponse=await upload(png);assert.equal(uploadedResponse.status,201);const uploaded=await uploadedResponse.json();
  const content=origin+'/files/'+uploaded.id+'/content';
  assert.equal((await fetch(content)).status,401);
  const privateContent=await fetch(content,{headers:{Cookie:'feedback_session='+admin.token}});assert.equal(privateContent.status,200);assert.deepEqual(Buffer.from(await privateContent.arrayBuffer()),png);
  await store.setVisitorFeedback(admin.user,id,false);
  const uploadReview=await post({...payload,pages:[uploaded.page]});assert.equal(uploadReview.status,201);const uploadGuide=await uploadReview.json();
  const uploadToken=new URL(uploadGuide.url).pathname.split('/').at(-1)!;
  await assertSubmissionOnly(uploadToken);
  // Old upload guides predate the filesOnly flag.
  await store.db.collection('invitations').updateOne({hash:hash(uploadToken)},{$unset:{filesOnly:''}});
  await assertSubmissionOnly(uploadToken);
  const fileUrl=uploaded.page+'?review='+uploadToken;
  assert.equal((await fetch(fileUrl)).status,200);
  assert.match(await (await fetch(uploadGuide.url)).text(),/Open file and leave feedback/);
  const publicContent=await fetch(content+'?review='+uploadToken);assert.equal(publicContent.status,200);assert.equal(publicContent.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await publicContent.arrayBuffer()),png);
  const missingEmail=await fetch(fileUrl,{method:'POST',headers:{Origin:origin},body:new URLSearchParams({title:'Missing email'})});assert.match(await missingEmail.text(),/Invalid email/);
  assert.equal(await store.db.collection('reports').countDocuments({title:'Missing email'}),0);
  const feedback=await fetch(fileUrl,{method:'POST',headers:{Origin:origin},body:new URLSearchParams({title:'Uploaded image feedback',description:'Adjust the heading',name:'Reviewer',email:' Reviewer@EXAMPLE.TEST '})});assert.equal(feedback.status,200);
  const report=await store.db.collection('reports').findOne({title:'Uploaded image feedback'});assert.ok(report);assert.equal(report.projectId,id);assert.equal(report.page,uploaded.page);assert.ok(!report.page.includes(uploadToken));
  assert.equal(report.reporterId,visitorReport.reporterId);
  assert.equal((await store.userProfile(report.reporterId)).total,2);
  const unrelated=await store.createProject(admin.user,{name:'Other project',origins:['https://other.test']});
  assert.equal((await post({...payload,projectId:String(unrelated._id),pages:[uploaded.page]})).status,400);
  const uploadInvite=await store.invitation(uploadToken);await store.revokeInvitation(admin.user,String(uploadInvite!._id));
  assert.equal((await fetch(content+'?review='+uploadToken)).status,410);
  assert.equal((await fetch(fileUrl,{method:'POST',headers:{Origin:origin},body:new URLSearchParams({title:'Revoked'})})).status,410);
  await store.setVisitorFeedback(admin.user,id,false);
  assert.equal((await post({...payload,pages:[file]})).status,400);
  const second=await (await post(payload)).json();const extensionGuide=await (await fetch(second.url)).text();
  const guideToken=new URL(second.url).pathname.split('/').at(-1)!;
  const code=await store.requestExtensionCode(guideToken,reviewer.email);
  assert.ok(code);
  const device=await store.exchangeExtensionCode(reviewer.email,code.code);
  assert.ok(device&&await store.device(device.token));
  const pending=await store.requestExtensionCode(guideToken,reviewer.email);
  await store.db.collection('invitations').updateOne({hash:hash(guideToken)},{$set:{reviewMode:'visitor'}});
  assert.equal(await store.exchangeExtensionCode(reviewer.email,pending!.code),null);
  assert.equal(await store.device(device.token),null);
  assert.match(extensionGuide,/Email me a code/);assert.match(mail.at(-1).Text,/install Field Notes/);
 }finally{
  if(app.exitCode===null){const done=new Promise(resolve=>app.once('exit',resolve));app.kill('SIGTERM');await done;}
  capture.close();await client.close();await mongo.stop();
 }
});
