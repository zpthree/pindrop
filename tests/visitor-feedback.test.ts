import {widgetIssuePage} from '../src/lib/issue-location.js';
import {matchingParticipants} from '../src/lib/mentions.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient,ObjectId} from 'mongodb';
import {spawn} from 'node:child_process';
import {Store} from '../src/lib/server/store.js';
import {issueDevice} from '../src/lib/server/extension-api.js';
import {addTeammate} from './team-fixture.js';

const testExtensionId='b'.repeat(32);
const testExtensionOrigin='chrome-extension://'+testExtensionId;

type AdminSession=NonNullable<Awaited<ReturnType<Store['consumeLogin']>>>;
type Post=(path:string,body:any,extra?:Record<string,string>,method?:string)=>Promise<Response>;

async function withVisitorApp<T=void>(
 dbName:string,
 port:number,
 setup:(ctx:{store:Store;admin:AdminSession})=>Promise<T>,
 run:(ctx:{origin:string;store:Store;admin:AdminSession;post:Post;state:T})=>Promise<void>,
 extraEnv:Record<string,string>={}
){
 const origin=`http://localhost:${port}`;
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect();
 const store=new Store(client.db(dbName));
 await store.init();
 const pepper=`synthetic-${dbName}-secret-32-bytes`;
 process.env.AUTH_CODE_SECRET=pepper;
 const admin=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!;
 let app:ReturnType<typeof spawn>|undefined;
 try{
  const state=await setup({store,admin});
  app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port',String(port),'--strictPort'],{
   env:{...process.env,APP_ENV:'development',NODE_ENV:'development',AUTH_CODE_SECRET:pepper,APP_ORIGIN:origin,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:dbName,ALLOWED_EMAIL_DOMAINS:'example.test',...extraEnv},
   stdio:'ignore'
  });
  const post:Post=(path,body,extra={},method='POST')=>fetch(origin+'/api/'+path,{method,headers:{Origin:origin,'Content-Type':'application/json',...extra},body:JSON.stringify(body)});
  let ready=false;
  for(let i=0;i<150;i++){try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}if(ready)break;await new Promise(resolve=>setTimeout(resolve,100));}
  assert.ok(ready);
  await run({origin,store,admin,post,state});
 }finally{
  if(app&&app.exitCode===null){const done=new Promise(resolve=>app!.once('exit',resolve));app.kill('SIGTERM');await done;}
  await client.close();await mongo.stop();
 }
}

test('widget links only navigate the parent on the same HTTP origin',()=>{
 const site='https://website.test';
 assert.equal(widgetIssuePage(site+'/checkout',site).target,'_top');
 for(const page of [site+'.other.test/',site+':8443/','http://website.test/']){
  assert.equal(widgetIssuePage(page,site).target,'_blank');
  assert.equal(widgetIssuePage(page,site).href,page);
 }
 for(const page of ['invalid','javascript:alert(1)','blob:https://website.test/id']){
  assert.equal(widgetIssuePage(page,site).target,'_blank');
  assert.equal(widgetIssuePage(page,site).href,undefined);
 }
});

