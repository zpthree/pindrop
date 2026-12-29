import type { EventEmitter } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Collection, MongoClient } from 'mongodb';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/lib/server/store.js';
import { deliverNext, emailDueAt, schedules, startNotificationWorker } from '../src/lib/server/notification-email.js';
import { addTeammate, approveCreator } from './team-fixture.js';

test('UTC email windows advance at exact boundaries', () => {
 const day = new Date('2026-12-31T09:00:00Z');
 assert.deepEqual(emailDueAt('live', day), day);
 assert.equal(emailDueAt('hourly', day).toISOString(), '2026-12-31T10:00:00.000Z');
 assert.equal(emailDueAt('daily', day).toISOString(), '2027-01-01T09:00:00.000Z');
 assert.equal(emailDueAt('daily', new Date(+day - 1)).toISOString(), day.toISOString());
});

test('delivery uses organization defaults, member overrides and persistent recipient-scoped batches', async t => {
 const mongo = await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client = await new MongoClient(mongo.getUri()).connect();
 const mail = await mkdtemp(join(tmpdir(), 'pindrop-notifications-'));
 const before = {...process.env};
 Object.assign(process.env, {AUTH_CODE_SECRET:'synthetic-notifications-test-secret-32-bytes', APP_ENV:'development',
  APP_ORIGIN:'https://portal.example.test', NODE_ENV:'development', DEV_FILE_MAIL:'true', DEV_MAIL_DIR:mail,
  PRIVATE_DEV_SETUP:'true', MAILPIT_API_URL:''});
 try {
  const store = new Store(client.db('notification_email'));
  await store.init();
  const login = async (email:string) => (await store.consumeLogin(await store.issueLogin(email),'admin@example.test'))!.user;
  const admin = await login('admin@example.test');
  await addTeammate(store,'sam@example.test');
  const sam = await login('sam@example.test');
  const project = await store.createProject(admin,{name:'App'});
  const report = await store.createReport(admin,{projectId:String(project._id),title:'<Layout> & nav',page:'https://example.test/',environment:'test'});
  const id = String(report._id);
  const mention = () => store.addComment(admin,id,'Hi @'+sam.username);
  const queue = store.db.collection('notifications');
  const next = async () => (await queue.findOne({'delivery.dueAt':{$exists:true}},{sort:{'delivery.dueAt':1}}))?.delivery.dueAt as Date;
  const save = (scope:string,mention:string,assignment:string) => store.organizations.saveNotificationSettings(store.organizationId,
   scope==='organization'?admin.email:sam.email,scope,{mention,assignment});
  const outsider = await login('reviewer@example.test');
  await store.organizations.invite(store.organizationId,admin.email,outsider.email,'member');
  assert.equal((await schedules(store,[String(outsider._id)],'mention',new Date())).size,0);
  const first = await mention();
  await store.updateReport(admin,id,{assigneeId:String(sam._id)});
  await store.editComment(admin,id,String(first._id),'Edited @'+sam.username);
  const daily = await next();
  assert.equal(daily.getUTCHours(),9);
  assert.ok(!await deliverNext(store,new Date(+daily-1)));
  await Promise.all([deliverNext(store,daily),deliverNext(store,daily)]);
  assert.equal((await readdir(mail)).length,1);
  const message = JSON.parse(await readFile(join(mail,(await readdir(mail))[0]),'utf8'));
  assert.equal(message.to,sam.email);
  assert.match(message.subject,/Daily digest \(2\)/);
  assert.match(message.html,/&lt;Layout&gt; &amp; nav/);
  assert.ok(message.text.includes('https://portal.example.test/issues/'+id+'?comment='+first._id));
  assert.ok(message.html.includes('/settings/email-notifications'));
  assert.ok(message.html.includes('src="https://portal.example.test/email/pindrop.png"'));
  assert.ok(message.html.includes('src="https://portal.example.test/email/landscape.png"'));
  assert.ok(!message.html.includes('cid:'));
  assert.equal(await store.unreadNotificationCount(sam),2);
  await store.editComment(admin,id,String(first._id),'Another change @'+sam.username);
  assert.equal(await next(),undefined,'editing a sent mention never queues another message');
  await save('organization','hourly','live');
  await save('personal','inherit','off');
  await store.updateReport(admin,id,{assigneeId:null});
  await store.updateReport(admin,id,{assigneeId:String(sam._id)});
  assert.equal(await next(),undefined);
  const removed=await mention();
  await store.deleteComment(admin,id,String(removed._id));
  assert.equal(await next(),undefined);
  await mention();
  await mention();
  const hourly = await next();
  assert.equal(hourly.getUTCMinutes(),0);
  await deliverNext(store,hourly);
  assert.equal((await readdir(mail)).length,2);
  await save('personal','live','inherit');
  await mention();
  const live = await next();
  assert.ok(live<=new Date());
  await deliverNext(store,live,async()=>{throw new Error('transient');});
  assert.ok((await next())>live);
  await deliverNext(store,await next());
  assert.equal((await readdir(mail)).length,3);
  await mention();
  await save('personal','off','inherit');
  await deliverNext(store,new Date());
  assert.equal(await next(),undefined);
  await save('personal','inherit','inherit');
  assert.equal(await next(),undefined,'opt-out permanently clears pending messages');
  await mention();
  await save('organization','daily','live');
  assert.equal((await next()).getUTCHours(),9);
  const earliest = emailDueAt('hourly',new Date());
  await save('personal','hourly','inherit');
  const latest = emailDueAt('hourly',new Date());
  const rescheduled = await next();
  assert.ok(+rescheduled === +earliest || +rescheduled === +latest);
  await save('organization','off','live');
  assert.deepEqual(await next(),rescheduled,'an explicit override survives organization changes');
  await save('personal','live','inherit');
  assert.ok(await next()<=new Date());

  // Shutdown must await the accepted delivery and its DB acknowledgement.
  let release!:()=>void;
  const gate = new Promise<void>(resolve=>{release=resolve;});
  let started!:()=>void;
  const sending = new Promise<void>(resolve=>{started=resolve;});
  const stop = startNotificationWorker(store, async()=>{
   started();await gate;return {transport:'file' as const};
  });
  await sending;
  let stopped=false;
  const shutdown=stop().then(()=>{stopped=true;});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(stopped,false);
  release();
  await shutdown;
  assert.equal(await next(),undefined);

  await save('personal','daily','inherit');
  await mention();
  await mention();
  const due=await next();
  await queue.updateOne({'delivery.dueAt':due},{$set:{'delivery.failures':9}});
  const failedAt = Date.now();
  await deliverNext(store,due,async()=>{throw new Error('outage');});
  const remaining = await queue.find({'delivery.dueAt':{$exists:true}}).toArray();
  assert.equal(remaining.length,1);
  assert.equal(remaining[0].delivery.failures,1);
  assert.ok(+remaining[0].delivery.dueAt >= failedAt + 60000);
  assert.ok(+remaining[0].delivery.dueAt <= Date.now() + 60000);

  // A stale claim observing a new daily setting at 09:00 must keep today's window.
  const boundary = new Date('2025-10-02T09:00:00Z');
  await queue.updateOne({_id:remaining[0]._id},{$set:{createdAt:new Date(+boundary-60000),delivery:{frequency:'hourly',dueAt:boundary}}});
  await deliverNext(store,boundary);
  assert.deepEqual(await next(),boundary);
  await save('personal','off','inherit');
  await save('personal','daily','inherit');
  assert.equal(await next(),undefined);
  await mention();
  await store.organizations.change(store.organizationId,admin.email,sam.email,null);
  assert.equal(await next(),undefined);
  assert.equal((await readdir(mail)).length,3);

  // Another organization's digest must use its own recipient and brand.
  const owner = await login('owner@another.test');
  await approveCreator(store,owner.email);
  const other = store.forOrganization(await store.organizations.create(owner.email,'Another organization'));
  await store.db.collection<{_id:string;appName:string}>('settings').insertOne({_id:'branding:'+other.organizationId,appName:'Other brand'});
  const queued = (recipientId:string,organizationId:string,reportTitle:string) => ({
   recipientId,organizationId,reportTitle,reportId:id,kind:'mention',createdAt:new Date(),
   delivery:{frequency:'daily',dueAt:new Date(0)}
  });
  await queue.insertMany([
   ...Array.from({length:31},(_,i)=>queued(String(admin._id),store.organizationId,'Original '+i)),
   queued(String(owner._id),other.organizationId,'Other workspace')
  ]);
  await save('organization','daily','daily');
  const sentBefore = new Set(await readdir(mail));
  const locks=store.db.collection<{_id:string;expiresAt:Date}>('notificationLocks');
  const lockId=[store.organizationId,admin._id,'daily'].join(':');
  await locks.insertOne({_id:lockId,expiresAt:new Date('2100-01-01')});
  assert.ok(await deliverNext(store,new Date('2099-01-01')));
  assert.equal(await queue.countDocuments({organizationId:other.organizationId,delivery:{$exists:true}}),0);
  assert.equal(await queue.countDocuments({organizationId:store.organizationId,delivery:{$exists:true}}),31);
  await locks.deleteOne({_id:lockId});
  await deliverNext(store,new Date('2099-01-01'));
  const messages=await Promise.all((await readdir(mail)).filter(name=>!sentBefore.has(name))
   .map(async name=>JSON.parse(await readFile(join(mail,name),'utf8'))));
  assert.equal(messages.length,2);
  const original=messages.find(m=>m.to===admin.email);
  assert.match(original.text,/Showing the latest 30 of 31/);
  assert.match(original.html,/Showing the latest 30 of 31/);
  assert.doesNotMatch(original.text,/Other workspace/);
  const separate=messages.find(m=>m.to===owner.email);
  assert.match(separate.subject,/Other brand/);
  assert.doesNotMatch(separate.text,/Original/);
  assert.ok(separate.html.includes('src="https://portal.example.test/email/landscape.png"'));
  assert.ok(!separate.html.includes('/email/pindrop.png'));

  const updates = t.mock.method(Collection.prototype, 'updateMany');
  const failWrite = async () => { throw new Error('simulated database outage'); };
  await queue.insertOne(queued(String(admin._id), store.organizationId, 'Sent'));
  let sends = 0;
  assert.ok(await deliverNext(store, new Date(), async () => {
   sends++;
   updates.mock.mockImplementationOnce(failWrite);
   return {transport:'file' as const};
  }));
  assert.equal(await next(), undefined);
  assert.equal(await deliverNext(store, new Date(Date.now()+180000), async () => { sends++; return {transport:'file' as const}; }), false);
  assert.equal(sends, 1);

  await queue.insertOne(queued(String(admin._id), store.organizationId, 'Failed'));
  assert.ok(await deliverNext(store, new Date(), async () => {
   updates.mock.mockImplementationOnce(failWrite);
   throw new Error('send failed');
  }));
  assert.equal(await queue.countDocuments({'delivery.claim':{$exists:true}}), 1);
  updates.mock.restore();
 } finally {
  process.env=before;
  await client.close();await mongo.stop();await rm(mail,{recursive:true,force:true});
 }
});

