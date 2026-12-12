import {addTeammate} from './team-fixture.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {spawn} from 'node:child_process';
import {Store} from '../src/lib/server/store.js';

function assertFooter(html:string){
 const footers=html.match(/<footer\b[\s\S]*?<\/footer>/g)??[];
 assert.equal(footers.length,1);
 assert.match(footers[0],/Created by\s*<a[^>]*href="https:\/\/zachpatrick\.com\/"[^>]*>Zach Patrick<\/a>/);
 assert.match(footers[0],/href="\/privacy"[^>]*>Privacy Policy<\/a>/);
 assert.match(footers[0],/href="\/terms"[^>]*>Terms and Conditions<\/a>/);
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
 const project=await store.createProject(auth.user,{name:'Routing website',origins:['https://website.test']});
 await store.setVisitorFeedback(auth.user,String(project._id),true);
 const report=await store.createReport(auth.user,{projectId:String(project._id),title:'A linked observation',page:'https://website.test/home',environment:'production'});
 await store.updateReport(auth.user,String(report._id),{assigneeIds:[String(auth.user._id),String(member._id)]});
 const resolvedReport=await store.createReport(auth.user,{projectId:String(project._id),title:'A resolved observation',page:'https://website.test/done',environment:'production'});
 await store.updateReport(auth.user,String(resolvedReport._id),{status:'resolved'});
 const app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5182','--strictPort'],{env:{...process.env,APP_ENV:'development',NODE_ENV:'development',AUTH_CODE_SECRET:pepper,APP_ORIGIN:origin,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'routing',ALLOWED_EMAIL_DOMAINS:'example.test'},stdio:'ignore'});
 const headers={Cookie:'feedback_session='+auth.token};
 const headerTotal=(html:string)=>html.match(/All feedback<\/span>\s*<b[^>]*\bnav-count\b[^>]*>(\d+)<\/b>/)?.[1];
 try{
  let ready=false;for(let i=0;i<150;i++){try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}if(ready)break;await new Promise(resolve=>setTimeout(resolve,100));}assert.ok(ready);
  let response=await fetch(origin+'/',{redirect:'manual'});assert.equal(response.status,200);
  const home=await response.text();assert.match(home,/Sign in/);assertFooter(home);
  for(const [path,title] of [['/privacy','Privacy Policy'],['/chrome-extension-privacy','Chrome Extension Privacy Policy'],['/terms','Terms and Conditions']]){
   response=await fetch(origin+path,{redirect:'manual'});assert.equal(response.status,200,path);
   const html=await response.text();
   assert.ok(html.includes(title+' · pindrop'));
   assertFooter(html);
   if(path==='/chrome-extension-privacy'){
    assert.match(html,/Active by default/);
    assert.match(html,/entire visible area of the tab/);
    assert.match(html,/entire pinned page/);
    assert.match(html,/Limited Use requirements/);
    assert.match(html,/href="https:\/\/zachpatrick\.com\/contact"/);
   }else assert.doesNotMatch(html,/chrome-extension-privacy/);
  }
  response=await fetch(origin+'/style-guide',{redirect:'manual'});assert.equal(response.status,200);
  const guide=await response.text();
  assertFooter(guide);
  assert.match(guide,/Style guide · pindrop/);
  assert.ok(guide.includes('download="pindrop.svg"') && guide.includes('download="pindrop-horizontal.svg"'));
  assert.doesNotMatch(guide,/extension icons/i);
  for(const path of ['/field-notes-extension.zip','/pindrop-extension.zip','/devices','/settings/devices','/settings/invitations']){
   assert.equal((await fetch(origin+path,{headers,redirect:'manual'})).status,404,path);
  }
  assert.ok(guide.includes('Typography') && guide.includes('--fn-accent'));
  assert.ok(!guide.includes('Routing website') && !guide.includes('A linked observation'));
  response=await fetch(origin+'/?login=inert',{redirect:'manual'});assert.equal(response.headers.get('location'),'/login?login=inert');
  const detail='/inbox/'+report._id+'?projectId='+project._id+'&status=open';
  for (const [path,expected] of [['/login','/inbox'],['/login?next='+encodeURIComponent(detail),detail],['/login?next=//example.test','/inbox']]) {
   response=await fetch(origin+path,{headers,redirect:'manual'});
   assert.equal(response.status,303);
   assert.equal(response.headers.get('location'),expected);
  }
  for (const [path,cookie] of [['/login','feedback_session=expired'],['/login?login=inert',headers.Cookie]]) {
   response=await fetch(origin+path,{headers:{Cookie:cookie},redirect:'manual'});
   assert.equal(response.status,200);
   const login=await response.text();assert.match(login,/Send sign-in code/);assertFooter(login);
  }
  response=await fetch(origin+'/organizations',{headers,redirect:'manual'});
  assert.equal(response.headers.get('location'),'/settings/organization');
  const directory=await (await fetch(origin+'/settings/organization',{headers})).text();
  assert.match(directory,/Organization settings/);
  assert.match(directory,/href="\/settings\/organization\/members"/);
  assert.doesNotMatch(directory,/Original workspace|Switch or manage organizations|href="\/organizations"/);
  response=await fetch(origin+detail,{redirect:'manual'});assert.equal(response.status,303);
  assert.equal(new URL(response.headers.get('location')!,origin).searchParams.get('next'),detail);
  for(const [path,title] of [['/projects','Routing website'],['/notifications','No notifications yet'],['/settings/profile','Update your profile info'],['/settings/appearance','Choose light, dark, or follow your system'],['/settings/white-labeling','White-labeling'],['/settings/api-access','Quick start and API reference'],['/settings/mcp-access','Connect a chat app'],['/settings/reviews','Review guides'],['/users/'+auth.user._id,'Reported, assigned, commented on, or tagged in.'],['/inbox','A linked observation'],[detail,'A linked observation']]){
   response=await fetch(origin+path,{headers});assert.equal(response.status,200,path);assert.equal(response.headers.get('cache-control'),'no-store');
   const html=await response.text();
   assert.ok(html.includes(title),path);
   assert.doesNotMatch(assertFooter(html),/href="\/login"/);
   assert.equal(headerTotal(html),'2',path+' shows the organization total including resolved feedback');
   assert.ok(html.includes('href="/settings/profile"'),path);
   assert.ok(html.includes('href="/settings/organization"'),path);
   assert.ok(html.includes('href="/settings/api-access"'),path);
   if(path.startsWith('/settings/')) assert.ok(html.includes('href="/settings/mcp-access"'),path);
   if(path.startsWith('/settings/')) assert.ok(html.includes('href="/settings/white-labeling"'),path);
   assert.doesNotMatch(html,/Browser devices|extension setup|Chrome extension|settings\/(devices|invitations)|Extension &amp; devices/i,path);
   assert.ok(html.includes('Log out'),path);
   if(path==='/inbox'||path==='/projects'){
    assert.match(html,/<main[^>]*class="[^"]*\blist-content\b/,path+' uses the shared list width');
   }
   if(path==='/projects'){
    assert.match(html,/<header[^>]*class="[^"]*app-topbar[^>]*>[\s\S]*?>New project<\/button>/);
    assert.doesNotMatch(html,/Marketing website/,'creation form starts closed');
   }
   if(path==='/inbox'){
    assert.match(html,/<header[^>]*class="[^"]*\bpage-header\b[\s\S]*?<h1>All feedback<\/h1>[\s\S]*?<form[^>]*class="[^"]*\bfilters\b[\s\S]*?<table[^>]*class="[^"]*\bfeedback-table\b/,'page title precedes filters which precede the feedback table');
    assert.match(html,/<th[^>]*>Title<\/th>[\s\S]*?<th[^>]*>Date<\/th>[\s\S]*?<th[^>]*>Project<\/th>[\s\S]*?<th[^>]*>Status<\/th>[\s\S]*?<th[^>]*>Reported by<\/th>[\s\S]*?<th[^>]*>Assignees<\/th>/,'feedback table has expected columns in order');
    assert.ok(userWithAvatar.avatarUrl,'avatarUrl created');
    const escapedAvatar=userWithAvatar.avatarUrl.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const expectedName=(auth.user.name||auth.user.username||auth.user.email).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    assert.match(html,new RegExp(`<td[^>]*class="[^"]*\\breport-reporter-cell\\b[^>]*>[\\s\\S]*?title="${expectedName}"[\\s\\S]*?<img[^>]*src="${escapedAvatar}"`),'reported by column renders profile picture with name tooltip');
    assert.match(html,new RegExp(`<td[^>]*class="[^"]*\\breport-assignee-cell\\b[^>]*>[\\s\\S]*?title="${expectedName}"[\\s\\S]*?<img[^>]*src="${escapedAvatar}"[\\s\\S]*?title="Sam Lee"`),'assignees column renders multiple assignees with profile pictures and tooltips');
    assert.ok(!html.includes('report-person-name'),'reported by column shows avatar only without inline name text');
    assert.ok(!html.includes('A resolved observation'),'default inbox hides resolved feedback');
    assert.match(html,/<option[^>]*value=""[^>]*>Unresolved<\/option>/,'status filter defaults to Unresolved');
   }
   if(path===detail){
    assert.match(html,/id="feedback-detail"[\s\S]*?<h1[^>]*>A linked observation<\/h1>/,'detail route renders feedback in its own page heading');
    assert.ok(!/<table[^>]*class="[^"]*\bfeedback-table\b/.test(html),'detail route does not render the full feedback table');
    assert.ok(!/<form[^>]*class="[^"]*\bfilters\b/.test(html),'detail route does not render the feedback list filters');
    assert.ok(!/<h1[^>]*>All feedback<\/h1>/.test(html),'detail route does not render the All feedback page header');
    assert.ok(html.includes(`href="/inbox?projectId=${project._id}&amp;status=open"`),'detail route back link preserves active filter query');
    assert.ok(html.includes('Assignees')&&html.includes('Sam Lee'),'detail route renders multiple assigned members');
   }
  }
  response=await fetch(origin+'/inbox?status=resolved',{headers});assert.equal(response.status,200);
  {const html=await response.text();assert.ok(html.includes('A resolved observation'),'status=resolved shows resolved feedback');assert.ok(!html.includes('A linked observation'),'status=resolved hides open feedback');}
  response=await fetch(origin+'/inbox?status=all',{headers});assert.equal(response.status,200);
  {const html=await response.text();assert.ok(html.includes('A resolved observation'),'status=all shows resolved feedback');assert.ok(html.includes('A linked observation'),'status=all shows open feedback');}
  response=await fetch(origin+'/inbox/'+resolvedReport._id,{headers});assert.equal(response.status,200);
  assert.ok((await response.text()).includes('A resolved observation'),'resolved feedback detail still renders directly');
  const batch=Array.from({length:51},(_,i)=>({
   ...store.scope,projectId:String(project._id),title:'Page fixture '+i,status:'open',environment:'staging',
   page:'https://website.test/fixture',createdAt:new Date(i),feedbackNumber:i+1,reporterId:String(auth.user._id)
  }));
  await store.db.collection('reports').insertMany(batch);
  const firstPage=await (await fetch(origin+'/inbox?q=fixture',{headers})).text();
  assert.ok(firstPage.includes('Page fixture 50'));
  assert.ok(firstPage.includes('href="/inbox?q=fixture&amp;page=2"'));
  const secondPage=await (await fetch(origin+'/inbox?q=fixture&page=2',{headers})).text();
  assert.equal(headerTotal(secondPage),'53','search and pagination leave the header total unchanged');
  assert.ok(secondPage.includes('Page fixture 0'));
  assert.ok(!secondPage.includes('Page fixture 50'));
  assert.ok(!secondPage.includes('A linked observation'));
  assert.ok(secondPage.includes('href="/inbox?q=fixture"'));
  response=await fetch(origin+'/settings',{headers,redirect:'manual'});assert.equal(response.status,303);assert.equal(response.headers.get('location'),'/settings/profile');
  response=await fetch(origin+'/settings/account',{headers,redirect:'manual'});assert.equal(response.status,303);assert.equal(response.headers.get('location'),'/settings/api-access');
  response=await fetch(origin+'/api-access',{headers,redirect:'manual'});assert.equal(response.status,303);assert.equal(response.headers.get('location'),'/settings/api-access');
  assert.equal((await fetch(origin+'/api/users/'+auth.user._id)).status,401);
  assert.equal((await fetch(origin+'/users/000000000000000000000000',{headers})).status,404);
  response=await fetch(origin+'/inbox/000000000000000000000000',{headers});assert.equal(response.status,404);assert.match(await response.text(),/Feedback not found/);
  const feedbackUrl=origin+'/feedback/'+project._id+'?page='+encodeURIComponent('https://website.test/home');
  response=await fetch(feedbackUrl);assert.equal(response.status,200);assertFooter(await response.text());
  const embeddedFooter=assertFooter(await (await fetch(feedbackUrl+'&embed=1')).text());
  assert.equal(embeddedFooter.match(/target="_blank"/g)?.length,3);
  const invitation=await store.createInvitation(auth.user,{projectId:String(project._id),rules:['reviewer@example.test']});
  assert.equal((await fetch(origin+'/join/'+invitation.token)).status,410);
  assert.equal((await fetch(origin+'/not-a-dashboard-route',{headers})).status,404);
 }finally{
  if(app.exitCode===null){const done=new Promise(resolve=>app.once('exit',resolve));app.kill('SIGTERM');await done;}
  await client.close();await mongo.stop();
 }
});
