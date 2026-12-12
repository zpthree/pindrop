import {addTeammate} from './team-fixture.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {Store} from '../src/lib/server/store.js';
import {mentionParts} from '../src/lib/mentions.js';

test('mention links preserve text, punctuation, case and unknown mentions safely',()=>{
 const id='a'.repeat(24),people=[{_id:id,email:'sam+qa@example.test'}];
 const body='Hello @SAM+QA@example.test, please check. @unknown@example.test <script>';
 const parts=mentionParts(body,people);assert.equal(parts.map(part=>part.text).join(''),body);
 assert.deepEqual(parts.filter(part=>part.userId),[{text:'@SAM+QA@example.test',userId:id}]);
 assert.ok(!mentionParts('prefix@sam+qa@example.test',people).some(part=>part.userId));
 assert.ok(!mentionParts('@sam+qa@example.test.evil',people).some(part=>part.userId),'longer email must not link to a known user');
});

test('profiles include reported, assigned, commented and tagged feedback plus project participation',async()=>{
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}}),client=await new MongoClient(mongo.getUri()).connect();
 process.env.AUTH_CODE_SECRET='synthetic-profiles-test-secret-32-bytes';
 const previous=process.env.ALLOWED_EMAIL_DOMAINS;process.env.ALLOWED_EMAIL_DOMAINS='example.test';
 try{
  const store=new Store(client.db('profiles'));await store.init();
  const admin=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!.user;
  await addTeammate(store,'sam@example.test');
  const person=(await store.consumeLogin(await store.issueLogin('sam@example.test'),'admin@example.test'))!.user;
  const id=String(person._id);
  const p=await store.createProject(admin,{name:'Active',origins:['https://example.test']});
  const invited=await store.createProject(admin,{name:'Invited',origins:['https://example.test']});
  const memberOnly=await store.createProject(admin,{name:'Member only',origins:['https://example.test']});
  await store.updateProject(admin,String(memberOnly._id),{memberEmails:[person.email]});
  const unrelated=await store.createProject(admin,{name:'Unrelated',origins:['https://example.test']});
  await store.createInvitation(admin,{projectId:String(invited._id),rules:[person.email]});
  const make=(title:string,user=admin)=>store.createReport(user,{projectId:String(p._id),page:'https://example.test',environment:'production',title});
  const reported=await make('Reported',person),assigned=await make('Assigned'),commented=await make('Commented'),tagged=await make('Tagged');await make('Not involved');
  await store.updateReport(admin,String(assigned._id),{assigneeIds:[String(admin._id),id]});
  await store.addComment(person,String(commented._id),'I can reproduce this');
  await store.addComment(admin,String(tagged._id),'Please check @sam@example.test.');
  await store.addComment(person,String(tagged._id),'Looking now');
  const profile=await store.userProfile(id);assert.equal(profile.total,4);
  assert.deepEqual(new Set(profile.feedback.map((r:any)=>r.title)),new Set(['Reported','Assigned','Commented','Tagged']));
  const tag=profile.feedback.find((r:any)=>r.title==='Tagged');assert.equal(tag.involvement.mentioned,true);assert.equal(tag.involvement.commented,true);
  assert.deepEqual(new Set(profile.projects.map((p:any)=>p.name)),new Set(['Active','Invited','Member only']));
  assert.equal(profile.projects.find((p:any)=>p.name==='Active')?.feedbackCount,4);
  assert.ok(!profile.projects.some((p:any)=>String(p._id)===String(unrelated._id)));
  assert.ok(profile.feedback.every((r:any)=>!('screenshot' in r)&&!('participation' in r)));
  await store.db.collection('reports').insertMany(Array.from({length:51},(_,i)=>({...store.scope,projectId:String(p._id),reporterId:id,title:'Extra '+i,status:'open',updatedAt:new Date()})));
  const first=await store.userProfile(id),second=await store.userProfile(id,2);assert.equal(first.total,55);assert.equal(first.feedback.length,50);assert.equal(second.feedback.length,5);assert.equal(new Set([...first.feedback,...second.feedback].map((r:any)=>String(r._id))).size,55);
  await assert.rejects(()=>store.userProfile('0'.repeat(24)),/User not found/);await assert.rejects(()=>store.userProfile(id,0),/Invalid profile page/);
  await assert.rejects(()=>store.userProfile(id,200_000_000_000_000),{status:400});
 }finally{if(previous===undefined)delete process.env.ALLOWED_EMAIL_DOMAINS;else if(previous===undefined)delete process.env.ALLOWED_EMAIL_DOMAINS;else process.env.ALLOWED_EMAIL_DOMAINS=previous;await client.close();await mongo.stop();}
});


