import {addTeammate} from './team-fixture.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {spawn} from 'node:child_process';
import {Store,hash,oid} from '../src/lib/server/store.js';
import {reviewEmailText,reviewPageHref} from '../src/lib/review-email.js';
import {reviewEmailHtml} from '../src/lib/email-html.js';

function links(html:string,origin:string){
 return [...html.matchAll(/href="([^"]+)"/g)].map(match=>new URL(match[1].replaceAll('&amp;','&'),origin));
}

test('review emails validate pages, capture separate deliveries and provide revocable review guides',async()=>{
 const origin='http://localhost:5181',pepper='synthetic-review-test-secret-32-bytes';
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect(),store=new Store(client.db('reviews'));await store.init();
 process.env.AUTH_CODE_SECRET=pepper;
 const admin=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!;
 const project=await store.createProject(admin.user,{name:'Review website'});
 const id=String(project._id);await store.setVisitorFeedback(admin.user,id,true);
 // Local HTTP capture fixture: no external email is delivered.
 const {createServer}=await import('node:http');const mail:any[]=[];
 const capture=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;mail.push(JSON.parse(body));res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ID:'fixture'}));});
 await new Promise<void>(resolve=>capture.listen(0,'127.0.0.1',resolve));
 const port=(capture.address() as {port:number}).port;
 const app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5181','--strictPort'],{env:{...process.env,APP_ENV:'development',NODE_ENV:'development',AUTH_CODE_SECRET:pepper,APP_ORIGIN:origin,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'reviews',ALLOWED_EMAIL_DOMAINS:'example.test',MAILPIT_API_URL:'http://127.0.0.1:'+port},stdio:'ignore'});
 const payload={projectId:id,pages:['https://website.test/one','https://website.test/two'],recipients:['alex@external.test','sam@external.test'],notes:'Check mobile layouts',hours:72};
 const post=(body:any,cookie=true)=>fetch(origin+'/api/review-requests',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(cookie?{Cookie:'feedback_session='+admin.token}:{})},body:JSON.stringify(body)});
 try{
  for(const hours of [undefined,24,72,168,672]){
   const start=Date.now();
   const review=await store.createReviewRequest(admin.user,{...payload,hours});
   assert.ok(review.expiresAt);
   const issued=review.expiresAt.getTime()-(hours??72)*3600000;
   assert.ok(issued>=start&&issued<=Date.now());
  }
  await assert.rejects(store.createReviewRequest(admin.user,{...payload,hours:1}),/Choose 1, 3, 7, or 28 days/);
  let ready=false;for(let i=0;i<150;i++){try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}if(ready)break;await new Promise(resolve=>setTimeout(resolve,100));}assert.ok(ready);
  assert.equal((await post(payload,false)).status,401);
  assert.equal((await post({...payload,pages:['javascript:alert(1)']})).status,400);
  assert.equal((await post({...payload,recipients:['not-an-email']})).status,400);
  const response=await post(payload);assert.equal(response.status,201);const result=await response.json();
  assert.deepEqual(result.deliveries.map((d:any)=>d.status),['captured','captured']);
  assert.equal(mail.length,2);assert.equal(mail[0].To.length,1);assert.equal(mail[0].Subject,'Review requested: Review website');
  assert.match(mail[0].Text,/Check mobile layouts/);assert.match(mail[0].Text,/No account/);assert.ok(mail[0].Text.includes(payload.pages[1]));
  assert.ok(!mail[0].Text.includes('sam@external.test'));
  const token=new URL(result.url).pathname.split('/').at(-1)!;
  const stored=await store.db.collection('invitations').findOne({hash:hash(token)});assert.ok(stored);assert.ok(!JSON.stringify(stored).includes(token));
  const widgetToken=store.signReviewWidgetToken(id,String(stored._id),result.proofId,payload.pages[0])!;
  assert.match(widgetToken,/^r\.[a-f0-9]{24}\.[a-f0-9]{24}\.[A-Za-z0-9_-]{43}$/);
  assert.notEqual(widgetToken,token);
  // External website links must carry only the origin-bound widget credential, never the raw guide token.
  assert.equal((await fetch(origin+'/join/'+widgetToken)).status,410);
  assert.equal((await fetch(origin+'/feedback/'+id+'?'+new URLSearchParams({review:widgetToken,page:payload.pages[0]}))).status,410);
  const guide=await fetch(result.url);assert.equal(guide.status,200);const html=await guide.text();assert.match(html,/Pages to review/);assert.match(html,/Report issues directly/);assert.ok(!html.includes('alex@external.test'));
  assert.deepEqual(links(html,origin).filter(url=>url.origin==='https://website.test').map(url=>url.href),payload.pages.map(page=>page+'#fieldnotes-review='+encodeURIComponent(widgetToken)));
  assert.ok(!links(html,origin).filter(url=>url.origin==='https://website.test').some(url=>url.href.includes(token)));
  assert.equal(new URL(result.url).searchParams.has('email'),false);
  for(const [index,email] of payload.recipients.entries()){
   const personalized=links(mail[index].HTML,origin).find(url=>url.pathname==='/join/'+token)!;
   assert.equal(personalized.searchParams.get('email'),email);
   assert.ok(mail[index].Text.includes(personalized.href));
   const expectedHashedPages=payload.pages.map(page=>page+'#fieldnotes-email='+encodeURIComponent(email)+'&review='+encodeURIComponent(widgetToken));
   assert.deepEqual(links(mail[index].HTML,origin).filter(url=>url.origin==='https://website.test').map(url=>url.href),expectedHashedPages);
   assert.ok(!links(mail[index].HTML,origin).filter(url=>url.origin==='https://website.test').some(url=>url.href.includes(token)));
   for(const hashed of expectedHashedPages)assert.ok(mail[index].Text.includes(hashed));
   const guideHtml=await (await fetch(personalized)).text();
   const otherEmail=payload.recipients[1-index];
   for(const content of [mail[index].HTML,mail[index].Text,guideHtml]){
    assert.ok(!content.includes(otherEmail)&&!content.includes(encodeURIComponent(otherEmail)));
   }
   const urls=links(guideHtml,origin);
   const forms=urls.filter(url=>url.pathname==='/feedback/'+id);
   const pageLinks=urls.filter(url=>url.origin==='https://website.test');
   assert.deepEqual(pageLinks.map(url=>url.href),expectedHashedPages);
   assert.ok(guideHtml.includes('>'+payload.pages[0]+'</a>'));
   assert.equal(forms.length,0);
   const formUrl=origin+'/feedback/'+id+'?'+new URLSearchParams({review:token,page:payload.pages[0],email});
   const formHtml=await (await fetch(formUrl)).text();
   assert.ok(formHtml.match(/<input[^>]*type="email"[^>]*>/)?.[0].includes('value="'+email+'"'));
   const embeddedHtml=await (await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent(payload.pages[0])+'&embed=1&email='+encodeURIComponent(email))).text();
   assert.ok(embeddedHtml.match(/<input[^>]*type="email"[^>]*>/)?.[0].includes('value="'+email+'"'));
   const invalidEmbeddedHtml=await (await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent(payload.pages[0])+'&embed=1&email=not-an-email')).text();
   assert.ok(!invalidEmbeddedHtml.match(/<input[^>]*type="email"[^>]*>/)?.[0].includes('not-an-email'));
  }
  const reviewer=(await store.consumeLogin(await store.issueLogin(payload.recipients[0]),''))!.user;
  const other=await store.createProject(admin.user,{name:'Home'});
  const assertSubmissionOnly=async(guideToken:string)=>{
   assert.equal(await store.requestExtensionCode(guideToken,reviewer.email),null);
   assert.equal((await store.extensionProjects(reviewer,String(other._id))).some(p=>String(p._id)===id),false);
   assert.equal((await store.mentionableUsers(id)).some(u=>u.email===reviewer.email),false);
   await assert.rejects(store.userProfile(String(reviewer._id)), /User not found/);
  };
  await assertSubmissionOnly(token);
  assert.ok(!html.includes('file:///D:/Shared/'));
  await store.setVisitorFeedback(admin.user,id,false);
  const disabled=await (await fetch(result.url)).text();
  assert.match(disabled,/Report issues directly/);
  const disabledPersonalized=await (await fetch(result.url+'?email='+encodeURIComponent(payload.recipients[0]))).text();
  assert.deepEqual(links(disabledPersonalized,origin).filter(url=>url.origin==='https://website.test').map(url=>url.href),payload.pages);
  const legacyVisitor=await store.createReviewRequest(admin.user,payload);
  await store.db.collection('invitations').updateOne({hash:hash(legacyVisitor.token)},{$set:{reviewMode:'visitor'}});
  const legacyVisitorGuide=await (await fetch(origin+'/join/'+legacyVisitor.token)).text();
  assert.doesNotMatch(legacyVisitorGuide,/Report issues directly/);
  await assert.rejects(store.submitReviewFeedback(id,{page:payload.pages[0],review:legacyVisitor.token,email:payload.recipients[0],title:'Disabled'}),/no longer available/);
  await store.setVisitorFeedback(admin.user,id,true);
  assert.ok(await store.reviewProject(id,payload.pages[0],legacyVisitor.token));
  const file='file:///D:/Shared/Sample%20catalog_2027.pdf';
  const fileRequest=await post({...payload,pages:[file]});assert.equal(fileRequest.status,201);
  const fileGuide=await (await fetch((await fileRequest.json()).url)).text();assert.match(fileGuide,/Copy file URL/);
  assert.equal((await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent(file))).status,200);
  const fileReport=await store.createReport(admin.user,{projectId:id,page:file,title:'PDF feedback',environment:'production'});
  assert.equal(fileReport.page,file);
  const visitorReport=await store.submitVisitorFeedback(id,{page:file,title:'Review PDF',email:'reviewer@example.test',separateIssue:true});
  await store.revokeInvitation(admin.user,String(stored._id));assert.equal((await fetch(result.url)).status,410);
  // Uploaded files are private until included in a live review guide.
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  const upload=(bytes:Buffer,cookie=true,requestOrigin=origin)=>fetch(origin+'/api/uploads?'+new URLSearchParams({projectId:id,name:'Review image.png'}),{method:'POST',headers:{Origin:requestOrigin,'Content-Type':'application/octet-stream',...(cookie?{Cookie:'feedback_session='+admin.token}:{})},body:new Uint8Array(bytes)});
  const signedOut=await upload(png,false);
  assert.equal(signedOut.status,401);
  assert.match((await signedOut.json()).error,/Sign in/);
  assert.equal(signedOut.headers.get('cache-control'),'no-store');
  assert.equal(signedOut.headers.get('x-content-type-options'),'nosniff');
  assert.equal((await fetch(origin+'/api/uploads?projectId='+id+'&name=%01',{method:'POST',
   headers:{Origin:origin,Cookie:'feedback_session='+admin.token,'Content-Type':'image/png'},body:new Uint8Array(png)})).status,400);
  assert.equal((await upload(png,true,'https://other.test')).status,403);
  assert.equal((await upload(Buffer.from('<svg onload="alert(1)"></svg>'))).status,400);
  assert.equal((await upload(Buffer.alloc(100*1024*1024+1))).status,413);
  const largePdf=Buffer.concat([Buffer.from('%PDF-1.4\n'),Buffer.alloc(11*1024*1024,0x20),Buffer.from('\n%%EOF')]);
  const largeRes=await fetch(origin+'/api/uploads?'+new URLSearchParams({projectId:id,name:'Large deck.pdf'}),{
   method:'POST',headers:{Origin:origin,'Content-Type':'application/octet-stream',Cookie:'feedback_session='+admin.token},body:new Uint8Array(largePdf)
  });
  assert.equal(largeRes.status,201);
  const largeUpload=await largeRes.json();
  assert.equal(largeUpload.size,largePdf.length);
  const largeDoc=await store.db.collection('uploads').findOne({_id:oid(largeUpload.id)});
  assert.ok(largeDoc?.gridfsId&&!largeDoc.bytes);
  const {storageUsage}=await import('../src/lib/server/storage.js');
  await store.db.collection('organizationStorage').deleteMany({});
  assert.ok((await storageUsage(store)).usedBytes>=largePdf.length);
  const largeContent=origin+'/files/'+largeUpload.id+'/content';
  const fullLarge=await fetch(largeContent,{headers:{Cookie:'feedback_session='+admin.token}});
  assert.equal(fullLarge.status,200);
  assert.equal(fullLarge.headers.get('accept-ranges'),'bytes');
  assert.deepEqual(Buffer.from(await fullLarge.arrayBuffer()),largePdf);
  const headRange=await fetch(largeContent,{headers:{Cookie:'feedback_session='+admin.token,Range:'bytes=0-4'}});
  assert.equal(headRange.status,206);
  assert.equal(headRange.headers.get('content-range'),`bytes 0-4/${largePdf.length}`);
  assert.equal(await headRange.text(),'%PDF-');
  const tailRange=await fetch(largeContent,{headers:{Cookie:'feedback_session='+admin.token,Range:'bytes=-5'}});
  assert.equal(tailRange.status,206);
  assert.equal(await tailRange.text(),'%%EOF');
  const badRange=await fetch(largeContent,{headers:{Cookie:'feedback_session='+admin.token,Range:`bytes=${largePdf.length}-`}});
  assert.equal(badRange.status,416);
  const uploadedResponse=await upload(png);assert.equal(uploadedResponse.status,201);const uploaded=await uploadedResponse.json();
  assert.equal(uploadedResponse.headers.get('referrer-policy'),'no-referrer');
  const content=origin+'/files/'+uploaded.id+'/content';
  assert.equal((await fetch(content)).status,401);
  const signedOutPage=await fetch(uploaded.page+'?pin=123',{redirect:'manual'});
  assert.equal(signedOutPage.status,303);
  assert.equal(signedOutPage.headers.get('location'),'/login?next='+encodeURIComponent('/files/'+uploaded.id+'?pin=123'));
  const viewer=await (await fetch(uploaded.page,{headers:{Cookie:'feedback_session='+admin.token}})).text();
  assert.doesNotMatch(viewer,/<input[^>]*name="account"/);
  const account=admin.user._id+':'+store.organizationId;
  await addTeammate(store,'replacement@example.test');
  const replacement=(await store.consumeLogin(await store.issueLogin('replacement@example.test'),'admin@example.test'))!;
  const postFile=(token:string,title:string)=>fetch(uploaded.page,{method:'POST',headers:{Origin:origin,Cookie:'feedback_session='+token},body:new URLSearchParams({account,title})});
  assert.equal((await postFile(replacement.token,'Stale draft')).status,409);
  assert.equal(await store.db.collection('reports').countDocuments({title:'Stale draft'}),0);
  assert.equal((await postFile(admin.token,'Private note')).status,200);
  const oversizedFileForm=await fetch(uploaded.page,{method:'POST',headers:{Origin:origin,Cookie:'feedback_session='+admin.token},body:new URLSearchParams({account,title:'Big',description:'x'.repeat(3_200_000)})});
  assert.equal(oversizedFileForm.status,413);
  assert.equal(oversizedFileForm.headers.get('connection'),'close');
  const privateContent=await fetch(content,{headers:{Cookie:'feedback_session='+admin.token}});assert.equal(privateContent.status,200);assert.deepEqual(Buffer.from(await privateContent.arrayBuffer()),png);
  await store.setVisitorFeedback(admin.user,id,false);
  const fileEmail='alex+files@external.test';
  const fileRequestBody={...payload,pages:[uploaded.page+'/'],recipients:[fileEmail]};
  assert.equal((await post({...fileRequestBody,fileLabels:{unknown:'Another asset'}})).status,400);
  assert.equal((await post({...fileRequestBody,fileLabels:{[uploaded.id]:'x'.repeat(201)}})).status,400);
  const uploadReview=await post({...fileRequestBody,fileLabels:{[uploaded.id]:' Header & <logo> '}});
  assert.equal(uploadReview.status,201);const uploadGuide=await uploadReview.json();
  assert.match(mail.at(-1).HTML,/Header &amp; &lt;logo&gt;/);
  assert.match(mail.at(-1).Text,/Header & <logo>/);
  assert.ok(!mail.at(-1).Text.includes(uploaded.page)&&!mail.at(-1).HTML.includes(uploaded.page));
  assert.equal(new URL(uploadGuide.url).searchParams.get('email'),fileEmail);
  assert.ok(mail.at(-1).Text.includes(uploadGuide.url));
  const uploadToken=new URL(uploadGuide.url).pathname.split('/').at(-1)!;
  await assertSubmissionOnly(uploadToken);
  const managed=await (await fetch(origin+'/api/invitations',{headers:{Cookie:'feedback_session='+admin.token}})).json();
  const row=managed.find((guide:any)=>guide.targets.some((target:string)=>target.includes('Header & <logo>')));
  assert.ok(row.createdAt);assert.match(row.targets[0],/Review image.png/);
  assert.ok(managed.some((guide:any)=>guide.targets.includes(payload.pages[0])));
  assert.ok(!JSON.stringify(managed).includes(uploadToken));
  // Old upload guides predate the filesOnly flag.
  await store.db.collection('invitations').updateOne({hash:hash(uploadToken)},{$unset:{filesOnly:''}});
  await assertSubmissionOnly(uploadToken);
  const named=await fetch(origin+'/api/uploads?'+new URLSearchParams({projectId:id,name:"Team's (cover)*.png"}),{
   method:'POST',headers:{Origin:origin,Cookie:'feedback_session='+admin.token,'Content-Type':'image/png'},body:new Uint8Array(png)
  });
  assert.equal(named.status,201);
  const namedContent=await fetch((await named.json()).page+'/content',{headers:{Cookie:'feedback_session='+admin.token}});
  assert.equal(namedContent.headers.get('content-disposition'),"inline; filename*=UTF-8''Team%27s%20%28cover%29%2A.png");
  const unlisted=await (await upload(png)).json();
  for(const suffix of ['','/content'])assert.equal((await fetch(unlisted.page+suffix+'?review='+uploadToken)).status,410);
  const fileUrl=uploaded.page+'?review='+uploadToken;
  assert.equal((await fetch(fileUrl)).status,200);
  const uploadHtml=await (await fetch(uploadGuide.url)).text();
  assert.match(uploadHtml,/Header &amp; &lt;logo(?:&gt;|>)<\/a>/);
  assert.doesNotMatch(uploadHtml,/Open file and report issues/);
  const fileLinks=links(uploadHtml,origin).filter(url=>url.pathname==='/files/'+uploaded.id);
  assert.equal(fileLinks.length,1);
  assert.ok(fileLinks.every(url=>url.searchParams.get('review')===uploadToken&&url.searchParams.get('email')===fileEmail));
  const fileResponse=await fetch(fileLinks[0]);
  assert.equal(fileResponse.headers.get('referrer-policy'),'strict-origin');
  const fileForm=await fileResponse.text();
  assert.match(fileForm,/name="referrer" content="strict-origin"/);
  assert.match(fileForm,/<h1(?:[^">]|"[^"]*")*>Header &amp; &lt;logo(?:&gt;|>)<\/h1>/);
  assert.doesNotMatch(fileForm,/Review image\.png/);
  assert.ok(fileForm.match(/<input[^>]*type="email"[^>]*>/)?.[0].includes(' value="'+fileEmail+'"'));
  assert.ok(links(fileForm,origin).some(url=>url.href===content+'?review='+uploadToken));
  const publicContent=await fetch(content+'?review='+uploadToken);assert.equal(publicContent.status,200);assert.equal(publicContent.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await publicContent.arrayBuffer()),png);
  assert.equal(publicContent.headers.get('content-disposition'),"inline; filename*=UTF-8''Header%20%26%20%3Clogo%3E");
  await store.db.collection('invitations').updateOne({hash:hash(uploadToken)},{$unset:{fileLabels:''}});
  assert.match(await (await fetch(uploadGuide.url)).text(),/Review image\.png<\/a>/);
  const missingEmail=await fetch(fileUrl,{method:'POST',headers:{Origin:origin},body:new URLSearchParams({title:'Missing email'})});assert.match(await missingEmail.text(),/Invalid email/);
  assert.equal(await store.db.collection('reports').countDocuments({title:'Missing email'}),0);
  const feedback=await fetch(fileLinks[0],{method:'POST',headers:{Origin:origin},body:new URLSearchParams({title:'Uploaded image feedback',description:'Adjust the heading',name:'Reviewer',email:' Reviewer@EXAMPLE.TEST '})});assert.equal(feedback.status,200);
  const proofComment=await store.db.collection('proofComments').findOne({projectId:id,body:/Uploaded image feedback/});assert.ok(proofComment);
  assert.equal(proofComment.authorId,visitorReport.reporterId);
  const separateFileFeedback=await fetch(fileLinks[0],{method:'POST',headers:{Origin:origin},body:new URLSearchParams({title:'Uploaded image separate issue',description:'Adjust the heading',name:'Reviewer',email:' Reviewer@EXAMPLE.TEST ',separateIssue:'on'})});assert.equal(separateFileFeedback.status,200);
  const report=await store.db.collection('reports').findOne({title:'Uploaded image separate issue'});assert.ok(report);assert.equal(report.projectId,id);assert.equal(report.page,uploaded.page);assert.ok(!report.page.includes(uploadToken));
  assert.equal(report.reporterId,visitorReport.reporterId);
  assert.equal((await store.userProfile(report.reporterId)).total,2);
  const unrelated=await store.createProject(admin.user,{name:'Other project'});
  assert.equal((await post({...payload,projectId:String(unrelated._id),pages:[uploaded.page]})).status,400);
  const uploadInvite=await store.invitation(uploadToken);
  await store.updateProof(admin.user,uploadInvite!.proofId,{status:'resolved'});
  for(const url of [uploadGuide.url,fileUrl,content+'?review='+uploadToken])assert.equal((await fetch(url)).status,410);
  await assert.rejects(store.uploadGuestFeedback(id,uploaded.page,{review:uploadToken,email:fileEmail,title:'Late',separateIssue:true}),{status:410});
  await store.updateProof(admin.user,uploadInvite!.proofId,{status:'open'});
  await store.revokeInvitation(admin.user,String(uploadInvite!._id));
  assert.equal((await fetch(content+'?review='+uploadToken)).status,410);
  assert.equal((await fetch(fileUrl,{method:'POST',headers:{Origin:origin},body:new URLSearchParams({title:'Revoked'})})).status,410);
  await store.setVisitorFeedback(admin.user,id,true);
  const mixedEnabled=await post({...payload,pages:[payload.pages[0],uploaded.page,file],recipients:[fileEmail]});
  assert.equal(mixedEnabled.status,201);
  const mixedGuide=await mixedEnabled.json();
  const mixedToken=new URL(mixedGuide.url).pathname.split('/').at(-1)!;
  const mixedInvite=await store.invitation(mixedToken);
  const mixedWidgetToken=store.signReviewWidgetToken(id,String(mixedInvite!._id),mixedGuide.proofId,payload.pages[0])!;
  assert.deepEqual(
   links(mail.at(-1).HTML,origin).filter(url=>url.origin==='https://website.test').map(url=>url.href),
   [payload.pages[0]+'#fieldnotes-email='+encodeURIComponent(fileEmail)+'&review='+encodeURIComponent(mixedWidgetToken)]
  );
  // The widget token cannot access private uploaded files on the guide.
  assert.equal((await fetch(uploaded.page+'?review='+mixedWidgetToken)).status,410);
  assert.equal((await fetch(content+'?review='+mixedWidgetToken)).status,410);
  assert.ok(!mail.at(-1).HTML.includes(uploaded.page));
  assert.ok(!mail.at(-1).Text.includes(uploaded.page));
  await store.setVisitorFeedback(admin.user,id,false);
  const privatePages=await post({...payload,hours:'until-revoked',pages:[payload.pages[0],file,'/shared/A #1.pdf','D:\\Shared\\Sample catalog_2027.pdf',uploaded.page]});
  assert.equal(privatePages.status,201);
  const privateGuide=await privatePages.json();
  const privateHtml=await (await fetch(privateGuide.url)).text();
  assert.equal(privateGuide.expiresAt,null);
  for(const content of [privateHtml,mail.at(-1).Text,mail.at(-1).HTML])assert.match(content,/available until revoked/);
  assert.deepEqual(links(mail.at(-1).HTML,origin).filter(url=>url.origin==='https://website.test').map(url=>url.href),[payload.pages[0]]);
  assert.ok(!mail.at(-1).Text.includes('#fieldnotes-email='));
  const review=new URL(privateGuide.url).pathname.split('/').at(-1)!;
  const formPages=[payload.pages[0],file,'file:///shared/A%20%231.pdf'];
  assert.equal(links(privateHtml,origin).filter(url=>url.pathname==='/feedback/'+id).length,0);
  assert.ok(links(privateHtml,origin).some(url=>url.pathname==='/files/'+uploaded.id));
  const send=(page:string,projectId=id,kind='review')=>fetch(origin+'/api/'+kind+'-feedback/'+projectId,{
   method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
   body:JSON.stringify({page,review,email:fileEmail,title:'Guide feedback'})
  });
  for(const page of formPages){
   assert.equal((await fetch(origin+'/feedback/'+id+'?'+new URLSearchParams({review,page,email:fileEmail}))).status,200);
   assert.equal((await send(page)).status,201);
  }
  assert.equal(await store.db.collection('proofComments').countDocuments({projectId:id,proofId:privateGuide.proofId,body:/Guide feedback/}),3);
  assert.equal((await send(payload.pages[0],id,'visitor')).status,404);
  assert.equal((await send(payload.pages[1])).status,410);
  assert.equal((await send(uploaded.page)).status,410);
  assert.equal((await send(file,String(unrelated._id))).status,410);
  const firstForm=origin+'/feedback/'+id+'?'+new URLSearchParams({review,page:formPages[0],email:fileEmail});
  const altered=new URL(firstForm);altered.searchParams.set('page',payload.pages[1]);
  assert.equal((await fetch(altered)).status,410);
  const privateInvite=await store.invitation(review);
  assert.equal(privateInvite?.expiresAt,null);
  assert.equal((await fetch(content+'?review='+review)).status,200);
  await store.revokeInvitation(admin.user,String(privateInvite!._id));
  assert.equal((await fetch(content+'?review='+review)).status,410);
  assert.equal((await fetch(firstForm)).status,410);
  assert.equal((await send(file)).status,410);
  const expired=await store.createReviewRequest(admin.user,payload);
  await store.db.collection('invitations').updateOne({hash:hash(expired.token)},{$set:{expiresAt:new Date(0)}});
  await assert.rejects(store.submitReviewFeedback(id,{review:expired.token,page:payload.pages[0]}),/expired/);
  assert.doesNotMatch(html+fileGuide+disabled+JSON.stringify(mail),/extension|Email me a code/i);
  const legacy=await store.createInvitation(admin.user,{projectId:id,rules:payload.recipients});
  const guides=await (await fetch(origin+'/api/invitations',{headers:{Cookie:'feedback_session='+admin.token}})).json();
  assert.ok(guides.some((item:any)=>item._id===String(stored._id)));
  assert.ok(guides.every((item:any)=>item._id!==legacy.id&&!('hash' in item)));
  const rates=store.db.collection<{_id:string;count:number}>('rates');
  for(const [key,windowMs,count] of [['feedback-page',60000,120],['widget-script',60000,120]] as const){
   const bucket=Math.floor(Date.now()/windowMs);
   for(const n of [bucket,bucket+1])await rates.updateOne({_id:hash(key+':127.0.0.1:'+n)},{$set:{count}},{upsert:true});
  }
  assert.equal((await fetch(firstForm)).status,429);
  assert.equal((await fetch(origin+'/widget/'+id)).status,429);
 }finally{
  if(app.exitCode===null){const done=new Promise(resolve=>app.once('exit',resolve));app.kill('SIGTERM');await done;}
  capture.close();await client.close();await mongo.stop();
 }
});