test('shutdown during store initialization closes MongoDB without starting the worker', async t => {
 const mongo = await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const uri = process.env.MONGODB_URI;
 process.env.MONGODB_URI = mongo.getUri();
 try {
  const { getStore } = await import('../src/lib/server/db.js');
  const close = t.mock.method(MongoClient.prototype, 'close');
  t.mock.method(Store.prototype, 'init', async () => {
   const lifecycle: EventEmitter = process;
   lifecycle.emit('sveltekit:shutdown');
  });
  await assert.rejects(getStore(), /shutting down/);
  assert.equal(close.mock.callCount(), 1);
  await assert.rejects(getStore(), /shutting down/);
  assert.equal(close.mock.callCount(), 1);
 } finally {
  if (uri === undefined) delete process.env.MONGODB_URI;
  else process.env.MONGODB_URI = uri;
  await mongo.stop();
 }
});

test('new issues are opt-in across projects and independent of assignments', async () => {
 const mongo = await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client = await new MongoClient(mongo.getUri()).connect();
 const before = {...process.env};
 const mail = await mkdtemp(join(tmpdir(), 'pindrop-issues-'));
 Object.assign(process.env,{AUTH_CODE_SECRET:'synthetic-notifications-test-secret-32-bytes', APP_ENV:'development',
  APP_ORIGIN:'https://portal.example.test', NODE_ENV:'development', DEV_FILE_MAIL:'true', DEV_MAIL_DIR:mail,
  PRIVATE_DEV_SETUP:'true', MAILPIT_API_URL:''});
 try {
  const store = new Store(client.db('issue_alerts'));
  await store.init();
  const login = async (email:string) => (await store.consumeLogin(await store.issueLogin(email),'admin@example.test'))!.user;
  const admin = await login('admin@example.test');
  await addTeammate(store,'sam@example.test');
  const sam = await login('sam@example.test');
  const project = await store.createProject(admin,{name:'App'});
  const second = await store.createProject(admin,{name:'Docs'});
  const input = {projectId:String(project._id),title:'Navigation',page:'https://example.test/',environment:'test'};
  const save = (newIssue:string) => store.organizations.saveNotificationSettings(store.organizationId,sam.email,'personal',
   {mention:'inherit',assignment:'off',newIssue});
  const alerts = () => store.listNotifications(sam,new URLSearchParams('filter=newIssue'));
  await store.createReport(admin,input);
  assert.equal((await alerts()).total,0);
  await save('live');
  const report = await store.createReport(admin,input);
  assert.equal((await alerts()).total,1);
  assert.equal(await store.unreadNotificationCount(admin),0);
  await deliverNext(store,new Date());
  const message = JSON.parse(await readFile(join(mail,(await readdir(mail))[0]),'utf8'));
  assert.equal(message.to,sam.email);
  assert.match(message.subject,/New issue/);
  assert.ok(message.text.includes('/issues/'+report._id));
  await store.organizations.saveNotificationSettings(store.organizationId,sam.email,'personal',
   {mention:'inherit',assignment:'hourly',newIssue:'daily'});
  await store.createReport(sam,{...input,projectId:String(second._id)});
  const {key} = await store.createApiKey(admin,{name:'Sync',projectId:input.projectId,scopes:['issues:write','issues:read']});
  const external = {title:'Visitor feedback',assigneeEmails:[sam.email],externalId:'import-1',reporter:{email:'guest@outside.test',name:'Visitor'}};
  const imported=await store.createExternalIssue(key,admin,external);
  assert.equal(imported.created,true);
  assert.equal((await store.createExternalIssue(key,admin,external)).created,false);
  assert.equal((await alerts()).total,3);
  const guestAlert = (await alerts()).notifications.find(item=>item.reportTitle===external.title);
  assert.ok(guestAlert?.actor?.guest);
  assert.ok(!('email' in guestAlert.actor));
  const queue = store.db.collection('notifications');
  const assignments=await queue.find({kind:'assignment',reportId:String(imported.report._id),recipientId:String(sam._id)}).toArray();
  assert.equal(assignments.length,1);
  assert.deepEqual(assignments[0].delivery,{frequency:'hourly',dueAt:emailDueAt('hourly',imported.report.createdAt)});
  assert.equal(await queue.countDocuments({kind:'newIssue','delivery.frequency':'daily'}),2);
  const owner = await login('owner@another.test');
  await approveCreator(store,owner.email);
  const other = store.forOrganization(await store.organizations.create(owner.email,'Second workspace'));
  const otherProject = await other.createProject({...owner,role:'admin'},{name:'Other'});
  await other.createReport(owner,{...input,projectId:String(otherProject._id)});
  assert.equal(await queue.countDocuments({kind:'newIssue'}),3);
  await save('off');
  await store.createReport(admin,input);
  assert.equal((await alerts()).total,3);
  assert.equal(await queue.countDocuments({delivery:{$exists:true}}),0);
  await save('daily');
  await store.setVisitorFeedback(admin,input.projectId,true);
  await store.submitVisitorFeedback(input.projectId,{...input,title:'Visitor note',email:'visitor@outside.test'});
  const visitor=(await alerts()).notifications.find(item=>item.reportTitle==='Visitor note');
  assert.ok(visitor?.actor?.guest && !('email' in visitor.actor));
  assert.equal(await queue.countDocuments({kind:'newIssue',delivery:{$exists:true}}),1);
  await store.organizations.change(store.organizationId,admin.email,sam.email,null);
  assert.equal(await queue.countDocuments({kind:'newIssue',delivery:{$exists:true}}),0);
 } finally {
  process.env=before;
  await client.close();await mongo.stop();await rm(mail,{recursive:true,force:true});
 }
});
