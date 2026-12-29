import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {issueDevice} from '../src/lib/server/extension-api.js';
import {renderComment} from '../src/lib/comment-markdown.js';

const testExtensionId='b'.repeat(32);
const testExtensionOrigin='chrome-extension://'+testExtensionId;
import {addTeammate} from './team-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { spawn } from 'node:child_process';
import { Store } from '../src/lib/server/store.js';

test('notifications track mentions and assignments, skip self-actions and duplicates, enforce isolation, and support filtering and read state', async () => {
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const previousDomains = process.env.ALLOWED_EMAIL_DOMAINS;
 process.env.AUTH_CODE_SECRET = 'synthetic-notifications-test-secret-32-bytes';
 process.env.ALLOWED_EMAIL_DOMAINS = 'example.test';
 try {
  const store = new Store(client.db('notifications_store'));
  await store.init();
  const login = async (email: string) =>
   (await store.consumeLogin(await store.issueLogin(email), 'admin@example.test'))!.user;
  const admin = await login('admin@example.test');
  await addTeammate(store,'sam@example.test');
  await addTeammate(store,'alex@example.test');
  const sam = await store.updateProfile(await login('sam@example.test'), {
   firstName: 'Sam',
   lastName: 'Lee',
   username: 'sam_lee'
  });
  const alex = await store.updateProfile(await login('alex@example.test'), {
   firstName: 'Alex',
   lastName: 'Kim',
   username: 'alex_kim'
  });

  const project = await store.createProject(admin, { name: 'Portal' });
  const report = await store.createReport(admin, {
   projectId: String(project._id),
   title: 'Header overlaps menu',
   description: 'Overlap on tablet width',
   page: 'https://example.test/home',
   environment: 'staging'
  });

  // Self-mention and self-assignment should not create notifications.
  await store.addComment(admin, String(report._id), `Self ping @${admin.username}`);
  await store.updateReport(admin, String(report._id), { assigneeId: String(admin._id) });
  assert.equal(await store.unreadNotificationCount(admin), 0);

  // Mentioning multiple users (and mentioning sam twice) creates 1 notification per recipient.
  await store.addComment(admin, String(report._id), 'Hey @sam_lee and @alex_kim, please check @sam_lee.');
  assert.equal(await store.unreadNotificationCount(sam), 1);
  assert.equal(await store.unreadNotificationCount(alex), 1);

  // Two simultaneous saves of the same assignment create one notification.
  await Promise.all([1, 2].map(() =>
   store.updateReport(admin, String(report._id), { assigneeId: String(sam._id) })
  ));
  assert.equal(await store.unreadNotificationCount(sam), 2);

  // Status-only update and re-saving same assignee do not create duplicate notifications.
  await store.updateReport(admin, String(report._id), { status: 'in_progress' });
  await store.updateReport(admin, String(report._id), { assigneeId: String(sam._id) });
  assert.equal(await store.unreadNotificationCount(sam), 2);

  // Unassigning creates no notification; assigning multiple members notifies only newly added non-actor assignees.
  await store.updateReport(admin, String(report._id), { assigneeId: null });
  assert.equal(await store.unreadNotificationCount(sam), 2);
  await store.updateReport(sam, String(report._id), { assigneeIds: [String(sam._id), String(alex._id)] });
  assert.equal(await store.unreadNotificationCount(sam), 2);
  assert.equal(await store.unreadNotificationCount(alex), 2);
  // Adding admin alongside existing alex only notifies admin (not alex again).
  await store.updateReport(sam, String(report._id), { assigneeIds: [String(alex._id), String(admin._id)] });
  assert.equal(await store.unreadNotificationCount(alex), 2);
  assert.equal(await store.unreadNotificationCount(admin), 1);

  await store.updateReport(sam,String(report._id),{status:'in_progress',assigneeIds:[String(admin._id),String(alex._id)]});
  const {activity}=await store.reportActivity(String(report._id));
  const changes=activity.filter(item=>item.kind);
  assert.deepEqual(changes.map(item=>item.kind),['assignment','assignment','status','assignment','assignment','assignment']);
  assert.deepEqual(changes[0].added,[String(admin._id)]);
  assert.deepEqual(changes[3].removed,[String(sam._id)]);
  assert.deepEqual(changes[5].removed,[String(sam._id)]);
  assert.deepEqual(changes[5].added,[String(admin._id)]);
  assert.equal(changes[5].authorId,String(sam._id));

  // External API issue creation with multiple assignees notifies each assignee once (not on idempotent replay).
  const { key } = await store.createApiKey(admin, {
   name: 'Sync',
   projectId: String(project._id),
   scopes: ['issues:write', 'issues:read']
  });
  const firstExternal = await store.createExternalIssue(
   key,
   admin,
   {
    title: 'Checkout spinner stuck',
    assigneeEmails: [sam.email, alex.email],
    reporter: { email: 'customer@outside.test', name: 'Customer' },
    externalId: 'ext-101'
   }
  );
  assert.equal(firstExternal.created, true);
  assert.deepEqual(firstExternal.report.assigneeIds, [String(sam._id), String(alex._id)]);
  assert.equal(await store.unreadNotificationCount(sam), 3);
  assert.equal(await store.unreadNotificationCount(alex), 3);
  const dupExternal = await store.createExternalIssue(
   key,
   admin,
   {
    title: 'Checkout spinner stuck',
    assigneeEmails: [sam.email, alex.email],
    externalId: 'ext-101'
   }
  );
  assert.equal(dupExternal.created, false);
  const initial=(await store.reportActivity(String(firstExternal.report._id))).activity;
  assert.equal(initial.length,1);
  assert.deepEqual(initial[0].added,firstExternal.report.assigneeIds);
  assert.equal(await store.unreadNotificationCount(sam), 3);
  assert.equal(await store.unreadNotificationCount(alex), 3);

  // Listing and filtering.
  const allSam = await store.listNotifications(sam);
  assert.equal(allSam.total, 3);
  assert.equal(allSam.unreadCount, 3);
  assert.equal(allSam.notifications.length, 3);
  assert.equal(allSam.notifications[0].kind, 'assignment');
  assert.equal(allSam.notifications[0].reportTitle, 'Checkout spinner stuck');
  assert.equal(allSam.notifications[0].actorId,initial[0].authorId);
  assert.equal(allSam.notifications[0].actor?.email,admin.email);
  const beforeSelf=await store.unreadNotificationCount(admin);
  await store.createExternalIssue(key,admin,{title:'Own task',assigneeEmails:[admin.email],reporter:{email:'customer@outside.test'}});
  assert.equal(await store.unreadNotificationCount(admin),beforeSelf);

  const mentionsOnly = await store.listNotifications(sam, new URLSearchParams({ filter: 'mention' }));
  assert.equal(mentionsOnly.total, 1);
  assert.equal(mentionsOnly.notifications[0].kind, 'mention');
  assert.equal(mentionsOnly.notifications[0].reportStatus, 'in_progress');
  assert.equal(mentionsOnly.notifications[0].projectName, 'Portal');

  const assignmentsOnly = await store.listNotifications(sam, new URLSearchParams({ filter: 'assignment' }));
  assert.equal(assignmentsOnly.total, 2);

  // Username update reflects in mention notifications.
  await store.updateProfile(sam, { firstName: 'Sam', lastName: 'Lee', username: 'sam_renamed' });
  const refreshedMention = await store.listNotifications(sam, new URLSearchParams({ filter: 'mention' }));
  assert.equal(
   refreshedMention.notifications[0].mentions?.find((m: any) => m._id === String(sam._id))?.username,
   'sam_renamed'
  );

  // Marking read / unread and recipient isolation.
  const targetId = String(mentionsOnly.notifications[0]._id);
  await assert.rejects(() => store.markNotificationRead(alex, targetId, true), /Notification not found/);
  const markedRead = await store.markNotificationRead(sam, targetId, true);
  assert.ok(markedRead.notification.readAt instanceof Date);
  assert.equal(markedRead.unreadCount, 2);

  const unreadOnly = await store.listNotifications(sam, new URLSearchParams({ filter: 'unread' }));
  assert.equal(unreadOnly.total, 2);

  const markedUnread = await store.markNotificationRead(sam, targetId, false);
  assert.equal(markedUnread.notification.readAt, null);
  assert.equal(markedUnread.unreadCount, 3);

  // Mark all read affects only caller.
  const allRead = await store.markAllNotificationsRead(sam);
  assert.equal(allRead.unreadCount, 0);
  assert.equal(await store.unreadNotificationCount(sam), 0);
  assert.equal(await store.unreadNotificationCount(alex), 3);

  const id=String(report._id);
  const indented=await store.addComment(admin,id,'    @sam_renamed');
  assert.equal(indented.body,'    @sam_renamed');
  assert.equal(indented.mentions.length,0);
  const old=await store.addComment(admin,id,'Hello @sam_renamed');
  await store.updateProfile(sam,{firstName:'Sam',lastName:'Lee',username:'sam_again'});
  const preview=()=>store.previewMentions(admin,id,'Hello @sam_renamed!',String(old._id));
  assert.deepEqual((await preview()).map(p=>p._id),[String(sam._id)]);
  await store.updateProfile(alex,{firstName:'Alex',lastName:'Kim',username:'sam_renamed'});
  const reclaimed=await preview();
  assert.deepEqual((await store.previewMentions(admin,id,'Hello @sam_renamed!')).map(p=>p._id),[String(alex._id)]);
  const historic=(await store.listNotifications(sam)).notifications.find(n=>n.commentId===String(old._id))!;
  const html=renderComment(historic.commentBody!,historic.mentions);
  assert.ok(html.includes('/users/'+sam._id+'">@sam_again</a>'));
  const edited=await store.editComment(admin,id,String(old._id),'Hello @sam_renamed!');
  assert.deepEqual(edited.mentions.map((p:any)=>p._id),[String(sam._id)]);
  assert.deepEqual(reclaimed,edited.mentions);

  await assert.rejects(store.editComment(admin,id,String(old._id),'Stale',0),/Comment changed/);
  // Pause synchronization after an edit has reached Mongo, then let another writer win.
  const other=store.forOrganization(store.organizationId);
  const sync=(store as any).syncCommentNotifications.bind(store);
  const notes=()=>store.db.collection('notifications').find({commentId:String(old._id)}).toArray();
  for(const remove of [false,true]){
   (store as any).syncCommentNotifications=async(...args:any[])=>{
    if(remove)await other.deleteComment(admin,id,String(old._id));
    else await other.editComment(admin,id,String(old._id),'Latest @sam_again');
    await sync(...args);
   };
   await store.editComment(admin,id,String(old._id),'Outdated @sam_renamed');
   assert.deepEqual((await notes()).map(n=>n.commentBody),remove?[]:['Latest @sam_again']);
  }
  (store as any).syncCommentNotifications=sync;
  const accounts=await store.mentionableUsers(String(project._id));
  const handles=accounts.map(p=>p.username!);
  assert.deepEqual(handles,[...handles].sort((a,b)=>a.localeCompare(b,'en')));
  const mixed=await store.addComment(admin,id,'@sam_again please check with @CUSTOMER@outside.test.');
  const mixedId=String(mixed._id);
  const guestId=String(firstExternal.report.reporterId);
  assert.deepEqual(mixed.mentions.map(p=>p._id),[String(sam._id),guestId]);
  const recipients=()=>store.db.collection('notifications').distinct('recipientId',{commentId:mixedId});
  assert.deepEqual(await recipients(),[String(sam._id)]);
  const note=(await store.listNotifications(sam)).notifications.find(n=>n.commentId===mixedId)!;
  assert.ok(renderComment(note.commentBody!,note.mentions).includes('/users/'+guestId+'">@CUSTOMER@outside.test</a>'));
  const guestOnly=await store.editComment(admin,id,mixedId,'Thanks @customer@outside.test!');
  assert.deepEqual(guestOnly.mentions.map((p:any)=>[p._id,p.guest]),[[guestId,true]]);
  assert.deepEqual(await recipients(),[]);
  const resolve=store.mentionableUsers.bind(store);
  store.mentionableUsers=async()=>{throw Error('Unexpected lookup for untagged text');};
  await store.editComment(admin,id,mixedId,'Done');
  const root=await store.addComment(admin,id,'Race');
  // Force deletion after checking the parent but before inserting the reply.

  store.mentionableUsers=async (projectId,emails)=>{
   await other.deleteComment(admin,id,String(root._id));
   return resolve(projectId,emails);
  };
  const reply=await store.addComment(admin,id,'Reply @'+admin.username,{replyToId:String(root._id)});
  store.mentionableUsers=resolve;
  await store.db.collection('comments').insertMany(Array.from({length:301},()=>({
   ...store.scope,reportId:id,createdAt:new Date(Date.now()+1000),body:'Later',mentions:[]
  })));
  const focused=await store.reportActivity(id,0,300,String(reply._id));
  assert.equal(focused.commentOffset,300);
  await store.db.collection('comments').updateOne({_id:reply._id},{$set:{deletedAt:new Date()},$unset:{body:''}});
  const after=(await store.reportActivity(id,300)).activity;
  assert.ok(!after.some(c=>String(c._id)===String(reply._id)||String(c._id)===String(root._id)));
  assert.ok(focused.activity.some(c=>String(c._id)===String(reply._id)));
  assert.ok(focused.activity.some(c=>String(c._id)===String(root._id)&&c.deletedAt&&!c.body));

  // Validation errors.
  await assert.rejects(() => store.listNotifications(sam, new URLSearchParams({ filter: 'invalid' })));
  await assert.rejects(() => store.listNotifications(sam, new URLSearchParams({ offset: '-1' })));
  await assert.rejects(() => store.listNotifications(sam, new URLSearchParams({ limit: '500' })));
 } finally {
  if (previousDomains === undefined) delete process.env.ALLOWED_EMAIL_DOMAINS;
  else process.env.ALLOWED_EMAIL_DOMAINS = previousDomains;
  await client.close();
  await mongo.stop();
 }
});

