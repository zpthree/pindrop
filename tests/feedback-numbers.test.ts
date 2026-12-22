import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {Collection,MongoClient,MongoServerError,ObjectId} from 'mongodb';
import {Store,type User} from '../src/lib/server/store.js';

test('feedback numbers survive inserts, sorting, deletions and restarts; concurrent submissions stay unique',async t=>{
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}}),client=await new MongoClient(mongo.getUri()).connect();
 try{
  const db=client.db('numbers'),store=new Store(db);await store.init();
  const user:User={_id:new ObjectId(),email:'admin@example.test',role:'admin'};
  const project=await store.createProject(user,{name:'Review'});
  const input={projectId:String(project._id),page:'https://example.test/a',environment:'production',title:'Feedback'};
  const writes=t.mock.method(Collection.prototype,'updateOne');
  writes.mock.mockImplementationOnce(async()=>{throw new MongoServerError({code:11000,message:'competing counter insert'});});
  const first=await store.createReport(user,input),second=await store.createReport(user,input);
  writes.mock.restore();
  assert.equal(first.feedbackNumber,1);assert.equal(second.feedbackNumber,2);
  const batch=await Promise.all(Array.from({length:12},()=>store.createReport(user,input)));
  assert.deepEqual(batch.map(report=>report.feedbackNumber).sort((a,b)=>a-b),Array.from({length:12},(_,i)=>i+3));
  assert.equal((await store.detail(String(first._id))).report.feedbackNumber,1);
  await db.collection('reports').deleteOne({feedbackNumber:14});await store.init();
  assert.equal((await store.createReport(user,input)).feedbackNumber,15);
  assert.equal((await store.createReport(user,{...input,page:'https://example.test/b'})).feedbackNumber,1);
  const fileId=String(new ObjectId()),page='https://example.test/file';
  await db.collection('reports').insertOne({organizationId:String(new ObjectId()),projectId:input.projectId,
   page,fileFeedback:{fileId},feedbackNumber:90});
  assert.equal(await store['nextFileFeedbackNumber'](input.projectId,fileId,page),1);
  const list=await store.reports(new URLSearchParams({projectId:input.projectId,page:input.page}));assert.equal(list.find(report=>String(report._id)===String(first._id))?.feedbackNumber,1);
  await store.updateReport(user,String(first._id),{feedbackNumber:99,status:'resolved'});assert.equal((await store.detail(String(first._id))).report.feedbackNumber,1);
 }finally{await client.close();await mongo.stop();}
});
test('legacy feedback gets permanent numbers oldest first, once',async()=>{
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}}),client=await new MongoClient(mongo.getUri()).connect();
 try{
  const db=client.db('legacy'),store=new Store(db),projectId=String(new ObjectId()),page='https://example.test/a';
  await db.collection('reports').insertMany([{projectId,page,createdAt:new Date(2000),title:'Second'},{projectId,page,createdAt:new Date(1000),title:'First'}]);
  await store.init();await store.init();
  const reports=await db.collection('reports').find().sort({createdAt:1}).toArray();assert.deepEqual(reports.map(report=>report.feedbackNumber),[1,2]);
 }finally{await client.close();await mongo.stop();}
});