test('reviewPageHref, reviewEmailText, and reviewEmailHtml handle edge cases consistently',()=>{
 assert.equal(reviewPageHref('https://site.test/page','alex+1@example.test',true),'https://site.test/page#fieldnotes-email=alex%2B1%40example.test');
 assert.equal(reviewPageHref('https://site.test/page','  Alex@Example.Test ',true),'https://site.test/page#fieldnotes-email=alex%40example.test');
 assert.equal(reviewPageHref('https://site.test/page','   ',true),'https://site.test/page');
 assert.equal(reviewPageHref('https://site.test/page','alex@example.test',true,'tok123'),'https://site.test/page#fieldnotes-email=alex%40example.test&review=tok123');
 assert.equal(reviewPageHref('https://site.test/page','',true,'tok123'),'https://site.test/page#fieldnotes-review=tok123');
 assert.equal(reviewPageHref('https://site.test/page','alex@example.test',false,'tok123'),'https://site.test/page');
 assert.equal(reviewPageHref('https://site.test/page#section','alex@example.test',true,'tok123'),'https://site.test/page#section');
 assert.equal(reviewPageHref('https://site.test/page','alex@example.test',false),'https://site.test/page');
 assert.equal(reviewPageHref('file:///shared/spec.pdf','alex@example.test',true),'file:///shared/spec.pdf');
 assert.equal(reviewPageHref('not a url','alex@example.test',true),'not a url');

 const review={
  projectName:'Site',
  pages:['https://site.test/a','https://site.test/b','/files/123'],
  pageLabels:['https://site.test/a','https://site.test/b','Spec.pdf'],
  pageLinks:['https://site.test/a#fieldnotes-email=a%40b.test','','javascript:alert(1)'],
  notes:'',
  reviewUrl:'https://app.test/join/tok',
  expiresAt:null
 };
 const text=reviewEmailText(review);
 assert.ok(text.includes('1. https://site.test/a#fieldnotes-email=a%40b.test'));
 assert.ok(text.includes('2. https://site.test/b'));
 assert.ok(text.includes('3. Spec.pdf'));
 assert.ok(!text.includes('javascript:'));

 const sentHtml=reviewEmailHtml(review,false);
 assert.match(sentHtml,/href="https:\/\/site\.test\/a#fieldnotes-email=a%40b\.test"/);
 assert.ok(!sentHtml.includes('javascript:'));

 const previewHtml=reviewEmailHtml(review,true);
 assert.doesNotMatch(previewHtml,/href="https:\/\/site\.test/);
 assert.match(previewHtml,/<a style="color:[^"]+text-decoration:underline">https:\/\/site\.test\/a<\/a>/);
 assert.match(previewHtml,/<li[^>]*>Spec\.pdf<\/li>/);
});
