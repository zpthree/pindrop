import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient, ObjectId} from 'mongodb';
import {allowDeviceRoute} from '../src/lib/server/extension-api.js';
import {Store, uploadPageUrl, type User} from '../src/lib/server/store.js';

const screenshot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=';
const progress = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGP4/x8AAwAB//wl3FEAAAAASUVORK5CYII=';

test('the extension can submit a screenshot without gaining access to image downloads', () => {
 const path = 'reports/' + new ObjectId() + '/screenshot';
 allowDeviceRoute('POST',path);
 for (const method of ['GET','PATCH','DELETE']) assert.throws(() => allowDeviceRoute(method,path), {status:403});
});

test('a different proof revision supplies the screenshot without moving the thread or copying its pin', async () => {
 const mongo = await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const store = new Store(client.db('file_screenshots'));
  await store.init();
  const admin:User = {_id:new ObjectId(), email:'admin@example.test', role:'admin'};
  const member:User = {_id:new ObjectId(), email:'member@example.test', role:'member'};
  const projectId = String((await store.createProject(admin,{name:'Posters'}))._id);
  const upload = async (name:string) => String((await store.db.collection('uploads').insertOne({
   ...store.scope, projectId, name, type:'application/pdf', createdBy:String(admin._id), createdAt:new Date()
  })).insertedId);
  const [first,second,third,unrelated] = await Promise.all(['First','Second','Third','Other'].map(name=>upload(name+'.pdf')));
  const pages = [first,unrelated].map(uploadPageUrl);
  const proofId = String((await store.createProof(admin,{projectId,pages}))._id);
  const otherProofId = String((await store.createProof(admin,{projectId,pages}))._id);
  const pin = {x:.25,y:.4,width:.1,height:.2};
  const original = await store.createReport(admin,{
   projectId,proofId,title:'Update dates',screenshot,
   fileFeedback:{source:'upload',fileId:first,pin:{...pin,pageNumber:2}}
  });
  const id = String(original._id);
  await store.addProofFileRevision(admin,proofId,{currentFileId:first,fileId:second,source:'upload'});
  await store.addProofFileRevision(admin,proofId,{currentFileId:second,fileId:third,source:'upload'});
  const screenshotSource = {proofId,fileId:third,pageNumber:42};
  const update = {screenshot:progress,screenshotSource};
  for (const fields of [{fileId:unrelated},{proofId:otherProofId},{pageNumber:0},{pageNumber:1.5},{pageNumber:undefined}]) {
   await assert.rejects(store.updateScreenshot(member,id,{...update,screenshotSource:{...screenshotSource,...fields}},'files'), {status:400});
  }
  await assert.rejects(store.updateScreenshot({...member,guest:true},id,update,'files'), {status:403});
  await assert.rejects(store.updateScreenshot(member,id,update,'extension'), {status:403});
  const saved = await store.updateScreenshot(member,id,{
   ...update,screenshotPin:pin,screenshotSource:{...screenshotSource,revisionNumber:99}
  },'files');
  assert.equal(saved.version,2);
  assert.deepEqual(saved.screenshotSource,{fileId:third,revisionNumber:3,pageNumber:42});
  assert.equal(saved.screenshotPin,null);
  const report = await store.report(id);
  assert.deepEqual(report.fileFeedback,original.fileFeedback);
  assert.equal(report.page,original.page);
  assert.equal(report.proofId,proofId);
  assert.deepEqual((await store.screenshot(id))?.bytes,Buffer.from(progress.split(',')[1],'base64'));
  const undo = {undoVersion:saved.version};
  await assert.rejects(store.updateScreenshot(admin,id,undo,'files'), {status:409});
  const restored = await store.updateScreenshot(member,id,undo,'files');
  assert.deepEqual(restored.screenshotPin,pin);
  assert.equal(restored.screenshotSource,undefined);
  assert.deepEqual((await store.screenshot(id))?.bytes,Buffer.from(screenshot.split(',')[1],'base64'));
  await assert.rejects(store.updateScreenshot(member,id,undo,'files'), {status:409});
  const history = await store.screenshotHistory(await store.report(id));
  assert.deepEqual(history.map(shot=>shot.version),[3,2,1]);
  assert.deepEqual(history[1].screenshotSource,saved.screenshotSource);
  assert.equal(history[1].screenshotPin,null);
  assert.deepEqual(history[2].screenshotPin,pin);
 } finally {
  await client.close();
  await mongo.stop();
 }
});

