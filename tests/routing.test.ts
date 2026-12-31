import {addTeammate} from './team-fixture.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {spawn} from 'node:child_process';
import {Store} from '../src/lib/server/store.js';
import {billingDestination,loginDestination} from '../src/lib/app/api.js';
import {load as redirectInbox} from '../src/routes/inbox/[[id]]/+page.server.js';

const siteOrigin='https://site.example.test';

test('legacy inbox redirects keep encoded dot segments under /issues',()=>{
 // URL and fetch normalize dot segments before routing. Exercise the decoded route params directly.
 for(const segment of ['%2e','%2e%2e']){
  const url=new URL('/inbox/'+segment+'?status=open',siteOrigin);
  const event={params:{id:decodeURIComponent(segment)},url} as Parameters<typeof redirectInbox>[0];
  assert.throws(()=>redirectInbox(event),{status:308,location:'/issues?status=open'});
 }
});

test('billing returns to the requested workspace page without looping through onboarding',()=>{
 const path='/issues?project=test&page=2';
 assert.equal(billingDestination(path),path);
 for(const raw of [null,'/billing','/billing?refresh','/organizations?next=/billing','https://outside.test/issues']){
  assert.equal(billingDestination(raw),'/issues');
 }
});

function assertPageHeaders(response:Response){
 assert.equal(response.headers.get('x-content-type-options'),'nosniff',response.url);
 assert.equal(response.headers.get('content-security-policy'),"frame-ancestors 'none'",response.url);
 assert.equal(response.headers.get('x-frame-options'),'DENY',response.url);
}

