import {addTeammate} from './team-fixture.js';
Object.assign(process.env,{APP_ENV:'development',NODE_ENV:'development',MAILPIT_API_URL:'',DEV_FILE_MAIL:'true',PRIVATE_DEV_SETUP:'true',AUTH_CODE_SECRET:'synthetic-store-fixture-pepper-32-bytes'});
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {Store} from '../src/lib/server/store.js';
test('real Mongo: scoped revocable devices, reports, combined filters, screenshots, comments/status survive reconnect',async()=>{
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}}); let client=await new MongoClient(mongo.getUri()).connect();
 try {
 let store=new Store(client.db('feedback')); await store.init();
 const admin=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!.user;
 await addTeammate(store,'member@example.test');
 const member=(await store.consumeLogin(await store.issueLogin('member@example.test'),'admin@example.test'))!.user;
 await assert.rejects(()=>store.createProject(member,{name:'No'}));
 const project=await store.createProject(admin,{name:'Website'});
 const invite=await store.createInvitation(admin,{projectId:String(project._id),rules:[admin.email]});
 const challenge=(await store.requestExtensionCode(invite.token,admin.email))!;
 const device=await store.exchangeExtensionCode(admin.email,challenge.code); assert.ok(device); assert.equal(await store.exchangeExtensionCode(admin.email,challenge.code),null);
 assert.equal((await store.device(device!.token))?.projectId,String(project._id));
 const screenshot='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
 const report=await store.createReport(member,{projectId:String(project._id),title:'Button broken',dueDate:'2028-02-29',description:'Cannot save',page:'https://example.test/form?x=1#button',environment:'staging',pin:{selector:'#save',x:.2,y:.8},screenshot,screenshotPin:{x:.75,y:.25},viewport:{width:800,height:600}});
 const inspiration=await store.createReport(member,{projectId:String(project._id),title:'Feature I like',page:'https://inspiration.test/feature#heading',environment:'prod'});
 assert.equal(inspiration.page,'https://inspiration.test/feature');
 await assert.rejects(()=>store.createReport(member,{projectId:String(project._id),title:'Bad',page:'javascript:alert(1)',environment:'prod'}));
 const proofs=await store.createProject(admin,{name:'Proofs'});
 const fileInput={projectId:String(proofs._id),title:'PDF proof',page:'file:///E:/Private/Proof%201.pdf#page=2',environment:'prod',screenshot,pdfPin:{pageNumber:2,x:.2,y:.3,documentId:'a'.repeat(64)}};
 const fileReport=await store.createReport(member,fileInput);
 assert.equal((await store.detail(String(fileReport._id))).report.page,'file:///E:/Private/Proof%201.pdf');
 await store.addComment(member,String(report._id),'Reproduced');
 await store.updateReport(admin,String(report._id),{status:'in_progress',assigneeIds:[String(admin._id),String(member._id),String(admin._id)]});
 await client.close(); client=await new MongoClient(mongo.getUri()).connect();store=new Store(client.db('feedback'));
 const reports=await store.reports(new URLSearchParams(`projectId=${project._id}&status=in_progress&assigneeId=${admin._id}&q=button&environment=staging`));assert.equal(reports.length,1);
 assert.deepEqual(reports[0].assigneeIds,[String(admin._id),String(member._id)]);
 assert.equal(reports[0].assigneeId,String(admin._id));
 assert.equal(reports[0].dueDate,'2028-02-29');
 const issueId=String(report._id);
 for(const dueDate of ['2027-02-29','2029-04-31','2027-11-00','2028-1-02','0000-12-01','2028-03-01T00:00:00Z','',false,123,{}]){
  await assert.rejects(()=>store.updateReport(member,issueId,{dueDate}),/valid due date/);
 }
 assert.equal((await store.report(issueId)).dueDate,'2028-02-29');
 await store.updateReport(member,issueId,{dueDate:'2028-03-01'});
 await store.updateReport(member,issueId,{dueDate:'2028-03-01'});
 await store.updateReport(member,issueId,{dueDate:null});
 assert.equal((await store.report(issueId)).dueDate,null);
 assert.deepEqual((await store.reportActivity(issueId)).activity.filter(item=>item.kind==='due_date').map(item=>[item.from,item.to]),[
  ['2028-02-29','2028-03-01'],['2028-03-01',null]
 ]);
 const memberReports=await store.reports(new URLSearchParams(`projectId=${project._id}&assigneeId=${member._id}`));
 assert.equal(memberReports.length,1);
 assert.equal(String(memberReports[0]._id),String(report._id));
 await assert.rejects(()=>store.updateReport(admin,String(report._id),{assigneeId:String(admin._id),assigneeIds:[String(member._id)]}),/either assigneeIds or assigneeId/);
 await assert.rejects(()=>store.updateReport(admin,String(report._id),{assigneeIds:['0'.repeat(24)]}),/Unknown assignee/);
 await assert.rejects(()=>store.updateReport(admin,String(report._id),{assigneeIds:Array.from({length:21},()=>String(admin._id))}),/up to 20 assignees/);
 // Legacy report with only assigneeId migrates cleanly on init().
 const legacyInsert=await store.db.collection('reports').insertOne({...store.scope,projectId:String(project._id),page:'https://example.test/legacy',title:'Legacy single assignee',environment:'staging',status:'open',assigneeId:String(member._id),reporterId:String(admin._id),createdAt:new Date(),updatedAt:new Date(),hasScreenshot:false});
 await store.init();
 const legacyDetail=await store.detail(String(legacyInsert.insertedId));
 assert.deepEqual(legacyDetail.report.assigneeIds,[String(member._id)]);
 assert.equal(legacyDetail.report.assigneeId,String(member._id));
 await store.db.collection('reports').deleteOne({_id:legacyInsert.insertedId});
 const resolved=await store.createReport(member,{projectId:String(project._id),title:'Already fixed',page:'https://example.test/fixed',environment:'staging'});
 await store.updateReport(admin,String(resolved._id),{status:'resolved'});
 const unresolved=await store.reports(new URLSearchParams(`projectId=${project._id}&status=unresolved`));
 assert.ok(unresolved.some(r=>String(r._id)===String(report._id)));
 assert.ok(!unresolved.some(r=>String(r._id)===String(resolved._id)));
 const allReports=await store.reports(new URLSearchParams(`projectId=${project._id}&status=all`));
 assert.ok(allReports.some(r=>String(r._id)===String(resolved._id)));
 assert.equal(await store.reportCount(),4);
 assert.equal(await store.openReportCount(),3);
 assert.equal(await store.openReportCount(new URLSearchParams('status=all')),3);
 assert.equal(await store.openReportCount(new URLSearchParams('status=resolved')),0);
 assert.equal(await store.openReportCount(new URLSearchParams(`projectId=${project._id}`)),2);
 assert.equal(await store.openReportCount(new URLSearchParams(`projectId=${project._id}&status=all`)),2);
 assert.equal(await store.openReportCount(new URLSearchParams(`projectId=${project._id}&status=in_progress`)),1);
 assert.equal(await store.openReportCount(new URLSearchParams(`projectId=${project._id}&status=open`)),1);
 assert.equal(await store.openReportCount(new URLSearchParams(`assigneeId=${member._id}`)),1);
 assert.equal(await store.openReportCount(new URLSearchParams('q=button')),1);
 assert.equal(await store.openReportCount(new URLSearchParams('q=already')),0);
 assert.equal(await store.openReportCount(new URLSearchParams(`projectId=${proofs._id}`)),1);
 await assert.rejects(()=>store.openReportCount(new URLSearchParams('status=invalid')),{status:400});
 await store.db.collection('reports').deleteOne({_id:resolved._id});
 const detail=await store.detail(String(report._id));assert.equal(detail.comments.length,1);assert.equal(detail.report.reporterId,String(member._id));
 assert.deepEqual(detail.report.screenshotPin,{x:.75,y:.25});
 const originalScreenshot=(await store.screenshot(String(report._id)))!.bytes;assert.equal(originalScreenshot.length,68);
 await assert.rejects(()=>store.updateReport(admin,String(report._id),{screenshotPin:{x:.1,y:.9}}),/set when the issue is created/);
 assert.deepEqual((await store.detail(String(report._id))).report.screenshotPin,{x:.75,y:.25});
 assert.deepEqual((await store.screenshot(String(report._id)))!.bytes,originalScreenshot,'rejected pin edits preserve image bytes');
 for(const screenshotPin of [{x:-.1,y:.5},{x:.2,y:1.1},{x:NaN,y:.5},{x:'0.2',y:.5},null])await assert.rejects(()=>store.updateReport(admin,String(report._id),{screenshotPin}));
 await assert.rejects(()=>store.createReport(member,{projectId:String(project._id),title:'Missing screenshot',page:'https://example.test',environment:'staging',screenshotPin:{x:.2,y:.3}}));

 const pdfPin={x:.3,y:.7,width:.2,height:.1,pageNumber:2,documentId:'a'.repeat(64)};
 const pdf=await store.createReport(member,{projectId:String(project._id),title:'PDF issue',page:'file:///D:/Shared/Book.pdf',environment:'staging',pdfPin,screenshot});
 assert.deepEqual((await store.detail(String(pdf._id))).report.pdfPin,pdfPin);
 assert.deepEqual((await store.detail(String(pdf._id))).report.screenshotPin,{x:.3,y:.7,width:.2,height:.1});
 await assert.rejects(()=>store.updateReport(admin,String(pdf._id),{pdfPin:{...pdfPin,pageNumber:3}}),/set when the issue is created/);
 await assert.rejects(()=>store.createReport(member,{projectId:String(project._id),title:'Bad PDF',page:'file:///D:/Shared/Book.pdf',environment:'staging',pdfPin}),/screenshot/);

 await assert.rejects(()=>store.updateReport(admin,String(report._id),{}),/Provide a status, due date, proof, assignees/);
 const toggledReport=await store.updateReport(admin,String(report._id),{description:'- [x] Verified checkout\n- [ ] Follow up'});
 assert.equal(toggledReport.description,'- [x] Verified checkout\n- [ ] Follow up');
 assert.equal((await store.detail(String(report._id))).report.description,'- [x] Verified checkout\n- [ ] Follow up');
 await assert.rejects(()=>store.updateReport(admin,String(report._id),{description:'x'.repeat(10001)}),{status:400});
 const reportId=String(report._id);
 await store.db.collection('comments').insertMany(Array.from({length:300},(_,i)=>({
  ...store.scope,reportId,authorId:String(member._id),body:'Older comment '+i,createdAt:new Date(0)
 })));
 const latest=await store.addComment(member,reportId,'Latest reply');
 const thread=await store.detail(reportId);
 assert.equal(thread.comments.length,300);
 assert.equal(thread.hasOlderComments,true);
 const older=await store.reportComments(reportId,thread.commentLimit);
 assert.equal(older.comments.length,2);
 assert.equal(older.hasOlderComments,false);
 assert.equal(older.comments[0].body,'Older comment 0');
 await assert.rejects(()=>store.reportComments(reportId,-1),/Invalid comment offset/);
 assert.equal(thread.comments.at(-1)?.body,latest.body);
 assert.equal(thread.report.updatedAt.getTime(),latest.createdAt.getTime());
 const fixtures=Array.from({length:205},(_,i)=>({...store.scope,projectId:String(project._id),page:'https://example.test/page-'+i,title:'Fixture '+i,environment:i%2?'production':'staging',createdAt:new Date()}));
 await store.db.collection('reports').insertMany([...fixtures,{...fixtures[0],page:'https://example.test.evil.test/page'},{...fixtures[0],page:'http://localhost:3000/page'},{...fixtures[0],projectId:'other-project'}]);
 const siteParams=new URLSearchParams({projectId:String(project._id),origin:'https://example.test'});
 const first=await store.reports(siteParams);siteParams.set('offset','200');const second=await store.reports(siteParams);
 assert.equal(first.length,200);assert.equal(second.length,6);assert.equal(new Set([...first,...second].map(r=>String(r._id))).size,206);
 assert.ok([...first,...second].every(r=>new URL(r.page).origin==='https://example.test'));
 await assert.rejects(()=>store.reports(new URLSearchParams('offset=-1')));
 await store.revoke(admin,device!.id);assert.equal(await store.device(device!.token),null);
 }finally{await client.close();await mongo.stop();}
});