test('overlapping updates preserve every screenshot with its own author, viewport and pin', async () => {
 const mongo = await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client = await new MongoClient(mongo.getUri()).connect();
 try {
  const store = new Store(client.db('screenshots'));
  await store.init();
  const admin:User = {_id:new ObjectId(), email:'admin@example.test', role:'admin'};
  const member:User = {_id:new ObjectId(), email:'member@example.test', role:'member'};
  const project = await store.createProject(admin, {name:'Proofs'});
  const web = await store.createReport(admin, {
   projectId:String(project._id), title:'Pinned page', page:'https://example.test', environment:'test', pin:{selector:'#hero',x:.3,y:.5}
  });
  const webId = String(web._id);
  const viewport = {width:640, height:640, scrollX:0, scrollY:120};
  const capture = {screenshot, viewport, screenshotPin:{x:.3,y:.45}};
  const first = await store.updateScreenshot(member,webId,capture,'extension');
  assert.equal(first.version,1);
  assert.deepEqual(first.viewport,viewport);
  for (const invalid of [
   {screenshot}, {...capture, screenshotPin:undefined},
   {...capture, viewport:undefined},
   {...capture, viewport:{...viewport,width:0}},
   {...capture, viewport:{...viewport,scrollY:NaN}}
  ]) await assert.rejects(store.updateScreenshot(member,webId,invalid,'extension'), {status:400});
  await store.setVisitorFeedback(admin,String(project._id),true);
  const widget = {...capture,widgetPage:web.page,projectId:web.projectId,viewport:{width:1440,height:900,scrollX:0,scrollY:0}};
  await assert.rejects(store.updateScreenshot(member,webId,{...widget,projectId:'other'},'widget'),{status:403});
  assert.equal((await store.updateScreenshot(member,webId,widget,'widget')).version,2);
  const portrait = {...capture,viewport:{width:768,height:1024}};
  await store.updateScreenshot(member,webId,portrait,'extension');
  const versions = await store.screenshotHistory(await store.report(webId));
  assert.deepEqual(versions.map(shot=>shot.viewport),[portrait.viewport,widget.viewport,viewport]);

  const pdfPin = {x:.1, y:.4, pageNumber:1, documentId:'a'.repeat(64)};
  const report = await store.createReport(admin, {
   projectId:String(project._id), title:'Proof', page:'file:///proof.pdf', environment:'test', screenshot, pdfPin
  });
  const id = String(report._id);
  assert.equal(report.screenshotVersion, undefined, 'original embedded PNG has no version fields');
  for (const input of [{}, {screenshot, screenshotPin:{x:2, y:0}}, {screenshot, viewport:{width:0, height:40}},
   {screenshot:'data:image/png;base64,'+Buffer.concat([Buffer.from(screenshot.split(',')[1],'base64')],2*1024*1024+1).toString('base64')}]) {
   await assert.rejects(store.updateScreenshot(member,id,input,'extension'), {status:400});
  }
  await assert.rejects(store.updateScreenshot({...member,guest:true},id,{screenshot},'extension'), {status:403});
  assert.equal((await store.reportActivity(id)).activity.length, 0);

  const captures = [
   {user:member, input:{screenshot:progress, screenshotPin:{x:.2, y:.4}, viewport:{width:800, height:600}}},
   {user:admin, input:{screenshot}},
   {user:member, input:{screenshot:progress, screenshotPin:{x:.5, y:.6}, viewport:{width:900, height:500}}}
  ];
  const saved = await Promise.all(captures.map(({user,input}) => store.updateScreenshot(user,id,input,'extension')));
  const latest = await store.report(id);
  const history = await store.screenshotHistory(latest);
  assert.deepEqual(history.map(item=>item.version), [4,3,2,1]);
  assert.deepEqual(latest.pdfPin, pdfPin);
  assert.deepEqual(history[3].screenshotPin, {x:.1, y:.4});
  assert.equal(history[3].authorId, String(admin._id));
  assert.equal('screenshot' in latest, false);
  for (const [i, {version}] of saved.entries()) {
   const {user,input} = captures[i];
   const shot = history.find(item => item.version === version)!;
   assert.equal(shot.authorId, String(user._id));
   assert.deepEqual(shot.screenshotPin, input.screenshotPin ?? null);
   assert.deepEqual(shot.viewport, input.viewport ?? null);
   assert.deepEqual((await store.screenshot(id,version))?.bytes, Buffer.from(input.screenshot.split(',')[1],'base64'));
  }
  assert.equal((await store.reportActivity(id)).activity.length, 3);
  assert.deepEqual(latest.screenshotPin, history[0].screenshotPin);
  assert.deepEqual(latest.viewport, history[0].viewport);
  assert.deepEqual(latest.updatedAt, history[0].createdAt);
 } finally {
  await client.close();
  await mongo.stop();
 }
});