function assertFooter(html:string,embedded=false,changelogHref='/changelog?ref=app'){
 const footers=html.match(/<footer\b[\s\S]*?<\/footer>/g)??[];
 assert.equal(footers.length,1);
 if(embedded){
  assert.doesNotMatch(html,/Created by|zachpatrick\.com|Zach Patrick/);
  assert.doesNotMatch(footers[0],/href="\/changelog/);
 }else{
  assert.match(footers[0],/Created by\s*<a[^>]*href="https:\/\/zachpatrick\.com\/"[^>]*>Zach Patrick<\/a>/);
  const escapedChangelog=changelogHref.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  assert.match(footers[0],new RegExp(`<a[^>]*href="${escapedChangelog}"[^>]*>Changelog<\\/a>`));
 }
 for(const [path,label] of [['/privacy','Privacy Policy'],['/terms','Terms and Conditions']]){
  const match=footers[0].match(new RegExp(`<a[^>]*href="${siteOrigin.replace(/\./g,'\\.')}${path}"[^>]*>${label}<\\/a>`));
  assert.ok(match,`${label} link missing from footer`);
  if(embedded)assert.match(match[0],/target="_blank"/);
  else assert.doesNotMatch(match[0],/target=/);
 }
 return footers[0];
}

test('dashboard routes render directly, preserve login destinations, and leave public feedback routes available',async()=>{
 const origin='http://localhost:5182',pepper='synthetic-routing-test-secret-32-bytes';
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect(),store=new Store(client.db('routing'));await store.init();
 process.env.AUTH_CODE_SECRET=pepper;
 const auth=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!;
 await addTeammate(store,'member@example.test');
 const memberAuth=(await store.consumeLogin(await store.issueLogin('member@example.test'),'admin@example.test'))!;
 const member=await store.updateProfile(memberAuth.user,{firstName:'Sam',lastName:'Lee',username:'sam_lee'});
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
 const userWithAvatar=await store.setUserAvatar(auth.user,png);
 const project=await store.createProject(auth.user,{name:'Routing website'});
 await store.setVisitorFeedback(auth.user,String(project._id),true);
 const report=await store.createReport(auth.user,{projectId:String(project._id),title:'A linked observation',dueDate:'2028-02-29',description:'Reproduce on mobile',screenshot:'data:image/png;base64,'+png.toString('base64'),page:'https://website.test/home',environment:'production'});
 await store.updateReport(auth.user,String(report._id),{assigneeIds:[String(auth.user._id),String(member._id)]});
 const resolvedReport=await store.createReport(auth.user,{projectId:String(project._id),title:'A resolved observation',page:'https://website.test/done',environment:'production'});
 await store.updateReport(auth.user,String(resolvedReport._id),{status:'resolved'});
 const proof=await store.createProof(auth.user,{projectId:String(project._id),title:'Home page review',pages:['https://website.test/home']});
 const proofDetail='/proofs/'+proof._id;
 const app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5182','--strictPort'],{env:{...process.env,APP_ENV:'development',NODE_ENV:'development',AUTH_CODE_SECRET:pepper,APP_ORIGIN:origin,SITE_ORIGIN:siteOrigin,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'routing',ALLOWED_EMAIL_DOMAINS:'example.test'},stdio:'ignore'});
 const headers={Cookie:'feedback_session='+auth.token};
 const memberHeaders={Cookie:'feedback_session='+memberAuth.token};
 const headerTotal=(html:string)=>html.match(/Issues<\/span>\s*<b[^>]*\bnav-count\b[^>]*>(\d+)<\/b>/)?.[1];
 try{
  let ready=false;for(let i=0;i<150;i++){try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}if(ready)break;await new Promise(resolve=>setTimeout(resolve,100));}assert.ok(ready);
  let response=await fetch(origin+'/',{redirect:'manual'});
  assert.equal(response.status,303);
  assert.equal(response.headers.get('location'),'/login');
  response=await fetch(origin+'/',{headers,redirect:'manual'});
  assert.equal(response.status,303);
  assert.equal(response.headers.get('location'),'/issues');
  response=await fetch(origin+'/request-access',{redirect:'manual'});
  assert.equal(response.status,200);
  const accessHtml=await response.text();
  assertFooter(accessHtml);
  assert.match(accessHtml,/Request access/);
  response=await fetch(origin+'/changelog',{redirect:'manual'});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const publicChangelog=await response.text();
  assertFooter(publicChangelog,false,'/changelog');
  assert.match(publicChangelog,/<h1[^>]*>[\s\S]*Changelog[\s\S]*<\/h1>/);
  assert.match(publicChangelog,/href="\/login"[^>]*>[\s\S]*Sign in[\s\S]*<\/a>/);
  assert.match(publicChangelog,/Local files, PDF review, and file revisions/);
  response=await fetch(origin+'/changelog',{headers,redirect:'manual'});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const authedChangelog=await response.text();
  assertFooter(authedChangelog,false,'/changelog');
  assert.match(authedChangelog,/href="\/issues"[^>]*>[\s\S]*Back to workspace[\s\S]*<\/a>/);
  response=await fetch(origin+'/changelog?ref=marketing',{redirect:'manual'});
  assert.equal(response.status,200);
  const marketingChangelog=await response.text();
  assertFooter(marketingChangelog,false,'/changelog?ref=marketing');
  assert.match(marketingChangelog,new RegExp(`href="${siteOrigin.replace(/\./g,'\\.')}"[^>]*>[\\s\\S]*Back to site[\\s\\S]*<\\/a>`));
  response=await fetch(origin+'/changelog?ref=marketing',{headers,redirect:'manual'});
  assert.equal(response.status,200);
  const authedMarketingChangelog=await response.text();
  assertFooter(authedMarketingChangelog,false,'/changelog?ref=marketing');
  assert.match(authedMarketingChangelog,new RegExp(`href="${siteOrigin.replace(/\./g,'\\.')}"[^>]*>[\\s\\S]*Back to site[\\s\\S]*<\\/a>`));
  response=await fetch(origin+'/changelog?ref=app',{redirect:'manual'});
  assert.equal(response.status,200);
  const publicAppChangelog=await response.text();
  assertFooter(publicAppChangelog,false,'/changelog?ref=app');
  assert.match(publicAppChangelog,/href="\/login"[^>]*>[\s\S]*Back to sign in[\s\S]*<\/a>/);
  response=await fetch(origin+'/changelog?ref=app',{headers,redirect:'manual'});
  assert.equal(response.status,200);
  const authedAppChangelog=await response.text();
  assertFooter(authedAppChangelog,false,'/changelog?ref=app');
  assert.match(authedAppChangelog,/href="\/issues"[^>]*>[\s\S]*Back to workspace[\s\S]*<\/a>/);
  response=await fetch(origin+'/changelog?ref=https://evil.example',{redirect:'manual'});
  assert.equal(response.status,200);
  const invalidRefChangelog=await response.text();
  assertFooter(invalidRefChangelog,false,'/changelog');
  assert.doesNotMatch(invalidRefChangelog,/evil\.example/);
  assert.match(invalidRefChangelog,/href="\/login"[^>]*>[\s\S]*Sign in[\s\S]*<\/a>/);
  response=await fetch(origin+'/signup',{redirect:'manual'});
  assert.equal(response.status,303);
  assert.equal(response.headers.get('location'),'/request-access');
  for(const path of ['/privacy','/chrome-extension-privacy','/terms','/style-guide','/field-notes-extension.zip','/pindrop-extension.zip','/devices','/settings/devices','/settings/invitations']){
   assert.equal((await fetch(origin+path,{headers,redirect:'manual'})).status,404,path);
  }
  response=await fetch(origin+'/?login=inert',{redirect:'manual'});assert.equal(response.headers.get('location'),'/login?login=inert');
  const detail='/issues/'+report._id+'?projectId='+project._id+'&status=open';
  const reportId=String(report._id);
  const root=await store.addComment(member,reportId,'Thread starter');
  const rootId=String(root._id);
  const next=await store.addComment(member,reportId,'Separate discussion');
  const postReply=async(body:string,replyToId:string)=>{
   const result=await fetch(origin+'/api/reports/'+reportId+'/comments',{
    method:'POST',headers:{...headers,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({body,replyToId})
   });
   assert.equal(result.status,201);
   return result.json();
  };
  const child=await postReply('**First response**',rootId);
  const sibling=await postReply('Following up',child._id);
  assert.equal(child.parentId,rootId);
  assert.equal(sibling.parentId,rootId);
  assert.equal(sibling.replyToId,child._id);
  await assert.rejects(store.addComment(member,String(resolvedReport._id),'Wrong issue',{replyToId:rootId}),/Comment not found/);
  await assert.rejects(store.addComment(member,reportId,'Invalid target',{replyToId:'bad'}),/Invalid ID/);
  const newest=await store.reportActivity(reportId,0,1);
  assert.deepEqual(newest.activity.map(c=>c.body),[next.body]);
  assert.equal(newest.hasOlderActivity,true);
  const previous=await store.reportActivity(reportId,1,1);
  assert.deepEqual(previous.activity.map(c=>c.body),[root.body,child.body,sibling.body]);
  assert.equal(previous.hasOlderActivity,true);
  const earliest=await store.reportActivity(reportId,2,1);
  assert.equal(earliest.activity[0].kind,'assignment');
  assert.equal(earliest.hasOlderActivity,false);
  await store.updateReport(auth.user,reportId,{status:'in_progress'});
  assert.deepEqual((await store.reportComments(reportId,0,1)).comments.map(c=>c.body),[sibling.body]);
  for (const [path,expected] of [['/login','/issues'],['/login?next='+encodeURIComponent(detail),detail],['/login?next=//example.test','/issues']]) {
   response=await fetch(origin+path,{headers,redirect:'manual'});
   assert.equal(response.status,303);
   assert.equal(response.headers.get('location'),expected);
  }
  for (const [path,cookie] of [['/login','feedback_session=expired'],['/login?login=inert',headers.Cookie]]) {
   response=await fetch(origin+path,{headers:{Cookie:cookie},redirect:'manual'});
   assert.equal(response.status,200);
   assertPageHeaders(response);
   const login=await response.text();assert.match(login,/Send sign-in code/);assertFooter(login);
  }
  response=await fetch(origin+'/organizations',{headers,redirect:'manual'});
  assert.equal(response.headers.get('location'),'/settings/organization');
  const consent='/oauth/authorize?client_id=abc&state=123';
  response=await fetch(origin+'/organizations?next='+encodeURIComponent(consent),{headers,redirect:'manual'});
  assert.equal(response.headers.get('location'),consent);
  for(const target of ['/issues?status=resolved',detail]){
   const legacy=await fetch(origin+target.replace('/issues','/inbox'),{headers,redirect:'manual'});
   assert.equal(legacy.status,308);
   assert.equal(legacy.headers.get('location'),target);
  }
  for(const path of ['/users/'+member._id,'/issues']){
   response=await fetch(origin+path+'?q=none&page=99',{headers,redirect:'manual'});
   assert.equal(response.headers.get('location'),path+'?q=none');
  }
  response=await fetch(origin+'/users/'+member._id+'?page=abc',{headers});
  assert.equal(response.status,200);
  const directory=await (await fetch(origin+'/settings/organization',{headers})).text();
  assert.match(directory,/Organization settings/);
  assert.match(directory,/href="\/settings\/organization\/members"/);
  assert.doesNotMatch(directory,/Original workspace|Switch or manage organizations|href="\/organizations"/);
  for(const path of [detail,'/proofs',proofDetail]){
   response=await fetch(origin+path,{redirect:'manual'});assert.equal(response.status,303);
   assert.equal(new URL(response.headers.get('location')!,origin).searchParams.get('next'),path);
   assert.equal(loginDestination(path),path);
  }
  for(const path of ['/proofs',proofDetail]){
   response=await fetch(origin+path,{headers:memberHeaders});
   assert.equal(response.status,200,path);
   assert.equal(response.headers.get('cache-control'),'no-store');
   assert.ok((await response.text()).includes(proof.title),path);
  }
  for(const [path,title] of [['/projects','Routing website'],['/notifications','No notifications yet'],['/settings/profile','Update your profile info'],['/settings/email-notifications','Save email preferences'],['/settings/appearance','Choose light, dark, or follow your system'],['/settings/white-labeling','White-labeling'],['/settings/api-access','Quick start and API reference'],['/settings/mcp-access','Connect a chat app'],['/settings/reviews','Review guides'],['/users/'+auth.user._id,'Reported, assigned, commented on, or tagged in.'],['/issues','A linked observation'],[detail,'A linked observation']]){
   response=await fetch(origin+path,{headers});assert.equal(response.status,200,path);assert.equal(response.headers.get('cache-control'),'no-store');
   assertPageHeaders(response);
   const html=await response.text();
   assert.ok(html.includes(title),path);
   assert.doesNotMatch(assertFooter(html),/href="\/login"/);
   assert.equal(headerTotal(html),path===detail?'0':'1',path+(path===detail?' respects URL filters on issue detail':' counts only open issues'));
   assert.ok(html.includes('href="/settings/profile"'),path);
   assert.ok(html.includes('href="/settings/organization"'),path);
   assert.ok(html.includes('href="/settings/api-access"'),path);
   assert.match(html,/<a[^>]*href="\/changelog\?ref=app"[^>]*role="menuitem"/,path);
   if(path.startsWith('/settings/')) assert.ok(html.includes('href="/settings/mcp-access"'),path);
   if(path.startsWith('/settings/')) assert.ok(html.includes('href="/settings/white-labeling"'),path);
   assert.doesNotMatch(html,/Browser devices|extension setup|Chrome extension|settings\/(devices|invitations)|Extension &amp; devices/i,path);
   assert.ok(html.includes('Log out'),path);
   if(path==='/issues'||path==='/projects'){
    assert.match(html,/<main[^>]*class="[^"]*\blist-content\b/,path+' uses the shared list width');
   }
   if(path==='/issues'||path.startsWith('/users/')){
    assert.doesNotMatch(html,/<small class="report-meta[^>]* title=/);
    assert.ok(html.includes('aria-describedby="url-'+reportId+'"'));
    assert.match(html,/<span [^>]*role="tooltip"[^>]*>https:\/\/website\.test\/home<\/span>/);
    assert.doesNotMatch(html,/<th[^>]*>Environment<\/th>/);
    assert.doesNotMatch(html,/report-environment-cell/);
    assert.ok(html.includes('datetime="2028-02-29"'));
   }
   if(path===detail){
    assert.match(html,/<span [^>]*class="badge environment[^"]*">production<\/span>/,path+' shows the environment pill');
   }
   if(path.startsWith('/users/')){
    const table=html.match(/<table class="feedback-table[^>]*>[\s\S]*?<\/table>/)?.[0]??'';
    assert.match(table,/Reported by[\s\S]*Assignees/);
    assert.ok(table.includes('href="/issues/'+report._id+'"'));
    assert.match(table,/A linked observation[\s\S]*Reported/);
    assert.doesNotMatch(table,/Invalid Date/);
   }
   if(path==='/projects'){
    assert.match(html,/<header[^>]*class="[^"]*app-topbar[^>]*>[\s\S]*?>New project<\/button>/);
    const table=html.match(/<table\b[\s\S]*?<\/table>/)?.[0]??'';
    assert.match(table,/<a [^>]*>View issues<\/a>/);
    assert.match(table,/<button [^>]*>Manage members<\/button>/);
    assert.match(table,/<button [^>]*>Request review<\/button>/);
    assert.doesNotMatch(table,/role="menuitem"|popovertarget="actions-/);
    assert.doesNotMatch(html,/Marketing website/,'creation form starts closed');
   }
   if(path==='/issues'){
    assert.match(html,/<header[^>]*class="[^"]*\bpage-header\b[\s\S]*?<h1>Issues<\/h1>[\s\S]*?<form[^>]*class="[^"]*\bfilters\b[\s\S]*?<table[^>]*class="[^"]*\bfeedback-table\b/,'page title precedes filters which precede the feedback table');
    assert.match(html,/<th[^>]*>Title<\/th>[\s\S]*?<th[^>]*>Date<\/th>[\s\S]*?<th[^>]*>Project<\/th>[\s\S]*?<th[^>]*>Status<\/th>[\s\S]*?<th[^>]*>Reported by<\/th>[\s\S]*?<th[^>]*>Assignees<\/th>/,'feedback table has expected columns in order');
    assert.doesNotMatch(html,/aria-label="Environment filter"/,'inbox omits the environment filter');
    assert.ok(userWithAvatar.avatarUrl,'avatarUrl created');
    const escapedAvatar=userWithAvatar.avatarUrl.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const expectedName=(auth.user.name||auth.user.username||auth.user.email).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    assert.match(html,new RegExp(`<td[^>]*class="[^"]*\\breport-reporter-cell\\b[^>]*>[\\s\\S]*?title="${expectedName}"[\\s\\S]*?<img[^>]*src="${escapedAvatar}"`),'reported by column renders profile picture with name tooltip');
    assert.match(html,new RegExp(`<td[^>]*class="[^"]*\\breport-assignee-cell\\b[^>]*>[\\s\\S]*?title="${expectedName}"[\\s\\S]*?<img[^>]*src="${escapedAvatar}"[\\s\\S]*?title="Sam Lee"`),'assignees column renders multiple assignees with profile pictures and tooltips');
    assert.ok(!html.includes('report-person-name'),'reported by column shows avatar only without inline name text');
    assert.ok(!html.includes('A resolved observation'),'default inbox hides resolved feedback');
    assert.match(html,/<option[^>]*value=""[^>]*>Unresolved<\/option>/,'status filter defaults to Unresolved');
    assert.match(html,/<button[^>]*type="submit"[^>]*>Save filter<\/button>/,'inbox renders Save filter button');
    assert.match(html,/<button[^>]*type="button"[^>]*>Reset<\/button>/,'inbox renders Reset button');
   }
   if(path===detail){
    assert.match(html,/id="feedback-detail"[\s\S]*?<h1[^>]*>A linked observation<\/h1>/,'detail route renders feedback in its own page heading');
    assert.ok(!/<table[^>]*class="[^"]*\bfeedback-table\b/.test(html),'detail route does not render the full feedback table');
    assert.ok(!/<form[^>]*class="[^"]*\bfilters\b/.test(html),'detail route does not render the feedback list filters');
    assert.ok(!/<h1[^>]*>Issues<\/h1>/.test(html),'detail route does not render the Issues page header');
    assert.ok(!html.includes('Back to issues'));
    assert.match(html,/<h1[^>]*>A linked observation<\/h1>[\s\S]*?Reproduce on mobile[\s\S]*?class="location-block[\s\S]*?alt="Captured viewport"[\s\S]*?Reported by/);
    assert.match(html,/type="date"[^>]*min="0001-01-01"[^>]*max="9999-12-31"[^>]*value="2028-02-29"/);
    const conversation=html.split('id="conversation"')[1].split('</section>')[0];
    assert.match(conversation.replace(/<[^>]*>/g,''),/Assigned to[\s\S]*Sam Lee[\s\S]*Thread starter[\s\S]*Changed status from Open to In progress/);
    assert.ok(conversation.includes('<strong>First response</strong>'));
    assert.ok(conversation.includes('>Preview</button>'));
    assert.equal(conversation.match(/title="Reply"/g)?.length,4);
    assert.equal(conversation.match(/title="Edit comment"/g)?.length,2);
    assert.equal(conversation.match(/title="Delete comment"/g)?.length,2);
    assert.match(conversation,/Thread starter[\s\S]*class="replies[^"]*"[\s\S]*First response[\s\S]*Following up[\s\S]*Separate discussion/);
    assert.equal(conversation.match(/class="replies\b/g)?.length,1);
    assert.ok(conversation.includes('href="#comment-'+child._id+'"'));
    assert.ok(html.includes('Assignees')&&html.includes('Sam Lee'),'detail route renders multiple assigned members');
   }
  }
  // Saving a feedback view to profile remembers it on /issues and resets cleanly.
  let viewRes=await fetch(origin+'/api/me/feedback-view',{
   method:'PATCH',
   headers:{...headers,Origin:origin,'Content-Type':'application/json'},
   body:JSON.stringify({status:'resolved'})
  });
  assert.equal(viewRes.status,200);
  assert.deepEqual((await viewRes.json()).feedbackView,{projectId:'',status:'resolved',assigneeId:'',q:''});
  const meAfterSave=await (await fetch(origin+'/api/me',{headers})).json();
  assert.deepEqual(meAfterSave.user.feedbackView,{projectId:'',status:'resolved',assigneeId:'',q:''});
  const rememberedInbox=await (await fetch(origin+'/issues',{headers})).text();
  assert.ok(rememberedInbox.includes('A resolved observation'),'/issues applies saved feedback view from profile');
  assert.ok(!rememberedInbox.includes('A linked observation'),'/issues excludes unresolved items when saved view is resolved');
  assert.equal(headerTotal(rememberedInbox),'0','saved resolved view shows 0 open issues in nav badge');
  const explicitOverride=await (await fetch(origin+'/issues?status=in_progress',{headers})).text();
  assert.ok(explicitOverride.includes('A linked observation'),'explicit URL filter overrides saved view without mutating it');
  assert.equal(headerTotal(explicitOverride),'1','explicit URL filter overrides saved view in nav badge');
  const emptyProject=await store.createProject(auth.user,{name:'Empty project'});
  viewRes=await fetch(origin+'/api/me/feedback-view',{
   method:'PATCH',
   headers:{...memberHeaders,Origin:origin,'Content-Type':'application/json'},
   body:JSON.stringify({projectId:String(emptyProject._id)})
  });
  assert.equal(viewRes.status,200);
  const projectsWithSavedView=await (await fetch(origin+'/projects',{headers:memberHeaders})).text();
  assert.equal(headerTotal(projectsWithSavedView),'0','non-issues routes reflect saved feedback view in nav badge');
  const proofsWithOtherProjectFilter=await (await fetch(origin+'/proofs?projectId='+project._id+'&status=in_progress',{headers:memberHeaders})).text();
  assert.equal(headerTotal(proofsWithOtherProjectFilter),'0','proofs URL filters do not override Issues nav badge');
  viewRes=await fetch(origin+'/api/me/feedback-view',{
   method:'DELETE',
   headers:{...memberHeaders,Origin:origin,'Content-Type':'application/json'},
   body:'{}'
  });
  assert.equal(viewRes.status,200);
  viewRes=await fetch(origin+'/api/me/feedback-view',{
   method:'DELETE',
   headers:{...headers,Origin:origin,'Content-Type':'application/json'},
   body:'{}'
  });
  assert.equal(viewRes.status,200);
  assert.equal((await viewRes.json()).feedbackView,null);
  const resetInbox=await (await fetch(origin+'/issues',{headers})).text();
  assert.ok(resetInbox.includes('A linked observation'),'/issues returns to default unresolved view after reset');
  assert.ok(!resetInbox.includes('A resolved observation'));
  assert.equal(headerTotal(resetInbox),'1','resetting filters restores open issue count in nav badge');
  const changeComment=(method:string,id:string,body='',token=auth.token,issueId=reportId)=>
   fetch(origin+'/api/reports/'+issueId+'/comments/'+id,{
    method,headers:{Cookie:'feedback_session='+token,Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({body,authorId:String(member._id)})
   });
  for(const method of ['PATCH','DELETE']){
   assert.equal((await changeComment(method,rootId,'Not mine')).status,404,'admin cannot change a member’s comment');
   assert.equal((await changeComment(method,child._id,'Wrong issue',auth.token,String(resolvedReport._id))).status,404);
  }
  assert.equal((await changeComment('PATCH',child._id,'   ')).status,400);
  const edited=await changeComment('PATCH',child._id,'Revised @sam_lee');
  assert.equal(edited.status,200);
  const revision=await edited.json();
  assert.equal(revision.parentId,rootId);
  assert.equal(revision.authorId,String(auth.user._id));
  assert.equal(revision.createdAt,child.createdAt);
  assert.ok(revision.editedAt);
  const mentions=()=>store.db.collection('notifications').find({commentId:child._id}).toArray();
  assert.equal((await mentions()).length,1);
  const preview=(commentId:string,issueId=reportId,token=auth.token)=>fetch(origin+'/api/reports/'+issueId+'/mentions',{
   method:'POST',headers:{Cookie:'feedback_session='+token,Origin:origin,'Content-Type':'application/json'},
   body:JSON.stringify({preview:'Updated @sam_lee',commentId})
  });
  assert.equal((await preview(rootId)).status,404);
  assert.equal((await preview(child._id,String(resolvedReport._id))).status,404);
  assert.equal((await preview('bad')).status,400);
  assert.deepEqual(await (await preview(child._id)).json(),revision.mentions);
  assert.equal((await changeComment('PATCH',child._id,'Updated @sam_lee')).status,200);
  assert.deepEqual((await mentions()).map(item=>item.commentBody),['Updated @sam_lee']);
  assert.equal((await changeComment('DELETE',rootId,'',memberAuth.token)).status,200);
  assert.equal((await preview(rootId,reportId,memberAuth.token)).status,404);
  const afterDeletion=await (await fetch(origin+detail,{headers})).text();
  assert.match(afterDeletion,/Comment deleted[\s\S]*Updated[\s\S]*Following up/);
  assert.ok(!afterDeletion.includes('Thread starter'));
  assert.equal((await changeComment('PATCH',rootId,'Restore',memberAuth.token)).status,404);
  await assert.rejects(store.addComment(member,reportId,'Deleted target',{replyToId:rootId}),/Comment not found/);
  assert.equal((await changeComment('DELETE',child._id)).status,200);
  assert.equal((await mentions()).length,0);
  assert.deepEqual((await store.reportComments(reportId)).comments.map(c=>c.body),[next.body,sibling.body]);
  assert.equal((await changeComment('DELETE',sibling._id)).status,200);
  assert.ok(!(await store.reportActivity(reportId)).activity.some(item=>item.deletedAt));
  response=await fetch(origin+'/issues?status=resolved',{headers});assert.equal(response.status,200);
  {const html=await response.text();assert.ok(html.includes('A resolved observation'),'status=resolved shows resolved feedback');assert.ok(!html.includes('A linked observation'),'status=resolved hides open feedback');assert.equal(headerTotal(html),'0','status=resolved badge counts 0 open issues');}
  response=await fetch(origin+'/issues?status=all',{headers});assert.equal(response.status,200);
  {const html=await response.text();assert.ok(html.includes('A resolved observation'),'status=all shows resolved feedback');assert.ok(html.includes('A linked observation'),'status=all shows open feedback');assert.equal(headerTotal(html),'1','status=all badge counts only open issues');}
  assert.equal((await fetch(origin+'/issues?status=invalid',{headers:memberHeaders})).status,400,'invalid status returns 400 without crashing layout');
  response=await fetch(origin+'/issues/'+resolvedReport._id,{headers});assert.equal(response.status,200);
  assert.ok((await response.text()).includes('A resolved observation'),'resolved feedback detail still renders directly');
  const batch=Array.from({length:51},(_,i)=>({
   ...store.scope,projectId:String(project._id),title:'Page fixture '+i,status:'open',environment:'staging',
   page:'https://website.test/fixture',createdAt:new Date(i),feedbackNumber:i+1,reporterId:String(auth.user._id)
  }));
  await store.db.collection('reports').insertMany(batch);
  const unfilteredAfterBatch=await (await fetch(origin+'/issues',{headers:memberHeaders})).text();
  assert.equal(headerTotal(unfilteredAfterBatch),'52','unfiltered badge counts all open issues excluding resolved');
  const assigneeFiltered=await (await fetch(origin+'/issues?assigneeId='+member._id,{headers:memberHeaders})).text();
  assert.equal(headerTotal(assigneeFiltered),'1','assignee filter narrows nav badge count');
  const projectFiltered=await (await fetch(origin+'/issues?projectId='+emptyProject._id,{headers:memberHeaders})).text();
  assert.equal(headerTotal(projectFiltered),'0','project filter narrows nav badge count');
  const firstPage=await (await fetch(origin+'/issues?q=fixture',{headers})).text();
  const rowCount=(html:string)=>(html.match(/<tr class="report-row/g)??[]).length;
  assert.equal(headerTotal(firstPage),'51','search filter narrows nav badge to matching open issues');
  assert.equal(rowCount(firstPage),20);
  assert.ok(firstPage.includes('Page fixture 50'));
  assert.ok(firstPage.includes('href="/issues?q=fixture&amp;page=2"'));
  const secondPage=await (await fetch(origin+'/issues?q=fixture&page=2',{headers})).text();
  assert.equal(headerTotal(secondPage),'51','pagination leaves the filtered open count unchanged');
  assert.equal(rowCount(secondPage),20);
  assert.ok(secondPage.includes('Page fixture 30'));
  assert.ok(!secondPage.includes('Page fixture 31'));
  assert.ok(secondPage.includes('href="/issues?q=fixture&amp;page=3"'));
  assert.ok(!secondPage.includes('Page fixture 50'));
  assert.ok(!secondPage.includes('A linked observation'));
  assert.ok(secondPage.includes('href="/issues?q=fixture"'));
  const thirdPage=await (await fetch(origin+'/issues?q=fixture&page=3',{headers})).text();
  assert.equal(rowCount(thirdPage),11);
  assert.ok(thirdPage.includes('Page fixture 0'));
  assert.ok(!thirdPage.includes('rel="next"'));
  response=await fetch(origin+'/settings',{headers,redirect:'manual'});assert.equal(response.status,303);assert.equal(response.headers.get('location'),'/settings/profile');
  response=await fetch(origin+'/settings/account',{headers,redirect:'manual'});assert.equal(response.status,303);assert.equal(response.headers.get('location'),'/settings/api-access');
  response=await fetch(origin+'/api-access',{headers,redirect:'manual'});assert.equal(response.status,303);assert.equal(response.headers.get('location'),'/settings/api-access');
  assert.equal((await fetch(origin+'/api/users/'+auth.user._id)).status,401);
  assert.equal((await fetch(origin+'/users/000000000000000000000000',{headers})).status,404);
  response=await fetch(origin+'/issues/000000000000000000000000',{headers});assert.equal(response.status,404);assert.match(await response.text(),/Issue not found/);
  for(const page of ['file:///Users/test/Local%20review.pdf',origin+'/files/'+'a'.repeat(24)]){
   const fileIssue=await store.createReport(auth.user,{projectId:String(project._id),page,title:'Review file',environment:'review'});
   const fileResponse=await fetch(origin+'/issues/'+fileIssue._id,{headers:memberHeaders});
   assert.equal(fileResponse.status,200,page);
   const html=await fileResponse.text();
   const article=html.split('id="feedback-detail"')[1].split('</article>')[0];
   const [heading,body]=article.split('</header>');
   assert.ok(!body.includes('Copy file URL')&&!body.includes(page));
   if(page.startsWith('file:')){
    assert.match(heading,/Copy file URL[\s\S]*Open file/);
    assert.ok(!heading.includes(page));
   }else{
    assert.match(heading,/Open in file viewer/);
    assert.ok(heading.includes(`href="/files/${'a'.repeat(24)}?pin=${fileIssue._id}"`));
   }
  }
  const feedbackUrl=origin+'/feedback/'+project._id+'?page='+encodeURIComponent('https://website.test/home');
  response=await fetch(feedbackUrl);assert.equal(response.status,200);
  const feedback=await response.text();
  assertFooter(feedback);
  assert.ok(!feedback.includes(proof.title));
  assert.ok(!feedback.includes(String(proof._id)));
  const review=await store.createReviewRequest(auth.user,{proofId:String(proof._id),recipients:['guest@outside.test']});
  const reviewForm=await fetch(feedbackUrl+'&review='+review.token);
  assertPageHeaders(reviewForm);
  assert.ok((await reviewForm.text()).includes(proof.title));
  const memberProofList=await (await fetch(origin+'/api/proofs',{headers:memberHeaders})).json();
  assert.ok(!JSON.stringify(memberProofList).includes('guest@outside.test'));
  const memberProofDetail=await (await fetch(origin+'/api/proofs/'+proof._id,{headers:memberHeaders})).json();
  assert.ok(!JSON.stringify(memberProofDetail).includes('guest@outside.test'));
  assert.equal(memberProofDetail.invitation?.recipientCount,1);
  const memberProofHtml=await (await fetch(origin+'/proofs/'+proof._id,{headers:memberHeaders})).text();
  assert.ok(!memberProofHtml.includes('guest@outside.test'));
  assert.ok(!memberProofHtml.includes('href="/settings/reviews"'));
  assert.match(memberProofHtml,/Review guide active/);
  const adminProofHtml=await (await fetch(origin+'/proofs/'+proof._id,{headers})).text();
  assert.ok(adminProofHtml.includes('href="/settings/reviews"'));
  for(const channel of ['visitor','review']){
   const posted=await fetch(origin+'/api/'+channel+'-feedback/'+project._id,{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({page:proof.pages[0],title:'Public note',email:'guest@outside.test',environment:'production',...(channel==='review'?{review:review.token}:{})})
   });
   assert.equal(posted.status,201);
   assert.deepEqual(await posted.json(),channel==='review'?{ok:true,kind:'proof_comment'}:{ok:true});
  }
  const embedded=await fetch(feedbackUrl+'&embed=1');
  assert.equal(embedded.headers.get('content-security-policy'),"frame-ancestors 'self' https://website.test");
  assert.equal(embedded.headers.get('x-frame-options'),null);
  assert.equal(embedded.headers.get('x-content-type-options'),'nosniff');
  const embeddedFooter=assertFooter(await embedded.text(),true);
  assert.equal(embeddedFooter.match(/target="_blank"/g)?.length,2);
  const invitation=await store.createInvitation(auth.user,{projectId:String(project._id),rules:['reviewer@example.test']});
  assert.equal((await fetch(origin+'/join/'+invitation.token)).status,410);
  assert.equal((await fetch(origin+'/not-a-dashboard-route',{headers})).status,404);
 }finally{
  if(app.exitCode===null){const done=new Promise(resolve=>app.once('exit',resolve));app.kill('SIGTERM');await done;}
  await client.close();await mongo.stop();
 }
});
