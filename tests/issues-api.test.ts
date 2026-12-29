import {addTeammate} from './team-fixture.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {spawn} from 'node:child_process';
import {Store,oid} from '../src/lib/server/store.js';
import {apiKeyExpiry,apiKeyScopesInput,metadataInput,optionalExternalUrl} from '../src/lib/server/policy.js';
import {Problem} from '../src/lib/server/policy.js';
import {authenticateApiRequest,extractApiKey,readBoundedText,serializeIssue,openApiSpec} from '../src/lib/server/public-api.js';

test('oversized streamed requests cancel the source even when cancellation fails',async()=>{
 let cancelled=false;
 const body=new ReadableStream({
  start(controller){controller.enqueue(new Uint8Array(5));},
  cancel(){cancelled=true;throw new Error('Already disconnected');}
 });
 const init:RequestInit & {duplex:'half'}={method:'POST',body,duplex:'half'};
 await assert.rejects(readBoundedText(new Request('http://localhost/',init),4),{status:413,code:'PAYLOAD_TOO_LARGE'});
 assert.ok(cancelled);
 assert.equal(body.locked,false);
});

test('only the issue patch schema describes clearing a due date',()=>{
 const {components,paths}=openApiSpec('http://localhost');
 const patch=paths['/issues/{id}'].patch.requestBody.content['application/json'].schema;
 assert.match(patch.properties.dueDate.description,/Set to null to clear/);
 for(const schema of [components.schemas.CreateIssueRequest,components.schemas.Issue]){
  assert.doesNotMatch(schema.properties.dueDate.description,/clear/i);
 }
});

test('API key policy helpers validate scopes, expiry, URLs, metadata, and auth headers',()=>{
 const pdfPin={x:.2,y:.4,pageNumber:3,documentId:'a'.repeat(64)};
 assert.deepEqual(serializeIssue({_id:'1',pdfPin},'http://localhost').pdfPin,pdfPin);
 const schema=openApiSpec('http://localhost').components.schemas.Issue.properties;
 for(const key of ['pdfPin','pin','screenshotPin','viewport'])assert.ok(key in schema);
 assert.deepEqual(apiKeyScopesInput(undefined),['issues:write','issues:read']);
 assert.deepEqual(apiKeyScopesInput(['issues:write','issues:write']),['issues:write']);
 assert.throws(()=>apiKeyScopesInput([]));
 assert.throws(()=>apiKeyScopesInput(['admin:all']));

 assert.equal(apiKeyExpiry(undefined),null);
 assert.equal(apiKeyExpiry(0),null);
 assert.equal(apiKeyExpiry(null),null);
 const now=1_700_000_000_000;
 assert.equal(apiKeyExpiry(30,now)!.getTime(),now+30*86400e3);
 assert.throws(()=>apiKeyExpiry(-1));
 assert.throws(()=>apiKeyExpiry(5000));

 assert.equal(optionalExternalUrl(undefined),undefined);
 assert.equal(optionalExternalUrl('https://desk.example.test/t/1'),'https://desk.example.test/t/1');
 assert.throws(()=>optionalExternalUrl('javascript:alert(1)'));
 assert.throws(()=>optionalExternalUrl('https://user:pass@desk.example.test/t/1'));

 assert.deepEqual(metadataInput({plan:' pro ',retries:2,vip:true,ignored:null}),{plan:'pro',retries:2,vip:true});
 assert.throws(()=>metadataInput(['bad']));
 assert.throws(()=>metadataInput({'bad key':'x'}));
 assert.throws(()=>metadataInput({nested:{a:1}}));

 assert.equal(extractApiKey(new Request('http://localhost/api/v1/me')),null);
 assert.equal(extractApiKey(new Request('http://localhost/api/v1/me',{headers:{Authorization:'Bearer fnk_abc'}})),'fnk_abc');
 assert.equal(extractApiKey(new Request('http://localhost/api/v1/me',{headers:{'X-API-Key':'fnk_xyz'}})),'fnk_xyz');
 assert.throws(()=>extractApiKey(new Request('http://localhost/api/v1/me',{headers:{Authorization:'Basic abc'}})));
 assert.throws(()=>extractApiKey(new Request('http://localhost/api/v1/me',{headers:{Authorization:'Bearer fnk_a','X-API-Key':'fnk_b'}})));
});