test('website visitors can submit only to enabled projects without access to private feedback',()=>withVisitorApp('visitor_feedback',5178,async({store,admin})=>{
 const project=await store.createProject(admin.user,{name:'Visitor project'});
 const other=await store.createProject(admin.user,{name:'Private project'});
 await store.db.collection('projects').updateOne({_id:project._id},{$set:{origins:['https://old.test']}});
 return {project,other,id:String(project._id)};
},async({origin,store,admin,post,state:{project,other,id}})=>{
 const submission={title:'The button is hard to read',description:'Please increase contrast.',page:'https://website.test/products',email:'Alex@EXAMPLE.TEST',name:'Alex'};
  assert.equal((await post('visitor-feedback/'+id,submission)).status,404);
  assert.equal((await fetch(origin+'/widget/'+id)).status,404);
  assert.equal((await post('projects/'+id,{visitorFeedback:true},{},'PATCH')).status,401);
  const cookie={Cookie:'feedback_session='+admin.token};
  assert.equal((await post('projects/'+id,{visitorFeedback:true},cookie,'PATCH')).status,200);
  await assert.rejects(()=>store.updateProject({...admin.user,role:'member'},id,{visitorFeedback:false}),/Admin role required/);
  assert.ok(!Object.hasOwn(await store.project(id),'origins'));
  const script=await fetch(origin+'/widget/'+id);assert.equal(script.status,200);assert.match(script.headers.get('content-type')||'',/javascript/);
  const scriptText=await script.text();assert.ok(scriptText.includes('Visitor project')===false);assert.ok(!scriptText.includes(admin.token));assert.doesNotMatch(scriptText,/Created by|zachpatrick\.com|Zach Patrick/);
  assert.doesNotThrow(()=>new Function(scriptText));
  assert.ok(scriptText.includes('"environment":"production"'));
  const stagingScript=await fetch(origin+'/widget/'+id+'?environment='+encodeURIComponent(' staging '));assert.equal(stagingScript.status,200);
  const stagingScriptText=await stagingScript.text();
  assert.ok(stagingScriptText.includes('"environment":"staging"'));
  assert.ok((await (await fetch(origin+'/widget/'+id+'?environment=')).text()).includes('"environment":"production"'));
  assert.equal((await fetch(origin+'/widget/'+id+'?environment=review')).status,400);
  assert.equal((await fetch(origin+'/widget/'+id+'?environment='+'x'.repeat(81))).status,400);
  const projectsHtml=await (await fetch(origin+'/projects',{headers:cookie})).text();
  assert.ok(projectsHtml.includes('/widget/'+id+'?environment=production'));
  const landing=await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent(submission.page)+'&environment=staging');assert.equal(landing.status,200);
  assert.match(landing.headers.get('content-security-policy')||'',/frame-ancestors 'self' https:\/\/website.test/);
  for(const host of ['website.test;script-src','website.test,other.test',"website.test'","website.test%20other.test"]){
   const response=await fetch(origin+'/feedback/'+id+'?embed=1&page='+encodeURIComponent('https://'+host+'/'));
   assert.equal(response.status,400);
   assert.ok(!response.headers.get('content-security-policy')?.includes(host));
  }
  const html=await landing.text();const mainHtml=html.match(/<main[\s\S]*?<\/main>/)?.[0]??'';
  assert.ok(mainHtml.includes('What could be better?'));assert.ok(!mainHtml.includes('No account needed'));assert.ok(!mainHtml.includes('Visitor project'));assert.ok(!mainHtml.includes('Your name'));assert.ok(!html.includes('Email code'));
  assert.ok(mainHtml.includes('Add more details'));
  assert.match(mainHtml,/Your summary, details, and page path may be public while the issue is open\./);
  assert.match(mainHtml,/Add your email if you’d like us to follow up/);
  assert.ok(!/<input[^>]*type="email"[^>]*\brequired\b/.test(html));
  const prefilledHtml=await (await fetch(origin+'/feedback/'+id+'?embed=1&page='+encodeURIComponent(submission.page)+'&email='+encodeURIComponent('alex@example.test'))).text();
  const prefilledMain=prefilledHtml.match(/<main[\s\S]*?<\/main>/)?.[0]??'';
  assert.match(prefilledMain,/Commenting as[\s\S]*alex@example\.test/);
  assert.match(prefilledMain,/>New<\/button>[\s\S]*>Open<\/button>/);
  assert.ok(!prefilledMain.includes('Visitor project'));
  assert.equal((await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent(submission.page)+'&environment=review')).status,400);
  assert.equal((await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent('https://other.test/'))).status,200);
  assert.equal((await post('visitor-feedback/'+id,{...submission,page:'javascript:alert(1)'})).status,400);
  assert.equal((await post('visitor-feedback/'+id,submission,{Origin:'https://evil.test'})).status,403);
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:''})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,email:'invalid'})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,environment:'review'})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,environment:'x'.repeat(81)})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,environment:123})).status,400);
  const pin={selector:'#checkout',x:0.25,y:0.75,width:.4,height:.2};
  const screenshot='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const screenshotPin={x:0.5,y:0.6,width:.2,height:.1};
  const viewport={width:1000,height:800};
  assert.equal((await post('visitor-feedback/'+id,{...submission,pin:{...pin,x:2}})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,pin,screenshotPin})).status,400);
  await store.db.collection('contacts').insertMany(Array.from({length:500},(_,i)=>({
   ...store.scope,email:'a'+i+'@example.test',name:'Earlier visitor',role:'member',guest:true
  })));
  const response=await post('visitor-feedback/'+id,{...submission,pin,screenshot,screenshotPin,viewport,projectId:String(other._id),status:'resolved',dueDate:'2027-01-01',assigneeId:String(admin.user._id)});
  assert.equal(response.status,201);assert.deepEqual(await response.json(),{ok:true});assert.equal(response.headers.get('set-cookie'),null);
  const report=await store.db.collection('reports').findOne({title:submission.title});assert.ok(report);
  assert.equal(report.projectId,id);assert.equal(report.status,'open');assert.equal(report.dueDate,undefined);assert.equal(report.assigneeId,null);assert.equal(report.environment,'production');
  assert.deepEqual(report.pin,pin);
  assert.deepEqual(report.screenshotPin,screenshotPin);
  assert.deepEqual(report.viewport,viewport);
  assert.equal(report.hasScreenshot,true);
  const screenshotUrl=origin+'/api/reports/'+report._id+'/screenshot';
  assert.equal((await fetch(screenshotUrl)).status,401);
  const savedScreenshot=await fetch(screenshotUrl,{headers:cookie});
  assert.equal(savedScreenshot.status,200);
  assert.equal(savedScreenshot.headers.get('content-security-policy'),"default-src 'none'; sandbox");
  assert.equal(savedScreenshot.headers.get('x-robots-tag'),'noindex, nofollow');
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
  for(const path of ['/issues','/issues/'+report._id]){
   const page=await fetch(origin+path,{headers:cookie});
   assert.equal(page.status,200);const rendered=await page.text();assert.match(rendered,/Alex/);
   if(path!=='/issues')for(const author of authors)assert.ok(rendered.includes(author.name));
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
  assert.equal((await post('visitor-feedback/'+id,{title:'File note',page:'file:///Documents/Proof.pdf',email:'reader@example.test'})).status,201);
  const widget=origin+'/feedback/'+id+'?embed=1&page='+encodeURIComponent(submission.page);
  const samePathReport=await store.createReport(admin.user,{projectId:id,page:submission.page+'?token=private-query',title:'Same path',environment:'production'});
  await store.updateReport(admin.user,String(samePathReport._id),{status:'in_progress'});
  const resolvedReport=await store.createReport(admin.user,{projectId:id,page:submission.page,title:'Resolved widget issue',environment:'production',pin:{selector:'#done',x:0.5,y:0.5}});
  await store.updateReport(admin.user,String(resolvedReport._id),{status:'resolved'});
  const privateReview=await store.createReport(admin.user,{projectId:id,page:otherPage,title:'Private review',environment:'review'});
  const differentProjectReport=await store.createReport(admin.user,{projectId:String(other._id),page:submission.page,title:'Different project',environment:'production'});
  const site=new URL(submission.page).origin;
  const issuePath=(reportId:ObjectId,comment=false)=>'visitor-feedback/'+id+'/issues/'+reportId+(comment?'/comments':'')+'?origin='+encodeURIComponent(site);
  assert.equal(project.shareWebsiteIssues,false);
  assert.deepEqual((await store.widgetIssues(id,submission.page))[0].issues,[]);
  assert.equal((await fetch(origin+'/api/'+issuePath(report._id))).status,404);
  await store.updateProject(admin.user,id,{shareWebsiteIssues:true});
  const groups=await store.widgetIssues(id,submission.page);
  assert.deepEqual(groups.map(g=>[g.page,g.current,g.issues.length]),[[submission.page,true,4],[otherPage,false,1]]);
  assert.equal(groups[1].issues.length,1);
  assert.equal(groups[1].issues[0].title,'Another observation');
  assert.equal(groups[1].issues[0].feedbackNumber,1);
  assert.match(groups[1].issues[0].id,/^[a-f0-9]{24}$/);
  const pinnedIssue=groups[0].issues.find(item=>item.title===submission.title&&item.pin);
  assert.ok(pinnedIssue);
  assert.equal(pinnedIssue.id,String(report._id));
  assert.deepEqual(pinnedIssue.pin,pin);
  assert.equal(pinnedIssue.feedbackNumber,1);
  assert.ok(!('status' in pinnedIssue));
  assert.ok(!groups[0].issues.some(item=>item.title==='Resolved widget issue'));
  // Public widget issue detail, redaction, privacy & threaded comment replies
  await store.db.collection('rates').deleteMany({});
  await store.addComment(admin.user,String(report._id),'Look at ![shot](/api/comment-images/675f1234567890abcdef1234) cc @'+admin.user.username);
  const imageId='675f1234567890abcdef1234';
  await store.addComment(admin.user,String(report._id),'Plain bob+tag@co.test **@alice@co.com** (@user_'+admin.user._id+') [link](/api/comment-images/'+imageId+')\\n[ref]: /api/comment-images/'+imageId);
  const fileReport=await store.db.collection('reports').findOne({title:'File note'});
  assert.ok(fileReport);
  const detailRes=await fetch(origin+'/api/'+issuePath(report._id));
  assert.equal(detailRes.status,200);
  const detail=await detailRes.json();
  assert.equal(detail.id,String(report._id));
  assert.equal(detail.title,submission.title);
  assert.equal(detail.description,submission.description);
  assert.equal(detail.authorName,'Alex');
  assert.equal(detail.linkImages,true);
  assert.ok(Array.isArray(detail.comments)&&detail.comments.length>0);
  assert.ok(detail.comments.every((c:any)=>c.linkImages===true));
  const detailJson=JSON.stringify(detail);
  assert.doesNotMatch(detailJson,/alex@example|admin@example|writer1@|writer9@|@guest\.invalid|user_[a-f0-9]{24}|reporterId|assigneeId|iVBORw0KGgo|\/api\/comment-images\//i);
  assert.ok(!detailJson.includes(String(admin.user._id)));
  assert.doesNotMatch(detailJson,/bob\+tag|alice@|675f1234567890abcdef1234/);
  assert.ok(detail.comments.some((c:any)=>c.body.includes('Plain @Guest **@Guest** (@Team member)')));
  assert.ok(detail.comments.some((c:any)=>c.body.includes('*[Image attached — view on issue]*')&&c.body.includes('@Team member')));
  assert.equal((await fetch(origin+'/api/'+issuePath(resolvedReport._id))).status,404);
  assert.equal((await fetch(origin+'/api/'+issuePath(privateReview._id))).status,404);
  assert.equal((await fetch(origin+'/api/'+issuePath(differentProjectReport._id))).status,404);
  assert.equal((await fetch(origin+'/api/'+issuePath(fileReport._id))).status,404);
  assert.equal((await post(issuePath(fileReport._id,true),{body:'File note comment'})).status,404);
  // Cross-origin POST is rejected
  assert.equal((await post(issuePath(report._id,true),{body:'Evil origin'},{Origin:'https://evil.test'})).status,403);
  // Top-level comment, reply, and nested reply-to-reply flattening
  const commentRes=await post(issuePath(report._id,true),{body:'Looks like contrast is still low @'+admin.user.username+' ![Example](https://outside.test/pixel.png)',email:'',name:'Jordan'});
  assert.equal(commentRes.status,201);
  const postedComment=(await commentRes.json()).comment;
  assert.equal(postedComment.authorName,'Jordan');
  assert.equal(postedComment.parentId,null);
  assert.equal(postedComment.replyToId,null);
  const inboxThread=await (await fetch(origin+'/issues/'+report._id,{headers:cookie})).text();
  assert.match(inboxThread,/<a href="https:\/\/outside\.test\/pixel\.png"[^>]*>Example<\/a>/);
  assert.doesNotMatch(inboxThread,/<img\b[^>]*src="https:\/\/outside\.test\/pixel\.png"/);
  // Visitor comments never create mention notifications
  assert.equal(await store.db.collection('notifications').countDocuments({commentId:postedComment.id}),0);
  const replyRes=await post(issuePath(report._id,true),{body:'Agreed, especially on mobile',email:'sam@example.test',name:'Sam',replyToId:postedComment.id});
  assert.equal(replyRes.status,201);
  const postedReply=(await replyRes.json()).comment;
  assert.equal(postedReply.authorName,'Sam');
  assert.equal(postedReply.parentId,postedComment.id);
  assert.equal(postedReply.replyToId,postedComment.id);
  const nestedReplyRes=await post(issuePath(report._id,true),{body:'Reply to reply',email:'',name:'Taylor',replyToId:postedReply.id});
  assert.equal(nestedReplyRes.status,201);
  const nestedReply=(await nestedReplyRes.json()).comment;
  assert.equal(nestedReply.parentId,postedComment.id);
  assert.equal(nestedReply.replyToId,postedReply.id);
  // Email-to-name oracle check: probing an existing contact email must echo only caller's name, never stored contact name
  const probeRes=await post(issuePath(report._id,true),{body:'Probe with custom name',email:'alex@example.test',name:'__probe__'});
  assert.equal(probeRes.status,201);
  assert.equal((await probeRes.json()).comment.authorName,'__probe__');
  const probeBlankRes=await post(issuePath(report._id,true),{body:'Probe with blank name',email:'alex@example.test',name:''});
  assert.equal(probeBlankRes.status,201);
  assert.equal((await probeBlankRes.json()).comment.authorName,'Guest');
  // Deleted root with surviving replies stays as placeholder; deleted standalone root is omitted; replying to deleted fails with 404
  const standaloneComment=await store.addComment(admin.user,String(report._id),'Will be deleted');
  await store.db.collection('comments').updateOne({_id:standaloneComment._id},{$set:{deletedAt:new Date()}});
  assert.equal((await post(issuePath(report._id,true),{body:'Reply to deleted',replyToId:String(standaloneComment._id)})).status,404);
  await store.db.collection('comments').updateOne({_id:new ObjectId(postedComment.id)},{$set:{deletedAt:new Date()}});
  const detailWithDeleted=await (await fetch(origin+'/api/'+issuePath(report._id))).json();
  assert.ok(!detailWithDeleted.comments.some((c:any)=>c.id===String(standaloneComment._id)));
  const deletedRoot=detailWithDeleted.comments.find((c:any)=>c.id===postedComment.id);
  assert.ok(deletedRoot&&deletedRoot.deleted===true&&deletedRoot.body===''&&deletedRoot.authorName==='');
  assert.ok(detailWithDeleted.comments.some((c:any)=>c.id===postedReply.id&&c.parentId===postedComment.id));
  assert.ok(detailWithDeleted.comments.some((c:any)=>c.id===nestedReply.id&&c.parentId===postedComment.id&&c.replyToId===postedReply.id));
  // Validation & zero orphan contacts on invalid comment submissions
  await store.db.collection('rates').deleteMany({});
  const otherReportComment=await store.addComment(admin.user,String(samePathReport._id),'Other report comment');
  const contactsBeforeInvalid=await store.db.collection('contacts').countDocuments({});
  assert.equal((await post(issuePath(report._id,true),{body:'   '})).status,400);
  assert.equal((await post(issuePath(report._id,true),{body:'x'.repeat(5001)})).status,400);
  assert.equal((await post(issuePath(report._id,true),{body:'Ok',name:'n'.repeat(81)})).status,400);
  assert.equal((await post(issuePath(report._id,true),{body:'Ok',email:'spoof@guest.invalid'})).status,400);
  assert.equal((await post(issuePath(report._id,true),{body:'Ok',email:'bad-email'})).status,400);
  assert.equal((await post(issuePath(report._id,true),{body:'Ok',email:123})).status,400);
  assert.equal((await post(issuePath(report._id,true),{body:'Bad id format',replyToId:'not-an-id'})).status,400);
  assert.equal((await post(issuePath(report._id,true),{body:'Cross-report reply',replyToId:String(otherReportComment._id)})).status,404);
  assert.equal((await post(issuePath(report._id,true),{body:'Bad parent',replyToId:String(new ObjectId())})).status,404);
  assert.equal((await post(issuePath(resolvedReport._id,true),{body:'Cannot reply to resolved'})).status,404);
  assert.equal(await store.db.collection('contacts').countDocuments({}),contactsBeforeInvalid);
  // >300 root comments returns the newest 300 roots
  const manyReport=await store.createReport(admin.user,{projectId:id,page:'https://website.test/busy-thread',title:'Busy thread',environment:'production'});
  const baseTime=Date.now()-400_000;
  await store.db.collection('comments').insertMany(Array.from({length:305},(_,i)=>({
   ...store.scope,_id:new ObjectId(),reportId:String(manyReport._id),projectId:id,
   authorId:String(admin.user._id),body:`Root note ${i+1}`,mentions:[],createdAt:new Date(baseTime+i*1000)
  })));
  const busyDetail=await store.widgetIssueDetail(id,String(manyReport._id),site);
  assert.equal(busyDetail.comments.length,300);
  assert.equal(busyDetail.comments[0].body,'Root note 6');
  assert.equal(busyDetail.comments.at(-1)?.body,'Root note 305');
  await store.db.collection('reports').deleteOne({_id:manyReport._id});
  await store.db.collection('comments').deleteMany({reportId:String(manyReport._id)});
  // Rate limiting on GET issue detail (120/15m)
  await store.db.collection('rates').deleteMany({});
  assert.equal((await fetch(origin+'/api/'+issuePath(report._id))).status,200);
  await store.db.collection('rates').updateMany({},{$set:{count:120}});
  assert.equal((await fetch(origin+'/api/'+issuePath(report._id))).status,429);
  await store.db.collection('rates').deleteMany({});
  const embedded=await (await fetch(widget)).text();
  const sections=embedded.match(/<details\b[\s\S]*?<\/details>/g)??[];
  assert.equal(sections.length,2);
  assert.match(sections[0],/<details[^>]*\bopen\b[^>]*>[\s\S]*Current page[\s\S]*Same path/);
  assert.match(sections[0],/<a[^>]*class="issue-link[^"]*"[^>]*href="https:\/\/website\.test\/products#fieldnotes-pin=[^"]*"[^>]*target="_top"/);
  assert.doesNotMatch(sections[0],/In progress|Resolved widget issue/);
  assert.doesNotMatch(sections[1],/<details[^>]*\bopen\b/);
  assert.match(sections[1],/<a[^>]*class="issue-link[^"]*"[^>]*href="https:\/\/website\.test\/checkout"[^>]*target="_top"[^>]*rel="noopener noreferrer"[^>]*>[\s\S]*Another observation/);
  assert.doesNotMatch(sections[1],/<small>/);
  assert.doesNotMatch(embedded,/private-query|Private review|Different project|File note|Resolved widget issue|alex@example|writer1@|Please increase contrast|iVBORw0KGgo|reporterId|assigneeId/i);
  assert.ok(!embedded.includes(admin.token));
  await store.db.collection('projects').updateOne({_id:project._id},{$unset:{shareWebsiteIssues:1}});
  assert.deepEqual(await store.widgetIssues(id,submission.page),[{page:submission.page,current:true,issues:[]}]);
  assert.equal((await fetch(origin+'/api/'+issuePath(report._id))).status,404);
  assert.equal((await post(issuePath(report._id,true),{body:'Hidden issue'})).status,404);
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:'Public widget note',widgetPublic:true,environment:'  staging  '})).status,201);
  const publicNote=await store.db.collection('reports').findOne({title:'Public widget note'});
  assert.equal(publicNote?.environment,'staging');
  assert.deepEqual((await store.widgetIssues(id,submission.page))[0].issues,[{id:String(publicNote!._id),title:'Public widget note',feedbackNumber:5}]);
  // widgetPublic: true issue IS accessible even when shareWebsiteIssues is unset
  assert.equal((await fetch(origin+'/api/'+issuePath(publicNote!._id))).status,200);
  assert.equal((await post(issuePath(publicNote!._id,true),{body:'Comment on widgetPublic issue'})).status,201);
  await store.updateProject(admin.user,id,{shareWebsiteIssues:true});
  assert.equal((await store.widgetIssues(id,submission.page))[0].issues.length,5);
  await store.db.collection('rates').deleteMany({});
  for(let i=0;i<20;i++)assert.equal((await post('visitor-feedback/'+id,submission)).status,201);
  assert.equal((await post('visitor-feedback/'+id,submission)).status,429);
  assert.equal((await post(issuePath(report._id,true),{body:'Rate limited comment'})).status,429);
  await store.db.collection('rates').deleteMany({});
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:'Anonymous feedback',email:'',name:'Anonymous Reviewer'})).status,201);
  const anonReport=await store.db.collection('reports').findOne({title:'Anonymous feedback'});
  assert.ok(anonReport);
  const anonSummary=await store.userSummary(anonReport.reporterId);
  assert.equal(anonSummary.guest,true);
  assert.equal(anonSummary.contactEmail,undefined);
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:'Anonymous undefined',email:undefined})).status,201);
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:'Anonymous null',email:null})).status,201);
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:'Anonymous spaces',email:'   '})).status,201);
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:'Bad type',email:123})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:'Synthetic domain',email:'spoof@guest.invalid'})).status,400);
  const anonUndefined=await store.db.collection('reports').findOne({title:'Anonymous undefined'});
  assert.ok(anonUndefined);
  assert.notEqual(anonUndefined.reporterId,anonReport.reporterId);
  const listedUsers=await (await fetch(origin+'/api/users?id='+anonReport.reporterId+'&id='+guest._id,{headers:cookie})).json();
  const anonUser=listedUsers.find((u:any)=>u._id===anonReport.reporterId);
  const emailGuest=listedUsers.find((u:any)=>u._id===String(guest._id));
  assert.equal(anonUser?.hasContactEmail,false);
  assert.equal(anonUser?.email,undefined);
  assert.equal(emailGuest?.hasContactEmail,true);
  assert.ok(!JSON.stringify(listedUsers).includes('@guest.invalid'));
  assert.ok(!JSON.stringify(await store.userProfile(anonReport.reporterId)).includes('@guest.invalid'));
  const resolvedOnlyPage='https://website.test/resolved-only';
  const resolvedOnly=await store.createReport(admin.user,{projectId:id,page:resolvedOnlyPage,title:'Only resolved on page',environment:'production'});
  await store.updateReport(admin.user,String(resolvedOnly._id),{status:'resolved'});
  const changesReq=await store.createReport(admin.user,{projectId:id,page:otherPage,title:'Needs tweaks',environment:'production'});
  await store.updateReport(admin.user,String(changesReq._id),{status:'changes_required'});
  const updatedGroups=await store.widgetIssues(id,submission.page);
  assert.ok(!updatedGroups.some(g=>g.page===resolvedOnlyPage));
  const otherGroup=updatedGroups.find(g=>g.page===otherPage);
  assert.ok(otherGroup?.issues.some(i=>i.title==='Needs tweaks'));
  assert.ok(!otherGroup?.issues.some(i=>'status' in i));
  const resolvedCurrentHtml=await (await fetch(origin+'/feedback/'+id+'?embed=1&page='+encodeURIComponent(resolvedOnlyPage))).text();
  assert.match(resolvedCurrentHtml,/No open issues on this page\./);
  assert.doesNotMatch(resolvedCurrentHtml,/Only resolved on page/);
  // Only team-created targets can receive the signed-in member email.
  const anonInboxHtml=await (await fetch(origin+'/issues/'+anonReport._id,{headers:cookie})).text();
  assert.match(anonInboxHtml,/No email provided/);
  assert.doesNotMatch(anonInboxHtml, /#fieldnotes-email=|admin%40example.test/);
  const teamHtml=await (await fetch(origin+'/issues/'+changesReq._id,{headers:cookie})).text();
  assert.ok(teamHtml.includes('#fieldnotes-email=admin%40example.test'));
  const emailInboxHtml=await (await fetch(origin+'/issues/'+report._id,{headers:cookie})).text();
  assert.match(emailInboxHtml,/Email unverified/);
  assert.match(emailInboxHtml,/#fieldnotes-pin=/);
  assert.doesNotMatch(emailInboxHtml,/admin%40example.test/);
  const proof=await store.createProof(admin.user,{projectId:id,title:'Widget proof',pages:['https://website.test/proof-page']});
  const uploadPage=origin+'/files/'+new ObjectId();
  assert.equal((await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent(uploadPage))).status,400);
  assert.equal((await post('visitor-feedback/'+id,{title:'Upload probe',page:uploadPage})).status,400);
  const publicForm=await (await fetch(origin+'/feedback/'+id+'?embed=1&page='+encodeURIComponent(proof.pages[0]))).text();
  assert.ok(!publicForm.includes(proof.title));
  const note=await post('visitor-feedback/'+id,{title:'Anon proof note',description:'Looks good',page:proof.pages[0],requireChanges:true});
  assert.equal(note.status,201);
  assert.deepEqual(await note.json(),{ok:true});
  assert.equal((await store.db.collection('reports').findOne({title:'Anon proof note'}))?.proofId,null);
  assert.equal((await store.proof(String(proof._id))).status,proof.status);
  // A public screenshot also stays independent of the internal proof.
  const proofShotRes=await post('visitor-feedback/'+id,{title:'Proof standalone screenshot',page:'https://website.test/proof-page',email:'',screenshot,viewport:{width:1280,height:900,scrollX:0,scrollY:0}});
  assert.equal(proofShotRes.status,201);
  assert.deepEqual(await proofShotRes.json(),{ok:true});
  const proofShotReport=await store.db.collection('reports').findOne({title:'Proof standalone screenshot'});
  assert.ok(proofShotReport);
  assert.equal(proofShotReport.proofId,null);
  assert.equal(proofShotReport.hasScreenshot,true);
  assert.equal(proofShotReport.pin,null);
  assert.equal(await store.db.collection('proofComments').countDocuments({proofId:String(proof._id)}),0);
  const proofHtml=await (await fetch(origin+'/proofs/'+proof._id,{headers:cookie})).text();
  // Separate widget issues on the proof URL stay unattached (not linkedIssues) but show under Related issues.
  assert.match(proofHtml,/Related issues/);
  assert.match(proofHtml,/Anon proof note/);
  assert.match(proofHtml,/Proof standalone screenshot/);
  const proofDetailRes=await (await fetch(origin+'/api/proofs/'+proof._id,{headers:cookie})).json();
  assert.equal(proofDetailRes.linkedIssues.length,0);
  assert.deepEqual(proofDetailRes.relatedIssues.map((r:any)=>r.title).sort(),['Anon proof note','Proof standalone screenshot']);
  assert.deepEqual(proofDetailRes.relatedIssuesSummary,{total:2,open:2,truncated:false});
  const apiProofToken=proofDetailRes.proofLinkTokens?.['https://website.test'];
  assert.ok(typeof apiProofToken==='string'&&apiProofToken.startsWith('p.'+proof._id+'.'));
  const htmlTokenMatch=proofHtml.match(new RegExp('https://website\\.test/proof-page#fieldnotes-email='+encodeURIComponent('admin@example.test').replaceAll('.','\\.')+'(?:&amp;|&)review=(p\\.'+proof._id+'\\.\\d+\\.[A-Za-z0-9_-]{43})'));
  assert.ok(htmlTokenMatch,'expected proof page link to include signed proof token');
  const htmlProofToken=htmlTokenMatch[1];
  // Embedded widget with the proof link token resolves the active proof (including trailing-slash redirects) and attaches visual feedback.
  const proofWidgetForm=await (await fetch(origin+'/feedback/'+id+'?embed=1&page='+encodeURIComponent(proof.pages[0]+'/')+'&proof='+encodeURIComponent(htmlProofToken))).text();
  assert.ok(proofWidgetForm.includes(proof.title));
  assert.ok(proofWidgetForm.includes('Exit review mode'));
  assert.doesNotMatch(proofWidgetForm,/public while the issue is open/);
  // Invalid/mismatched proof context explicitly warns and requires opt-in instead of silently falling back to public submission.
  const unrelatedWidgetForm=await (await fetch(origin+'/feedback/'+id+'?embed=1&page='+encodeURIComponent(otherPage)+'&proof='+encodeURIComponent(htmlProofToken))).text();
  assert.ok(!unrelatedWidgetForm.includes(proof.title));
  assert.match(unrelatedWidgetForm,/Proof review unavailable/);
  assert.match(unrelatedWidgetForm,/Submit as public issue instead/);
  assert.doesNotMatch(unrelatedWidgetForm,/public while the issue is open/);
  const linkedWidgetShot=await post('proof-feedback/'+id,{
   title:'Linked widget screenshot',page:'https://website.test/proof-page/',email:'admin@example.test',
   proofToken:htmlProofToken,screenshot,viewport:{width:1280,height:900,scrollX:0,scrollY:0}
  });
  assert.equal(linkedWidgetShot.status,201);
  assert.deepEqual(await linkedWidgetShot.json(),{ok:true});
  const linkedWidgetReport=await store.db.collection('reports').findOne({title:'Linked widget screenshot'});
  assert.ok(linkedWidgetReport);
  assert.equal(linkedWidgetReport.proofId,String(proof._id));
  assert.equal(linkedWidgetReport.reporterId,String(admin.user._id));
  assert.equal(linkedWidgetReport.visitorSubmitted,true);
  assert.equal(linkedWidgetReport.privateReview,true);
  assert.notEqual(linkedWidgetReport.widgetPublic,true);
  assert.equal(await store.db.collection('contacts').countDocuments({...store.scope,email:'admin@example.test'}),0);
  const linkedIssueHtml=await (await fetch(origin+'/issues/'+linkedWidgetReport._id,{headers:cookie})).text();
  assert.doesNotMatch(linkedIssueHtml,/Guest · Visitor/);
  assert.doesNotMatch(linkedIssueHtml,/Set name/);
  assert.doesNotMatch(linkedIssueHtml,/Email unverified/);
  assert.ok(!(await store.widgetIssues(id,proof.pages[0])).some(g=>g.issues.some(i=>i.title==='Linked widget screenshot')));
  // Unlinking a private widget proof issue while shareWebsiteIssues is enabled must NOT expose it publicly.
  const hadShareWebsiteIssues=(await store.project(id)).shareWebsiteIssues===true;
  await store.updateProject(admin.user,id,{shareWebsiteIssues:true});
  await store.updateReport(admin.user,String(linkedWidgetReport._id),{proofId:null});
  assert.ok(!(await store.widgetIssues(id,proof.pages[0])).some(g=>g.issues.some(i=>i.title==='Linked widget screenshot')));
  assert.equal((await fetch(origin+'/api/visitor-feedback/'+id+'/issues/'+linkedWidgetReport._id+'?origin='+encodeURIComponent(site))).status,404);
  await store.updateReport(admin.user,String(linkedWidgetReport._id),{proofId:String(proof._id)});
  await store.updateProject(admin.user,id,{shareWebsiteIssues:hadShareWebsiteIssues});
  // Unverified widget require_changes using a member's email attributes the comment to the member without revoking their verified approval.
  await store.updateProof(admin.user,String(proof._id),{assigneeIds:[String(admin.user._id)],requiredApproverIds:[String(admin.user._id)]});
  await store.setProofApproval(admin.user,String(proof._id),true);
  const linkedWidgetComment=await post('proof-feedback/'+id,{
   title:'Widget proof comment',description:'Looks sharp',page:proof.pages[0],email:'admin@example.test',
   proofToken:htmlProofToken,requireChanges:true
  });
  assert.equal(linkedWidgetComment.status,201);
  assert.deepEqual(await linkedWidgetComment.json(),{ok:true,kind:'proof_comment'});
  const widgetProofComments=await store.db.collection('proofComments').find({proofId:String(proof._id)}).toArray();
  assert.equal(widgetProofComments.length,1);
  assert.equal(widgetProofComments[0].authorId,String(admin.user._id));
  assert.equal(widgetProofComments[0].unverifiedAuthor,true);
  const proofWithCommentHtml=await (await fetch(origin+'/proofs/'+proof._id,{headers:cookie})).text();
  assert.doesNotMatch(proofWithCommentHtml,/Email unverified/);
  const adminProfileHtml=await (await fetch(origin+'/users/'+admin.user._id,{headers:cookie})).text();
  const memberRowMatch=adminProfileHtml.match(/<tr\b(?:(?!<\/tr>)[\s\S])*?Linked widget screenshot(?:(?!<\/tr>)[\s\S])*?<\/tr>/);
  assert.ok(memberRowMatch);
  assert.doesNotMatch(memberRowMatch[0],/Email unverified/);
  const proofAfterWidgetChange=await store.proof(String(proof._id));
  assert.equal(proofAfterWidgetChange.status,'changes_required');
  assert.equal(proofAfterWidgetChange.approvals.some((a:any)=>a.userId===String(admin.user._id)),true);
  // Pending (unaccepted) organization invitees are not active members and fall back to guest contacts.
  await store.organizations.invite(store.organizationId,admin.user.email,'pending-member@example.test','member');
  const pendingSubmission=await post('proof-feedback/'+id,{
   title:'Pending invitee screenshot',page:proof.pages[0],email:'pending-member@example.test',
   proofToken:htmlProofToken,pin
  });
  assert.equal(pendingSubmission.status,201);
  const pendingReport=await store.db.collection('reports').findOne({title:'Pending invitee screenshot'});
  assert.ok(pendingReport);
  const pendingContact=await store.db.collection('contacts').findOne({...store.scope,email:'pending-member@example.test'});
  assert.ok(pendingContact);
  assert.equal(pendingReport.reporterId,String(pendingContact._id));
  // Public widget submissions using a member email link internally to the member but still display as Guest publicly.
  const memberPublicRes=await post('visitor-feedback/'+id,{
   title:'Member public widget issue',page:submission.page,email:admin.user.email,widgetPublic:true
  });
  assert.equal(memberPublicRes.status,201);
  const memberPublicReport=await store.db.collection('reports').findOne({title:'Member public widget issue'});
  assert.ok(memberPublicReport);
  assert.equal(memberPublicReport.reporterId,String(admin.user._id));
  assert.equal(memberPublicReport.visitorSubmitted,true);
  const publicWidgetDetail=await store.widgetIssueDetail(id,String(memberPublicReport._id),site);
  assert.equal(publicWidgetDetail.authorName,'Guest');
  // Submitting with a purpose-limited review widget token attaches visual issues, while the raw guide token is rejected.
  const reviewGuide=await store.createReviewRequest(admin.user,{proofId:String(proof._id),recipients:['guest@outside.test']});
  assert.equal((await post('proof-feedback/'+id,{title:'Raw guide token rejected',page:proof.pages[0],email:'guest@outside.test',proofToken:reviewGuide.token,pin})).status,410);
  const reviewWidgetToken=store.signReviewWidgetToken(id,reviewGuide.id,String(proof._id),proof.pages[0])!;
  const reviewWidgetPin=await post('proof-feedback/'+id,{
   title:'Review guide pinned issue',page:proof.pages[0],email:'guest@outside.test',
   proofToken:reviewWidgetToken,pin
  });
  assert.equal(reviewWidgetPin.status,201);
  const reviewPinnedDoc=await store.db.collection('reports').findOne({title:'Review guide pinned issue'});
  assert.equal(reviewPinnedDoc?.proofId,String(proof._id));
  assert.equal(reviewPinnedDoc?.privateReview,true);
  const outsideGuestContact=await store.db.collection('contacts').findOne({...store.scope,email:'guest@outside.test'});
  assert.ok(outsideGuestContact);
  assert.equal(reviewPinnedDoc?.reporterId,String(outsideGuestContact._id));
  // Wrong page, wrong origin, or tampered token is rejected on the proof-feedback endpoint.
  assert.equal((await post('proof-feedback/'+id,{title:'Wrong page',page:otherPage,proofToken:htmlProofToken,pin})).status,410);
  assert.equal((await post('proof-feedback/'+id,{title:'Bad token',page:proof.pages[0],proofToken:'p.'+proof._id+'.9999999999.'+'a'.repeat(43),pin})).status,410);
  // Execute the compiled widget script in a mock DOM to verify fragment parsing, sessionStorage, hashchange switching, and exit review mode.
  function mountWidgetRuntime(initialHref:string,storageImpl?:{getItem(k:string):string|null;setItem(k:string,v:string):void;removeItem(k:string):void}){
   let currentUrl=new URL(initialHref);
   const winListeners=new Map<string,Array<(e:any)=>void>>();
   const postedToFrame:any[]=[];
   let frameEl:any=null;
   let launcherBtn:any=null;
   class MockClassList{
    private set=new Set<string>();
    add(...names:string[]){for(const n of names)this.set.add(n);}
    remove(...names:string[]){for(const n of names)this.set.delete(n);}
    toggle(name:string,force?:boolean){const on=force===undefined?!this.set.has(name):force;if(on)this.set.add(name);else this.set.delete(name);}
   }
   class MockEl{
    tagName:string;id='';className='';textContent='';innerHTML='';hidden=false;inert=false;src='';type='';title='';
    style:Record<string,string>={};attrs:Record<string,string>={};children:any[]=[];classList=new MockClassList();
    contentWindow:any=null;onclick:any=null;
    constructor(tag:string){
     this.tagName=tag.toUpperCase();
     if(this.tagName==='IFRAME'){
      this.contentWindow={postMessage:(msg:any,targetOrigin:string)=>{postedToFrame.push({msg,targetOrigin});}};
      frameEl=this;
     }
    }
    setAttribute(k:string,v:string){this.attrs[k]=v;}
    append(...nodes:any[]){this.children.push(...nodes);}
    replaceChildren(...nodes:any[]){this.children=[...nodes];}
    focus(){}
    addEventListener(){}
    attachShadow(){return new MockEl('shadow');}
    getBoundingClientRect(){return {left:0,top:0,width:100,height:40,right:100,bottom:40};}
   }
   const locationObj={
    get href(){return currentUrl.href;},
    get pathname(){return currentUrl.pathname;},
    get search(){return currentUrl.search;},
    get hash(){return currentUrl.hash;},
    set hash(v:string){currentUrl.hash=v;}
   };
   const historyObj={
    state:null,
    replaceState(_state:any,_title:string,next:string){currentUrl=new URL(next,currentUrl.origin);}
   };
   const docObj={
    documentElement:new MockEl('html'),
    body:new MockEl('body'),
    getElementById:()=>null,
    querySelector:()=>null,
    querySelectorAll:()=>[],
    createElement:(tag:string)=>{
     const el=new MockEl(tag);
     if(tag==='button'&&!launcherBtn)launcherBtn=el;
     return el;
    },
    addEventListener:()=>{}
   };
   const winObj:any={
    location:locationObj,history:historyObj,document:docObj,innerWidth:1280,innerHeight:900,
    navigator:{mediaDevices:undefined},
    addEventListener:(type:string,fn:(e:any)=>void)=>{const list=winListeners.get(type)??[];list.push(fn);winListeners.set(type,list);},
    removeEventListener:()=>{},
    setTimeout:()=>1,clearTimeout:()=>{},
    requestAnimationFrame:(cb:()=>void)=>{cb();return 1;},cancelAnimationFrame:()=>{},
    sessionStorage:storageImpl,
    MutationObserver:class{observe(){}disconnect(){}},
    Element:MockEl,URL,URLSearchParams,AbortController
   };
   winObj.window=winObj;winObj.top=winObj;
   const ctx=vm.createContext(winObj);
   vm.runInContext(scriptText,ctx);
   const emit=(type:string,ev:any)=>{for(const fn of winListeners.get(type)??[])fn(ev);};
   return {
    get href(){return currentUrl.href;},
    get frame(){return frameEl;},
    get launcher(){return launcherBtn;},
    postedToFrame,
    setHashAndEmit(nextHash:string){currentUrl.hash=nextHash;emit('hashchange',{});},
    sendFrameMessage(data:any){emit('message',{origin,source:frameEl.contentWindow,data});}
   };
  }
  const storeMap=new Map<string,string>();
  const mockStorage={
   getItem:(k:string)=>storeMap.get(k)??null,
   setItem:(k:string,v:string)=>{storeMap.set(k,v);},
   removeItem:(k:string)=>{storeMap.delete(k);}
  };
  const proof2=await store.createProof(admin.user,{projectId:id,title:'Second proof on same page',pages:[proof.pages[0]]});
  const proof2Token=store.signProofLinkToken(id,String(proof2._id),proof.pages[0])!;
  // 1. Initial load parses email + proof token, scrubs fragment, persists to sessionStorage, and loads iframe with ?proof=.
  const w1=mountWidgetRuntime(proof.pages[0]+'#fieldnotes-email='+encodeURIComponent('admin@example.test')+'&review='+encodeURIComponent(htmlProofToken),mockStorage);
  assert.ok(w1.launcher.innerHTML.includes('viewBox="0 0 32 32"'));
  assert.ok(w1.launcher.innerHTML.includes('M1 16a15 15 0 1 1 15 15h-3.5v-6.708A9 9 0 1 0 7 16v10l-3.95 3.95A1.2 1.2 0 0 1 1 29.1Z'));
  assert.ok(!w1.launcher.innerHTML.includes('<span>'));
  assert.equal(w1.launcher.title,'Report an issue');
  assert.ok(scriptText.includes('button svg{width:22px;height:22px;flex:none;fill:currentColor}'));
  assert.equal(w1.href,proof.pages[0]);
  assert.equal(storeMap.get('fieldnotes-review:'+id),htmlProofToken);
  w1.launcher.onclick();
  const loaded1=new URL(w1.frame.src);
  const load1=loaded1.searchParams.get('load');
  assert.equal(loaded1.searchParams.get('proof'),htmlProofToken);
  assert.equal(loaded1.searchParams.get('email'),'admin@example.test');
  // 2. Switching to another proof on the same page via hashchange immediately reloads the open iframe.
  w1.setHashAndEmit('#fieldnotes-email='+encodeURIComponent('admin@example.test')+'&review='+encodeURIComponent(proof2Token));
  assert.equal(w1.href,proof.pages[0]);
  const loaded2=new URL(w1.frame.src);
  const load2=loaded2.searchParams.get('load');
  assert.notEqual(load2,load1);
  assert.equal(loaded2.searchParams.get('proof'),proof2Token);
  assert.equal(storeMap.get('fieldnotes-review:'+id),proof2Token);
  // 3. Stale iframe load tokens fail fieldnotes-check-page and are ignored on fieldnotes-clear-review; current load succeeds.
  w1.sendFrameMessage({type:'fieldnotes-check-page',id:6,load:load1});
  assert.deepEqual({...w1.postedToFrame.at(-1)?.msg},{type:'fieldnotes-page-result',id:6,current:false});
  w1.sendFrameMessage({type:'fieldnotes-clear-review',load:load1});
  assert.equal(storeMap.get('fieldnotes-review:'+id),proof2Token);
  w1.sendFrameMessage({type:'fieldnotes-check-page',id:7,load:load2});
  assert.deepEqual({...w1.postedToFrame.at(-1)?.msg},{type:'fieldnotes-page-result',id:7,current:true});
  w1.sendFrameMessage({type:'fieldnotes-clear-review',load:load2});
  assert.equal(storeMap.has('fieldnotes-review:'+id),false);
  assert.equal(new URL(w1.frame.src).searchParams.get('proof'),null);
  // 4. Reload restores token from sessionStorage, and an email-only hash clears prior proof context.
  storeMap.set('fieldnotes-review:'+id,reviewWidgetToken);
  const w2=mountWidgetRuntime(proof.pages[0],mockStorage);
  w2.launcher.onclick();
  assert.equal(new URL(w2.frame.src).searchParams.get('proof'),reviewWidgetToken);
  w2.setHashAndEmit('#fieldnotes-email='+encodeURIComponent('admin@example.test'));
  assert.equal(storeMap.has('fieldnotes-review:'+id),false);
  assert.equal(new URL(w2.frame.src).searchParams.get('proof'),null);
  // 5. Malformed/truncated review links clear any prior credential and load ?proof=invalid instead of silently opening the public form.
  storeMap.set('fieldnotes-review:'+id,reviewWidgetToken);
  const wMalformed=mountWidgetRuntime(proof.pages[0]+'#fieldnotes-email='+encodeURIComponent('admin@example.test')+'&review=truncated',mockStorage);
  assert.equal(storeMap.has('fieldnotes-review:'+id),false);
  wMalformed.launcher.onclick();
  assert.equal(new URL(wMalformed.frame.src).searchParams.get('proof'),'invalid');
  const wFreshMalformed=mountWidgetRuntime(proof.pages[0]+'?#fieldnotes-review=truncated',mockStorage);
  assert.equal(wFreshMalformed.href,proof.pages[0]+'?');
  wFreshMalformed.launcher.onclick();
  assert.equal(new URL(wFreshMalformed.frame.src).searchParams.get('proof'),'invalid');
  // Oversized combined #fieldnotes-email=...&review=... also clears prior credentials and loads ?proof=invalid.
  storeMap.set('fieldnotes-review:'+id,reviewWidgetToken);
  const wOversized=mountWidgetRuntime(proof.pages[0]+'#fieldnotes-email='+encodeURIComponent('admin@example.test')+'&review='+'x'.repeat(1100),mockStorage);
  assert.equal(storeMap.has('fieldnotes-review:'+id),false);
  assert.equal(wOversized.href,proof.pages[0]);
  wOversized.launcher.onclick();
  assert.equal(new URL(wOversized.frame.src).searchParams.get('proof'),'invalid');
  // 6. Disabled/throwing sessionStorage still works in-memory.
  const throwingStorage={getItem(){throw new Error('blocked');},setItem(){throw new Error('blocked');},removeItem(){throw new Error('blocked');}};
  const w3=mountWidgetRuntime(proof.pages[0]+'#fieldnotes-review='+encodeURIComponent(htmlProofToken),throwingStorage);
  assert.equal(w3.href,proof.pages[0]);
  w3.launcher.onclick();
  assert.equal(new URL(w3.frame.src).searchParams.get('proof'),htmlProofToken);
  await store.db.collection('rates').deleteMany({});
  await addTeammate(store,'nonadmin@example.test');
  const nonAdmin=(await store.consumeLogin(await store.issueLogin('nonadmin@example.test'),'nonadmin@example.test'))!;
  assert.equal((await post('projects/'+id,{requireVisitorEmail:true},{Cookie:'feedback_session='+nonAdmin.token},'PATCH')).status,403);
  assert.equal((await post('projects/'+id,{requireVisitorEmail:'yes'},cookie,'PATCH')).status,400);
  assert.equal((await post('projects/'+id,{requireVisitorEmail:true},cookie,'PATCH')).status,200);
  const requiredHtml=await (await fetch(origin+'/feedback/'+id+'?page='+encodeURIComponent(submission.page))).text();
  assert.match(requiredHtml,/<input[^>]*type="email"[^>]*\brequired\b/);
  assert.doesNotMatch(requiredHtml,/follow up/);
  assert.equal((await post('visitor-feedback/'+id,{...submission,email:undefined})).status,400);
  assert.equal((await post('visitor-feedback/'+id,{...submission,email:'   '})).status,400);
  assert.equal((await post(issuePath(report._id,true),{body:'No email while required',email:''})).status,400);
  assert.equal((await post(issuePath(report._id,true),{body:'With email while required',email:'alex@example.test'})).status,201);
  assert.equal((await post('visitor-feedback/'+id,submission)).status,201);
  assert.equal((await post('projects/'+id,{requireVisitorEmail:false},cookie,'PATCH')).status,200);
  assert.equal((await post('visitor-feedback/'+id,{...submission,title:'Optional again',email:''})).status,201);
  // Standalone screenshot (visible or full-page) without a pin is saved with viewport dimensions.
  const fullViewport={width:1280,height:4200,scrollX:0,scrollY:0};
  assert.equal((await post('visitor-feedback/'+id,{title:'Standalone full screenshot',page:otherPage,email:'',screenshot,viewport:fullViewport})).status,201);
  const fullShotReport=await store.db.collection('reports').findOne({title:'Standalone full screenshot'});
  assert.ok(fullShotReport);
  assert.equal(fullShotReport.hasScreenshot,true);
  assert.equal(fullShotReport.pin,null);
  assert.equal(fullShotReport.screenshotPin,undefined);
  assert.deepEqual(fullShotReport.viewport,fullViewport);
  const fullShotRes=await fetch(origin+'/api/reports/'+fullShotReport._id+'/screenshot',{headers:cookie});
  assert.equal(fullShotRes.status,200);
  assert.deepEqual(Buffer.from(await fullShotRes.arrayBuffer()),Buffer.from(screenshot.split(',')[1],'base64'));
  assert.equal((await post('projects/'+id,{visitorFeedback:false},cookie,'PATCH')).status,200);
  const disabledProofHtml=await (await fetch(origin+'/proofs/'+proof._id,{headers:cookie})).text();
  assert.ok(!disabledProofHtml.includes('#fieldnotes-email='));
  assert.equal((await post('visitor-feedback/'+id,submission)).status,404);
  assert.equal((await fetch(origin+'/api/'+issuePath(report._id))).status,404);
  assert.equal((await post(issuePath(report._id,true),{body:'Disabled project'})).status,404);
  assert.equal((await fetch(origin+'/widget/'+id)).status,404);
  assert.equal((await fetch(widget)).status,404);

  await store.db.collection('rates').deleteMany({});
  const shared=String(other._id);
  await store.updateProject(admin.user,shared,{visitorFeedback:true,shareWebsiteIssues:true});
  const base={...store.scope,projectId:shared,status:'open',page:submission.page,environment:'production',widgetPublic:true,createdAt:new Date()};
  const hidden=await store.db.collection('reports').insertMany([
   {apiSubmitted:true},{environment:'api'},{proofId:String(proof._id)},{page:site+'.other.test/staging'},
   {page:origin+'/issues/'+report._id},{page:origin+'/inbox/'+report._id},{page:origin+'/files/'+report._id}
  ].map(fields=>({...base,...fields,title:'Hidden private report'})));
  for(const parent of [site,origin]){
   const groups=await (await fetch(origin+'/feedback/'+shared+'?embed=1&page='+encodeURIComponent(parent+'/'))).text();
   assert.doesNotMatch(groups,/Hidden private report/);
   for(const reportId of Object.values(hidden.insertedIds)){
    const path='visitor-feedback/'+shared+'/issues/'+reportId;
    const query='?origin='+encodeURIComponent(parent);
    assert.equal((await fetch(origin+'/api/'+path+query)).status,404);
    assert.equal((await post(path+'/comments'+query,{body:'Private'})).status,404);
   }
  }
  await store.db.collection('reports').insertMany(Array.from({length:201},(_,i)=>({...base,title:'Visible '+i})));
  assert.equal((await store.widgetIssues(shared,submission.page))[0].issues.length,200);
}));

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
  const renamedLegacy=await store.updateGuestName({ _id:adminId, email:'admin@example.test', role:'admin' }, String(duplicateId), { name:'Alex Rivera' });
  assert.ok(renamedLegacy._id.equals(guestId));
  assert.equal(renamedLegacy.name,'Alex Rivera');
  assert.equal(renamedLegacy.email,undefined);
  assert.equal(renamedLegacy.contactEmail,'alex@example.test');
  const contacts=store.db.collection('contacts');
  const anonymous=await contacts.insertMany(Array.from({length:501},(_,i)=>({
   ...store.scope,guest:true,name:'Guest',email:i+'@guest.invalid'
  })));
  const named=await contacts.insertOne({...store.scope,guest:true,name:'Zoe',email:'zoe@example.test'});
  const directory=await store.users();
  assert.ok(directory.some(person=>person._id.equals(named.insertedId)));
  const anonymousId=anonymous.insertedIds[0];
  assert.ok(!directory.some(person=>person._id.equals(anonymousId)));
  assert.ok((await store.users([anonymousId]))[0]._id.equals(anonymousId));
 }finally{await client.close();await mongo.stop();}
});