test('notifications page, header bell, and portal notification API work end to end', async () => {
 const mailDir = await mkdtemp(join(tmpdir(),'pindrop-live-'));
 const origin = 'http://localhost:5189';
 const pepper = 'synthetic-notifications-http-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('notifications_http'));
 await store.init();
 process.env.AUTH_CODE_SECRET = pepper;
 process.env.ALLOWED_EMAIL_DOMAINS = 'example.test';

 const adminAuth = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 await addTeammate(store,'member@example.test');
 const memberAuth = (await store.consumeLogin(await store.issueLogin('member@example.test'), 'admin@example.test'))!;
 const member = await store.updateProfile(memberAuth.user, {
  firstName: 'Jordan',
  lastName: 'Miles',
  username: 'jordan_m'
 });
 const project = await store.createProject(adminAuth.user, { name: 'Marketing site' });
 const report = await store.createReport(adminAuth.user, {
  projectId: String(project._id),
  title: 'Pricing table misaligned',
  page: 'https://site.test/pricing',
  environment: 'production'
 });
 await store.addComment(adminAuth.user, String(report._id), 'Can @jordan_m take a look?');
 await store.updateReport(adminAuth.user, String(report._id), { assigneeId: String(member._id) });

 const device = await issueDevice(store, memberAuth.user, store.organizationId);

 const app = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5189', '--strictPort'],
  {
   env: {
    ...process.env,
    APP_ENV: 'development', PRIVATE_DEV_SETUP: 'true', CHROME_EXTENSION_IDS: testExtensionId,
    NODE_ENV: 'development',
    AUTH_CODE_SECRET: pepper,
    APP_ORIGIN: origin,
    MONGODB_URI: mongo.getUri(),
    MONGODB_DATABASE: 'notifications_http',
    DEV_FILE_MAIL:'true', DEV_MAIL_DIR:mailDir, MAILPIT_API_URL:'',
    ALLOWED_EMAIL_DOMAINS: 'example.test'
   },
   stdio: 'ignore'
  }
 );

 const memberHeaders = { Cookie: 'feedback_session=' + memberAuth.token };
 const adminHeaders = { Cookie: 'feedback_session=' + adminAuth.token };
 const memberMutationHeaders = {
  ...memberHeaders,
  Origin: origin,
  'Content-Type': 'application/json'
 };

 try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
   try {
    ready = (await fetch(origin + '/api/me')).status === 401;
   } catch {}
   if (ready) break;
   await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'dev server did not become ready');

  // Unauthenticated access redirects / returns 401.
  const anonPage = await fetch(origin + '/notifications', { redirect: 'manual' });
  assert.equal(anonPage.status, 303);
  assert.equal(new URL(anonPage.headers.get('location')!, origin).searchParams.get('next'), '/notifications');
  assert.equal((await fetch(origin + '/api/notifications')).status, 401);

  // Extension bearer cannot access portal-only notifications endpoints.
  const deviceHeaders = { Origin: testExtensionOrigin, Authorization: 'Bearer ' + device.token };
  assert.equal((await fetch(origin + '/api/me', { headers: deviceHeaders })).status, 200);
  const guestSearch=await fetch(origin+'/api/reports/'+report._id+'/mentions',{
   method:'POST',headers:{...deviceHeaders,'Content-Type':'application/json'},body:JSON.stringify({query:'',after:''})
  });
  assert.equal(guestSearch.status,200);
  assert.deepEqual((await guestSearch.json()).guests,[]);
  assert.equal(
   (await fetch(origin + '/api/notifications', { headers: deviceHeaders })).status,
   403
  );

  const settings = origin + '/api/notification-settings';
  assert.equal((await fetch(settings, { headers: deviceHeaders })).status,403);
  const save = (scope:string, preferences:unknown, admin=false, organizationId=store.organizationId) =>
   fetch(settings,{method:'PATCH',headers:{...memberMutationHeaders,...(admin?adminHeaders:{})},
    body:JSON.stringify({scope,preferences,organizationId,userId:String(admin?adminAuth.user._id:member._id)})});
  const daily = {mention:'daily',assignment:'daily'};
  const inherit = {mention:'inherit',assignment:'inherit',newIssue:'off'};
  assert.deepEqual(await (await fetch(settings,{headers:memberHeaders})).json(),{defaults:daily,personal:inherit});
  assert.equal((await save('organization',daily)).status,403);
  assert.equal((await save('organization',inherit,true)).status,400);
  assert.equal((await save('personal',{mention:'invalid',assignment:'daily'})).status,400);
  assert.equal((await save('personal',daily,false,'a'.repeat(24))).status,409);
  assert.equal((await save('personal',{...inherit,newIssue:'inherit'})).status,400);
  assert.equal((await save('organization',{...daily,newIssue:'live'},true)).status,400);
  const personal = {mention:'off',assignment:'inherit',newIssue:'hourly'};
  assert.deepEqual(await (await save('personal',personal)).json(),{defaults:daily,personal});
  const defaults = {mention:'live',assignment:'hourly'};
  assert.deepEqual(await (await save('organization',defaults,true)).json(),{defaults,personal:inherit});
  assert.deepEqual(await (await fetch(settings,{headers:memberHeaders})).json(),{defaults,personal});
  assert.deepEqual(await (await save('personal',inherit)).json(),{defaults,personal:inherit});
  assert.deepEqual(await (await save('organization',daily,true)).json(),{defaults:daily,personal:inherit});

  const {members}=await (await fetch(origin+'/api/organizations',{headers:adminHeaders})).json();
  assert.ok(members.length>=2 && members.every((seat:any)=>!('notifications' in seat)));
  assert.equal((await fetch(origin+'/settings/organization',{headers:memberHeaders})).status,403);

  // Header bell renders on /issues with unread count badge.
  const inboxHtml = await (await fetch(origin + '/issues', { headers: memberHeaders })).text();
  assert.ok(inboxHtml.includes('href="/notifications"'));
  assert.ok(inboxHtml.includes('Notifications (2 unread)'));

  // /notifications page renders both mention and assignment notifications.
  const pageResponse = await fetch(origin + '/notifications', { headers: memberHeaders });
  assert.equal(pageResponse.status, 200);
  const pageHtml = await pageResponse.text();
  assert.ok(pageHtml.includes('Pricing table misaligned'));
  assert.ok(pageHtml.includes('mentioned you on'));
  assert.ok(pageHtml.includes('assigned'));
  assert.ok(pageHtml.includes('Can '));

  // API listing, validation, isolation, and read transitions.
  const listRes = await fetch(origin + '/api/notifications', { headers: memberHeaders });
  assert.equal(listRes.status, 200);
  const list = await listRes.json();
  assert.equal(list.unreadCount, 2);
  assert.equal(list.notifications.length, 2);

  assert.ok(list.notifications.every((item:any)=>!('delivery' in item)));
  const firstId = list.notifications[0]._id;
  // Invalid payload rejected.
  const badPatch = await fetch(origin + '/api/notifications/' + firstId, {
   method: 'PATCH',
   headers: memberMutationHeaders,
   body: JSON.stringify({ read: 'yes' })
  });
  assert.equal(badPatch.status, 400);

  // Another user cannot mark member's notification.
  const foreignPatch = await fetch(origin + '/api/notifications/' + firstId, {
   method: 'PATCH',
   headers: { ...adminHeaders, Origin: origin, 'Content-Type': 'application/json' },
   body: JSON.stringify({ read: true })
  });
  assert.equal(foreignPatch.status, 404);

  // Member marks one notification read.
  const okPatch = await fetch(origin + '/api/notifications/' + firstId, {
   method: 'PATCH',
   headers: memberMutationHeaders,
   body: JSON.stringify({ read: true })
  });
  assert.equal(okPatch.status, 200);
  const patched=await okPatch.json();
  assert.equal(patched.unreadCount, 1);
  assert.ok(!('delivery' in patched.notification));

  // Mark all read clears badge.
  const readAllRes = await fetch(origin + '/api/notifications/read-all', {
   method: 'POST',
   headers: memberMutationHeaders,
   body: JSON.stringify({})
  });
  assert.equal(readAllRes.status, 200);
  assert.equal((await readAllRes.json()).unreadCount, 0);

  const afterHtml = await (await fetch(origin + '/issues', { headers: memberHeaders })).text();
  assert.ok(afterHtml.includes('aria-label="Notifications"'));
  assert.ok(!afterHtml.includes('unread)'));

  assert.equal((await save('personal',{mention:'live',assignment:'inherit'})).status,200);
  await store.addComment(adminAuth.user,String(report._id),'A new message for @jordan_m');
  // The running app must deliver a live notification without another HTTP request.
  for(let i=0; i<150 && !(await readdir(mailDir)).length; i++)await new Promise(resolve=>setTimeout(resolve,100));
  const messages=await readdir(mailDir);
  assert.equal(messages.length,1);
  const message=JSON.parse(await readFile(join(mailDir,messages[0]),'utf8'));
  assert.equal(message.to,member.email);
  assert.match(message.subject,/mentioned/);
  assert.ok(message.text.includes('Pricing table misaligned'));
 } finally {
  if (app.exitCode === null) {
   const done = new Promise((resolve) => app.once('exit', resolve));
   app.kill('SIGTERM');
   await done;
  }
  await client.close();
  await rm(mailDir,{recursive:true,force:true});
  await mongo.stop();
 }
});