test('external /api/v1 ingests feedback as issues with scoped API keys, idempotency, CORS, and portal visibility',async()=>{
 const origin='http://localhost:5186';
 const pepper='synthetic-issues-api-secret-32-bytes';
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect();
 const store=new Store(client.db('issues_api'));
 await store.init();
 process.env.AUTH_CODE_SECRET=pepper;

 const admin=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!;
 await addTeammate(store,'member@example.test');
 const member=(await store.consumeLogin(await store.issueLogin('member@example.test'),'admin@example.test'))!;
 const projectA=await store.createProject(admin.user,{name:'Portal Alpha'});
 const projectB=await store.createProject(admin.user,{name:'Portal Beta'});
 const projectAId=String(projectA._id),projectBId=String(projectB._id);

 const app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5186','--strictPort'],{
  env:{
   ...process.env,
   APP_ENV:'development',
   NODE_ENV:'development',
   AUTH_CODE_SECRET:pepper,
   APP_ORIGIN:origin,
   MONGODB_URI:mongo.getUri(),
   MONGODB_DATABASE:'issues_api',
   ALLOWED_EMAIL_DOMAINS:'example.test',
   BOOTSTRAP_ADMIN_EMAIL:'admin@example.test'
  },
  stdio:'ignore'
 });

 const adminHeaders={Origin:origin,Cookie:'feedback_session='+admin.token,'Content-Type':'application/json'};
 const memberHeaders={Origin:origin,Cookie:'feedback_session='+member.token,'Content-Type':'application/json'};

 try{
  let ready=false;
  for(let i=0;i<150;i++){
   try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}
   if(ready)break;
   await new Promise(resolve=>setTimeout(resolve,100));
  }
  assert.ok(ready,'isolated app ready');

  // Discovery and OpenAPI spec are public and contain no private workspace data.
  const indexRes=await fetch(origin+'/api/v1');
  assert.equal(indexRes.status,200);
  const indexBody=await indexRes.json();
  assert.equal(indexBody.version,'v1');
  assert.equal(indexBody.openapi,origin+'/api/v1/openapi.json');

  const specRes=await fetch(origin+'/api/v1/openapi.json');
  assert.equal(specRes.status,200);
  const spec=await specRes.json();
  assert.equal(spec.openapi,'3.1.0');
  assert.ok(spec.paths['/issues']?.post);
  assert.ok(!JSON.stringify(spec).includes('admin@example.test'));

  // Preflight CORS works without Access-Control-Allow-Credentials; session cookies are ignored on /api/v1/*.
  const preflight=await fetch(origin+'/api/v1/issues',{method:'OPTIONS',headers:{Origin:'https://external-tool.test'}});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('access-control-allow-origin'),'*');
  assert.equal(preflight.headers.get('access-control-allow-credentials'),null);
  assert.equal((await fetch(origin+'/api/v1/me',{headers:{Cookie:'feedback_session='+admin.token}})).status,401);

  // Only admins can create or list API keys via portal session.
  assert.equal((await fetch(origin+'/api/api-keys',{method:'POST',headers:memberHeaders,body:JSON.stringify({name:'Blocked'})})).status,403);
  assert.equal((await fetch(origin+'/api/api-keys',{headers:{Cookie:'feedback_session='+member.token}})).status,403);

  // Create a workspace-wide read/write key and a project-A write-only key.
  const fullKeyRes=await fetch(origin+'/api/api-keys',{method:'POST',headers:adminHeaders,body:JSON.stringify({name:'Workspace sync',scopes:['issues:write','issues:read'],days:30})});
  assert.equal(fullKeyRes.status,201);
  const fullKey=await fullKeyRes.json();
  assert.match(fullKey.token,/^fnk_[A-Za-z0-9_-]{43}$/);
  assert.equal(fullKey.key.prefix,fullKey.token.slice(0,12));
  assert.ok(!('hash' in fullKey.key));

  const unsupported=await fetch(origin+'/api/v1/issues',{method:'DELETE'});
  assert.equal(unsupported.status,405);
  assert.equal(unsupported.headers.get('access-control-allow-origin'),'*');
  assert.equal((await unsupported.json()).code,'METHOD_NOT_ALLOWED');
  for(const type of ['', 'application/json-extra']){
   const headers=new Headers({'X-API-Key':fullKey.token});
   if(type)headers.set('Content-Type',type);
   const bad=await fetch(origin+'/api/v1/issues',{method:'POST',headers});
   assert.equal(bad.status,415);
   assert.equal((await bad.json()).code,'UNSUPPORTED_MEDIA_TYPE');
  }

  // Verify raw secret is never stored in MongoDB.
  const storedKey=await store.db.collection('apiKeys').findOne({_id:oid(fullKey.key._id)});
  assert.ok(storedKey);
  assert.notEqual(storedKey.hash,fullKey.token);
  assert.ok(!JSON.stringify(storedKey).includes(fullKey.token));

  const writeOnlyRes=await fetch(origin+'/api/api-keys',{method:'POST',headers:adminHeaders,body:JSON.stringify({name:'Alpha webhook',projectId:projectAId,scopes:['issues:write']})});
  assert.equal(writeOnlyRes.status,201);
  const writeOnly=await writeOnlyRes.json();

  const readOnlyRes=await fetch(origin+'/api/api-keys',{method:'POST',headers:adminHeaders,body:JSON.stringify({name:'Alpha reader',projectId:projectAId,scopes:['issues:read']})});
  assert.equal(readOnlyRes.status,201);
  const readOnly=await readOnlyRes.json();

  // Authenticate via Authorization: Bearer and X-API-Key.
  const meBearer=await fetch(origin+'/api/v1/me',{headers:{Authorization:'Bearer '+fullKey.token}});
  assert.equal(meBearer.status,200);
  const mePayload=await meBearer.json();
  assert.equal(mePayload.key.name,'Workspace sync');
  assert.ok(mePayload.key.lastUsedAt);

  const meHeader=await fetch(origin+'/api/v1/me',{headers:{'X-API-Key':writeOnly.token}});
  assert.equal(meHeader.status,200);
  assert.equal((await meHeader.json()).key.projectId,projectAId);

  // Scope enforcement: write-only key cannot list projects or issues; read-only key cannot create issues.
  assert.equal((await fetch(origin+'/api/v1/projects',{headers:{Authorization:'Bearer '+writeOnly.token}})).status,403);
  assert.equal((await fetch(origin+'/api/v1/issues',{headers:{Authorization:'Bearer '+writeOnly.token}})).status,403);
  assert.equal((await fetch(origin+'/api/v1/issues',{method:'POST',headers:{Authorization:'Bearer '+readOnly.token,'Content-Type':'application/json'},body:JSON.stringify({title:'Blocked'})})).status,403);

  // Project-scoped key defaults projectId, page, and environment automatically; rejects other projects.
  const blockedCross=await fetch(origin+'/api/v1/issues',{method:'POST',headers:{Authorization:'Bearer '+writeOnly.token,'Content-Type':'application/json'},body:JSON.stringify({projectId:projectBId,title:'Wrong project'})});
  assert.equal(blockedCross.status,403);

  const screenshot='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  const createRes=await fetch(origin+'/api/v1/issues',{
   method:'POST',
   headers:{'X-API-Key':writeOnly.token,'Content-Type':'Application/JSON; charset=UTF-8','Idempotency-Key':'ZD-1001'},
   body:JSON.stringify({
    title:'Billing page throws 500',
    dueDate:'2028-02-29',
    description:'Customer got an internal error clicking Export CSV.',
    source:'zendesk',
    externalUrl:'https://desk.example.test/tickets/1001',
    reporter:{email:'customer@outside.test',name:'Jordan Rivera'},
    assigneeEmail:'member@example.test',
    metadata:{plan:'pro',retries:2,enterprise:false},
    screenshot,
    screenshotPin:{x:0.4,y:0.6}
   })
  });
  assert.equal(createRes.status,201);
  const createdBody=await createRes.json();
  assert.equal(createdBody.created,true);
  assert.equal(createdBody.issue.projectId,projectAId);
  assert.equal(createdBody.issue.page,createdBody.issue.url);
  assert.equal(createdBody.issue.environment,'api');
  assert.equal(createdBody.issue.dueDate,'2028-02-29');
  assert.equal(createdBody.issue.source,'zendesk');
  assert.equal(createdBody.issue.externalId,'ZD-1001');
  assert.equal(createdBody.issue.externalUrl,'https://desk.example.test/tickets/1001');
  assert.equal(createdBody.issue.assigneeId,String(member.user._id));
  assert.deepEqual(createdBody.issue.assigneeIds,[String(member.user._id)]);
  assert.deepEqual(createdBody.issue.metadata,{plan:'pro',retries:2,enterprise:false});
  assert.equal(createdBody.issue.hasScreenshot,true);
  assert.equal(createdBody.issue.url,origin+'/issues/'+createdBody.issue.id);

  // Idempotent retry returns 200 and the existing issue without duplicating.
  const duplicateRes=await fetch(origin+'/api/v1/issues',{
   method:'POST',
   headers:{Authorization:'Bearer '+writeOnly.token,'Content-Type':'application/json'},
   body:JSON.stringify({title:'Duplicate retry',externalId:'ZD-1001'})
  });
  assert.equal(duplicateRes.status,200);
  const duplicateBody=await duplicateRes.json();
  assert.equal(duplicateBody.created,false);
  assert.equal(duplicateBody.issue.id,createdBody.issue.id);
  assert.deepEqual(duplicateBody.issue,{id:createdBody.issue.id});
  const readableRetry=await fetch(origin+'/api/v1/issues',{
   method:'POST',headers:{'X-API-Key':fullKey.token,'Content-Type':'application/json'},
   body:JSON.stringify({projectId:projectAId,title:'Duplicate retry',externalId:'ZD-1001'})
  });
  assert.equal((await readableRetry.json()).issue.title,'Billing page throws 500');

  // Same externalId in a different project succeeds with workspace key (requires projectId).
  assert.equal((await fetch(origin+'/api/v1/issues',{method:'POST',headers:{Authorization:'Bearer '+fullKey.token,'Content-Type':'application/json'},body:JSON.stringify({title:'Missing project'})})).status,400);
  const projectBIssueRes=await fetch(origin+'/api/v1/issues',{
   method:'POST',
   headers:{Authorization:'Bearer '+fullKey.token,'Content-Type':'application/json'},
   body:JSON.stringify({projectId:projectBId,title:'Beta feedback',url:'https://beta.example.test/pricing',environment:'staging',externalId:'ZD-1001',source:'slack'})
  });
  assert.equal(projectBIssueRes.status,201);
  const projectBIssue=await projectBIssueRes.json();
  assert.equal(projectBIssue.issue.projectId,projectBId);
  assert.equal(projectBIssue.issue.page,'https://beta.example.test/pricing');

  // Read-only key scoped to project A sees only project A and its issues, plus screenshot bytes.
  await store.db.collection('projects').insertMany(Array.from({length:201},(_,i)=>({...store.scope,name:'Additional '+i,createdAt:new Date()})));
  const allProjects=await (await fetch(origin+'/api/v1/projects',{headers:{Authorization:'Bearer '+fullKey.token}})).json();
  assert.ok(allProjects.projects.length>200&&allProjects.projects.some((p:any)=>p.id===projectAId));
  const alphaProjects=await (await fetch(origin+'/api/v1/projects',{headers:{Authorization:'Bearer '+readOnly.token}})).json();
  assert.deepEqual(alphaProjects.projects.map((p:any)=>p.id),[projectAId]);
  const alphaIssues=await (await fetch(origin+'/api/v1/issues',{headers:{Authorization:'Bearer '+readOnly.token}})).json();
  assert.equal(alphaIssues.total,1);
  assert.equal(alphaIssues.issues[0].id,createdBody.issue.id);
  assert.equal((await fetch(origin+'/api/v1/issues/'+projectBIssue.issue.id,{headers:{Authorization:'Bearer '+readOnly.token}})).status,403);

  const shotRes=await fetch(origin+'/api/v1/issues/'+createdBody.issue.id+'/screenshot',{headers:{Authorization:'Bearer '+readOnly.token}});
  assert.equal(shotRes.status,200);
  assert.equal(shotRes.headers.get('content-security-policy'),"default-src 'none'; sandbox");
  assert.equal(shotRes.headers.get('x-robots-tag'),'noindex, nofollow');
  assert.equal(shotRes.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await shotRes.arrayBuffer()),Buffer.from(screenshot.split(',')[1],'base64'));

  // Update status and assignees via API (supports multiple assignees and rejects conflicting assignee fields).
  const conflictPatch=await fetch(origin+'/api/v1/issues/'+createdBody.issue.id,{
   method:'PATCH',
   headers:{Authorization:'Bearer '+writeOnly.token,'Content-Type':'application/json'},
   body:JSON.stringify({assigneeId:String(admin.user._id),assigneeIds:[String(member.user._id)]})
  });
  assert.equal(conflictPatch.status,400);

  const patchRes=await fetch(origin+'/api/v1/issues/'+createdBody.issue.id,{
   method:'PATCH',
   headers:{Authorization:'Bearer '+writeOnly.token,'Content-Type':'application/json'},
   body:JSON.stringify({status:'in_progress',assigneeEmails:['member@example.test','admin@example.test']})
  });
  assert.equal(patchRes.status,200);
  assert.deepEqual(await patchRes.json(),{issue:{id:createdBody.issue.id}});
  const patchedIssue=(await (await fetch(origin+'/api/v1/issues/'+createdBody.issue.id,{
   headers:{'X-API-Key':readOnly.token}
  })).json()).issue;
  assert.equal(patchedIssue.status,'in_progress');
  assert.equal(patchedIssue.dueDate,'2028-02-29');
  const patchDueDate=(dueDate:string|null)=>fetch(origin+'/api/v1/issues/'+createdBody.issue.id,{
   method:'PATCH',headers:{'X-API-Key':fullKey.token,'Content-Type':'application/json'},body:JSON.stringify({dueDate})
  });
  assert.equal((await patchDueDate('2027-02-29')).status,400);
  assert.equal((await (await patchDueDate('2028-03-01')).json()).issue.dueDate,'2028-03-01');
  assert.equal((await (await patchDueDate(null)).json()).issue.dueDate,null);
  assert.deepEqual(patchedIssue.assigneeIds,[String(member.user._id),String(admin.user._id)]);
  assert.equal(patchedIssue.assigneeId,String(member.user._id));

  const bySecondAssignee=await (await fetch(origin+'/api/v1/issues?assigneeId='+admin.user._id,{headers:{Authorization:'Bearer '+readOnly.token}})).json();
  assert.equal(bySecondAssignee.total,1);
  assert.equal(bySecondAssignee.issues[0].id,createdBody.issue.id);

  const commentRes=await fetch(origin+'/api/v1/issues/'+createdBody.issue.id+'/comments',{
   method:'POST',
   headers:{Authorization:'Bearer '+writeOnly.token,'Content-Type':'application/json'},
   body:JSON.stringify({body:'Customer confirmed this happens every time.',author:{email:'customer@outside.test',name:'Jordan Rivera'}})
  });
  assert.equal(commentRes.status,201);
  const receipt=(await commentRes.json()).comment;
  assert.deepEqual(Object.keys(receipt).sort(),['id','issueId']);
  assert.equal(receipt.issueId,createdBody.issue.id);

  const mention={_id:String(member.user._id),username:'member',firstName:'Team',lastName:'Member',guest:false};
  await store.db.collection('comments').updateOne({_id:oid(receipt.id)},{$set:{mentions:[{...mention,email:member.user.email}]}});
  const detailRes=await fetch(origin+'/api/v1/issues/'+createdBody.issue.id,{headers:{Authorization:'Bearer '+readOnly.token}});
  assert.equal(detailRes.status,200);
  const detail=await detailRes.json();
  assert.equal(detail.issue.status,'in_progress');
  assert.equal(detail.comments.length,1);
  assert.equal(detail.comments[0].unverifiedAuthor,true);
  assert.equal(detail.comments[0].id,receipt.id);
  assert.deepEqual(detail.comments[0].mentions,[mention]);
  assert.equal(detail.comments[0].body,'Customer confirmed this happens every time.');

  const reply=await store.addComment(member.user,receipt.issueId,'Reply',{replyToId:receipt.id});
  const nested=await store.addComment(member.user,receipt.issueId,'Nested',{replyToId:String(reply._id)});
  await store.editComment(member.user,receipt.issueId,String(nested._id),'    @someone');
  const thread=await (await fetch(origin+'/api/v1/issues/'+receipt.issueId,{headers:{Authorization:'Bearer '+readOnly.token}})).json();
  const last=thread.comments.find((c:any)=>c.id===String(nested._id));
  assert.equal(last.parentId,receipt.id);
  assert.equal(last.replyToId,String(reply._id));
  assert.equal(last.body,'    @someone');
  assert.ok(last.editedAt);

  // Created issue and API access page render properly in the portal UI.
  const portalDetail=await fetch(origin+'/issues/'+createdBody.issue.id,{headers:{Cookie:'feedback_session='+admin.token}});
  assert.equal(portalDetail.status,200);
  const detailHtml=await portalDetail.text();
  assert.ok(detailHtml.includes('Billing page throws 500'));
  assert.ok(detailHtml.includes('ZD-1001'));
  assert.ok(detailHtml.includes('zendesk'));
  assert.ok(detailHtml.includes('Open external source link'));

  const legacyApiRedirect=await fetch(origin+'/api-access',{headers:{Cookie:'feedback_session='+admin.token},redirect:'manual'});
  assert.equal(legacyApiRedirect.status,303);
  assert.equal(legacyApiRedirect.headers.get('location'),'/settings/api-access');

  const apiPage=await fetch(origin+'/settings/api-access',{headers:{Cookie:'feedback_session='+admin.token}});
  assert.equal(apiPage.status,200);
  const apiPageHtml=await apiPage.text();
  assert.ok(apiPageHtml.includes('Workspace sync'));
  assert.ok(apiPageHtml.includes('POST /api/v1/issues'));

  const limited=await store.createApiKey(admin.user,{name:'Limited'});
  const useKey=()=>fetch(origin+'/api/v1/me',{headers:{'X-API-Key':limited.token}});
  assert.equal((await useKey()).status,200);
  const {hash}=await import('../src/lib/server/store.js');
  const bucket=Math.floor(Date.now()/60000);
  const id=hash('api-key:'+limited.key._id+':'+bucket);
  await store.db.collection<{_id:string;count:number}>('rates').updateOne({_id:id},{$set:{count:120}});
  assert.equal((await useKey()).status,429);
  await store.db.collection('rates').deleteMany({});
  await store.db.collection('apiKeys').updateOne({_id:limited.key._id},{$set:{expiresAt:new Date(0)}});
  assert.equal((await useKey()).status,401);

  // Revoking an API key immediately invalidates it.
  const revokeRes=await fetch(origin+'/api/api-keys/'+writeOnly.key._id,{method:'DELETE',headers:adminHeaders,body:'{}'});
  assert.equal(revokeRes.status,200);
  assert.equal((await fetch(origin+'/api/v1/me',{headers:{Authorization:'Bearer '+writeOnly.token}})).status,401);

  for(const collection of ['apiKeys','invitations']){
   const records=store.db.collection(collection);
   const fields={...store.scope,createdBy:admin.user._id,expiresAt:new Date(Date.now()+3600000),kind:'review',prefix:'fnk_test'};
   const oldest=await records.insertOne({...fields,createdAt:new Date(0),hash:'oldest'});
   await records.insertMany(Array.from({length:201},(_,i)=>({...fields,hash:'newer'+i,createdAt:new Date(),revokedAt:new Date()})));
   const list=collection==='apiKeys'?await store.listApiKeys(admin.user,'api'):await store.listReviewGuides(admin.user);
   assert.ok(list.some(item=>String(item._id)===String(oldest.insertedId)));
   assert.ok(list.every(item=>!('hash' in item)));
  }
  await store.organizations.change(store.organizationId,admin.user.email,member.user.email,'admin');
  await store.organizations.change(store.organizationId,member.user.email,admin.user.email,'member');
  assert.equal((await fetch(origin+'/api/v1/me',{headers:{'X-API-Key':fullKey.token}})).status,401);

  // Subscription failures count, and the exhausted bucket stops even a well-formed key before lookup.
  const blocked=new Store(store.db);
  let lookups=0;
  blocked.authenticateApiKey=async()=>{lookups++;throw new Problem(402,'Subscription required','SUBSCRIPTION_REQUIRED');};
  const request=new Request(origin+'/api/v1/me',{headers:{'X-API-Key':fullKey.token}});
  const authenticate=()=>authenticateApiRequest(blocked,request,()=>'blocked');
  const window=Math.floor(Date.now()/900000);
  const rates=store.db.collection<{_id:string;count:number}>('rates');
  for(const n of [window,window+1])await rates.insertOne({_id:hash('api-auth-ip:blocked:'+n),count:29});
  await assert.rejects(authenticate(),{status:402});
  await assert.rejects(authenticate(),{status:429});
  assert.equal(lookups,1);
  assert.equal((await rates.findOne({_id:hash('api-auth-ip:blocked:'+window)}))?.count,30);

  // Brute-force invalid API key attempts hit rate limiting.
  await store.db.collection('rates').deleteMany({});
  for(let i=0;i<30;i++){
   assert.equal((await fetch(origin+'/api/v1/me',{headers:{Authorization:'Bearer fnk_'+'a'.repeat(43)}})).status,401);
  }
  assert.equal((await fetch(origin+'/api/v1/me',{headers:{Authorization:'Bearer fnk_'+'a'.repeat(43)}})).status,429);
 }finally{
  if(app.exitCode===null){const done=new Promise(resolve=>app.once('exit',resolve));app.kill('SIGTERM');await done;}
  await client.close();
  await mongo.stop();
 }
});