test('admins can name guests and the name persists across feedback and pages',()=>withVisitorApp('guest_naming',5179,async({store,admin})=>{
 await addTeammate(store,'member@example.test');
 const member=(await store.consumeLogin(await store.issueLogin('member@example.test'),'member@example.test'))!;
 const project=await store.createProject(admin.user,{name:'Client Portal'});
 const projectId=String(project._id);
 await store.updateProject(admin.user,projectId,{visitorFeedback:true});
 return {member,projectId};
},async({origin,store,admin,post,state:{member,projectId}})=>{
 const adminCookie={Cookie:'feedback_session='+admin.token};
 const memberCookie={Cookie:'feedback_session='+member.token};

  // Visitor submits issues without a name -> defaults to Guest.
  assert.equal((await post('visitor-feedback/'+projectId,{
   title:'Logo looks blurry',description:'On retina screens.',page:'https://client.test/home',email:'client@external.test',name:''
  })).status,201);
  const report=await store.db.collection('reports').findOne({title:'Logo looks blurry'});
  assert.ok(report);
  const guestId=report.reporterId as string;
  assert.equal((await store.userProfile(guestId)).person.name,'Guest');

  const summary=(id:string,headers:Record<string,string>)=>fetch(origin+'/api/users/'+id+'?summary=1',{headers});
  assert.deepEqual(await (await summary(guestId,adminCookie)).json(),{
   person:{_id:guestId,guest:true,contactEmail:'client@external.test'}
  });
  assert.equal((await summary(guestId,memberCookie)).status,403);
  const device=await issueDevice(store,admin.user,store.organizationId);
  const deviceHeaders={Origin:testExtensionOrigin,Authorization:'Bearer '+device.token};
  assert.equal((await fetch(origin+'/api/reports/'+report._id,{headers:deviceHeaders})).status,200);
  assert.equal((await summary(guestId,deviceHeaders)).status,403);
  assert.equal((await post('users/'+guestId,{name:'Device rename'},deviceHeaders,'PATCH')).status,403);

  // Foreign organization guest cannot be renamed.
  const foreignGuest=await store.db.collection('contacts').insertOne({
   organizationId:String(new ObjectId()),email:'foreign@external.test',contactEmail:'foreign@external.test',role:'member',guest:true,name:'Guest'
  });
  assert.equal((await summary(String(foreignGuest.insertedId),adminCookie)).status,404);
  assert.equal((await post('users/'+foreignGuest.insertedId,{name:'Nope'},adminCookie,'PATCH')).status,404);

  // Non-admin member cannot rename a guest.
  assert.equal((await post('users/'+guestId,{name:'Jane Doe'},memberCookie,'PATCH')).status,403);

  // Admin cannot rename a verified member account.
  assert.equal((await post('users/'+member.user._id,{name:'Renamed Member'},adminCookie,'PATCH')).status,400);

  // Invalid names are rejected.
  assert.equal((await post('users/'+guestId,{name:'   '},adminCookie,'PATCH')).status,400);
  assert.equal((await post('users/'+guestId,{name:'x'.repeat(81)},adminCookie,'PATCH')).status,400);

  // Before renaming, admin sees "Set name" button while member does not.
  const adminProfileBefore=await (await fetch(origin+'/users/'+guestId,{headers:adminCookie})).text();
  assert.match(adminProfileBefore,/Set name/);
  const memberProfileBefore=await (await fetch(origin+'/users/'+guestId,{headers:memberCookie})).text();
  assert.doesNotMatch(memberProfileBefore,/Set name|Edit name/);

  // Admin names the guest.
  const renamedRes=await post('users/'+guestId,{name:'  Jane Doe  '},adminCookie,'PATCH');
  assert.equal(renamedRes.status,200);
  const renamedBody=await renamedRes.json();
  assert.equal(renamedBody.person.name,'Jane Doe');
  assert.equal(renamedBody.person.email,undefined);
  assert.equal(renamedBody.person.contactEmail,'client@external.test');
  assert.equal(renamedBody.person.guest,true);

  // Follow-up feedback from the same email keeps the admin-assigned name.
  assert.equal((await post('visitor-feedback/'+projectId,{
   title:'Footer typo',description:'Extra comma.',page:'https://client.test/about',email:'CLIENT@external.test',name:''
  })).status,201);
  assert.equal((await store.userProfile(guestId)).person.name,'Jane Doe');

  // Updated name renders on feedback detail and profile pages, and admin sees "Edit name".
  const detailHtml=await (await fetch(origin+'/issues/'+report._id,{headers:adminCookie})).text();
  assert.match(detailHtml,/Jane Doe · Visitor/);
  assert.match(detailHtml,/Edit name/);
  const memberDetailHtml=await (await fetch(origin+'/issues/'+report._id,{headers:memberCookie})).text();
  assert.match(memberDetailHtml,/Jane Doe · Visitor/);
  assert.doesNotMatch(memberDetailHtml,/Set name|Edit name/);
  const profileHtml=await (await fetch(origin+'/users/'+guestId,{headers:adminCookie})).text();
  assert.match(profileHtml,/Jane Doe/);
  assert.match(profileHtml,/Edit name/);
},{PRIVATE_DEV_SETUP:'true',CHROME_EXTENSION_IDS:testExtensionId}));