test('usernames are unique, normalized, editable and keep stored mention identities',async()=>{
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}}),client=await new MongoClient(mongo.getUri()).connect();
 process.env.AUTH_CODE_SECRET='synthetic-profiles-test-secret-32-bytes';
 const previous=process.env.ALLOWED_EMAIL_DOMAINS;process.env.ALLOWED_EMAIL_DOMAINS='example.test';
 try{
  const store=new Store(client.db('usernames'));await store.init();
  const login=async(email:string)=>(await store.consumeLogin(await store.issueLogin(email),'admin@example.test'))!.user;
  const admin=await login('admin@example.test');
  await addTeammate(store,'member@example.test');
  const member=await login('member@example.test');
  assert.ok(admin.username);assert.notEqual(admin.username,member.username);
  const updated=await store.updateProfile(member,{firstName:' Sam ',lastName:' Lee ',username:'Sam_Lee'});
  assert.equal(updated.username,'sam_lee');assert.equal(updated.name,'Sam Lee');
  assert.equal(mentionParts('Hi @member@example.test.',[{_id:String(member._id),email:member.email,username:updated.username}]).map(part=>part.text).join(''),'Hi @sam_lee.');
  await assert.rejects(()=>store.updateProfile(admin,{firstName:'A',lastName:'B',username:'SAM_LEE'}),/already taken/);
  for(const username of ['ab','bad name','sam@example.test','1sam','<script>'])await assert.rejects(()=>store.updateProfile(member,{firstName:'Sam',lastName:'Lee',username}));
  await assert.rejects(()=>store.updateProfile(member,{firstName:'',lastName:'Lee',username:'sam_lee'}));
  const project=await store.createProject(admin,{name:'Names',origins:['https://example.test']});
  const report=await store.createReport(admin,{projectId:String(project._id),page:'https://example.test',title:'Names',environment:'production'});
  const comment=await store.addComment(admin,String(report._id),'Ask @SAM_LEE, not @sam_lee_extra or @unknown.');
  assert.equal(comment.mentions.length,1);assert.equal(comment.mentions[0]._id,String(member._id));
  assert.equal(mentionParts(comment.body,comment.mentions).filter(part=>part.userId)[0].text,'@sam_lee');
  await store.db.collection('comments').insertOne({...store.scope,reportId:String(report._id),authorId:String(admin._id),body:'Legacy @member@example.test',mentions:[{_id:String(member._id),email:member.email}],createdAt:new Date()});
  await store.updateProfile(member,{firstName:'Sam',lastName:'Lee',username:'sam_new'});
  const detail=await store.detail(String(report._id));assert.equal(mentionParts(detail.comments[0].body,detail.comments[0].mentions).find(part=>part.userId)?.userId,String(member._id));
  const legacy=detail.comments.find(entry=>entry.body.startsWith('Legacy'));assert.equal(mentionParts(legacy!.body,legacy!.mentions).map(part=>part.text).join(''),'Legacy @sam_new');
  assert.equal((await store.userProfile(String(member._id))).person.username,'sam_new');
  await store.db.collection('users').updateOne({_id:member._id},{$unset:{username:'',firstName:'',lastName:''}});
  await store.init();const migrated=await store.db.collection('users').findOne({_id:member._id});assert.equal(migrated?.username,'user_'+member._id);
 }finally{if(previous===undefined)delete process.env.ALLOWED_EMAIL_DOMAINS;else process.env.ALLOWED_EMAIL_DOMAINS=previous;await client.close();await mongo.stop();}
});
