// Isolated HTTP acceptance with real mongod. Never prints links, cookies or tokens.
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {tmpdir} from 'node:os';
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
const origin='http://localhost:5174';
const {key}=JSON.parse(await readFile('extension/public/manifest.json','utf8'));
const id=createHash('sha256').update(Buffer.from(key,'base64')).digest('hex').slice(0,32);
const extension='chrome-extension://'+id.replace(/[0-9a-f]/g,c=>String.fromCharCode(97+parseInt(c,16)));
const database='acceptance_'+randomUUID().replaceAll('-','');
const mailDir=await mkdtemp(resolve(tmpdir(),'pindrop-http-'));
const mongo=await MongoMemoryServer.create({binary:{downloadDir:resolve('.data/mongodb-binaries')},instance:{storageEngine:'wiredTiger',ip:'127.0.0.1'}});
const client=await new MongoClient(mongo.getUri()).connect();let app;
const email='admin@example.test';
function start(privateDev='true'){app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5174','--strictPort'],{env:{...process.env,AUTH_CODE_SECRET:'synthetic-acceptance-pepper-32-bytes-minimum',APP_ENV:'development',MAILPIT_API_URL:'',NODE_ENV:'development',MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:database,APP_ORIGIN:origin,BOOTSTRAP_ADMIN_EMAIL:email,PRIVATE_DEV_SETUP:privateDev,DEV_FILE_MAIL:'true',DEV_MAIL_DIR:mailDir},stdio:['ignore','pipe','pipe']});app.stdout.on('data',()=>{});app.stderr.on('data',()=>{});}
async function stop(){if(app&&app.exitCode===null){const closed=new Promise(r=>app.once('exit',r));app.kill('SIGTERM');await closed;}}
async function ready(){for(let i=0;i<100;i++){if(app.exitCode!==null)throw new Error('Acceptance app exited before readiness');try{const r=await fetch(origin+'/api/me');if(r.status===401)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('App readiness timeout');}
let cookie='';
async function request(path,method='GET',body,extra={}){const response=await fetch(origin+'/api/'+path,{method,headers:{Origin:origin,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...extra},body:body?JSON.stringify(body):undefined});return response;}
async function json(path,method='GET',body,extra={}){const response=await request(path,method,body,extra);assert.ok(response.ok,`${method} ${path} returned ${response.status}`);return response.json();}
try{
 start();await ready();
 assert.equal((await request('me')).status,401);
 assert.equal((await request('auth/request','POST',{email:'user@closed.test'})).status,200);
 assert.equal((await request('auth/request','POST',{email},{Origin:'https://evil.test'})).status,403);
 const before=new Set(await readdir(mailDir).catch(()=>[]));
 await json('auth/request','POST',{email});
 const files=await readdir(mailDir);const mailFile=files.find(f=>!before.has(f));assert.ok(mailFile);
 const mail=JSON.parse(await readFile(mailDir+'/'+mailFile,'utf8'));assert.equal(mail.to,email);
 const token=new URL(mail.link).searchParams.get('login');
 const consumed=await request('auth/consume','POST',{token});assert.equal(consumed.status,200);cookie=consumed.headers.get('set-cookie').split(';')[0];assert.match(consumed.headers.get('set-cookie'),/HttpOnly/i);
 assert.equal((await request('auth/consume','POST',{token})).status,401);
 const me=await json('me');assert.equal(me.user.role,'admin');
 const project=await json('projects','POST',{name:'HTTP acceptance'});
 const screenshot='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=';
 const replacement='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGP4/x8AAwAB//wl3FEAAAAASUVORK5CYII=';
 const report=await json('reports','POST',{projectId:project._id,title:'HTTP durable feedback',description:'Acceptance',page:'https://example.test/settings?mode=edit#save',environment:'test',pin:{selector:'#save',x:.2,y:.5},viewport:{width:800,height:600},screenshotPin:{x:.6,y:.4},screenshot});
 await json('reports/'+report._id+'/comments','POST',{body:'Reproduced over HTTP'});
 await json('reports/'+report._id,'PATCH',{status:'in_progress',assigneeId:me.user._id});
 const shotPath='reports/'+report._id+'/screenshot';
 const update={screenshot:replacement,widgetPage:report.page,projectId:project._id,screenshotPin:{x:.61,y:.4},viewport:{width:1920,height:1080,scrollX:0,scrollY:300}};
 assert.equal((await request(shotPath,'POST',update)).status,404);
 await json('projects/'+project._id,'PATCH',{visitorFeedback:true});
 assert.equal((await request(shotPath,'POST',{screenshot:replacement})).status,403);
 assert.equal((await request(shotPath,'POST',{...update,widgetPage:report.page+'x'})).status,403);
 assert.equal((await request(shotPath,'POST',{...update,screenshot:'data:image/png;base64,YWJj'})).status,400);
 assert.equal((await request(shotPath,'POST',{...update,viewport:{width:0,height:600}})).status,400);
 const updated=await request(shotPath,'POST',update);
 assert.equal(updated.status,201);
 assert.equal((await updated.json()).version,2);
 await stop();start('false');await ready();
 assert.equal((await json('me')).user._id,me.user._id);
 const detail=await json('reports/'+report._id);assert.equal(detail.report.status,'in_progress');assert.equal(detail.comments.length,1);
 const filtered=await json('reports?'+new URLSearchParams({projectId:project._id,status:'in_progress',assigneeId:me.user._id,environment:'test',q:'durable',page:'https://example.test/settings?mode=edit#other'}));assert.equal(filtered.length,1);
 const {screenshots,activity}=await json('reports/'+report._id+'?activity=1');
 assert.deepEqual(screenshots.map(item=>item.version),[2,1]);
 assert.ok(screenshots.every(item=>!('screenshot' in item)&&!('bytes' in item)));
 assert.equal(screenshots[0].authorId,me.user._id);
 assert.deepEqual(screenshots[0].screenshotPin,update.screenshotPin);
 assert.deepEqual(screenshots[0].viewport,update.viewport);
 assert.equal(screenshots[1].createdAt,report.createdAt);
 assert.deepEqual(screenshots[1].screenshotPin,report.screenshotPin);
 assert.deepEqual(screenshots[1].viewport,report.viewport);
 assert.deepEqual(activity.filter(item=>item.kind==='screenshot').map(item=>item.version),[2]);
 for(const [suffix,expected] of [['',replacement],['?version=2',replacement],['?version=1',screenshot]]){
  const shot=await request(shotPath+suffix);
  assert.equal(shot.headers.get('content-type'),'image/png');
  assert.deepEqual(Buffer.from(await shot.arrayBuffer()),Buffer.from(expected.split(',')[1],'base64'));
 }
 assert.equal((await request(shotPath+'?version=3')).status,404);
 assert.equal((await request(shotPath+'?version=0')).status,400);
 assert.equal((await request('extension/sign-in','POST',{projectId:project._id})).status,404);
 assert.equal((await request('reports','GET',undefined,{Origin:extension,Authorization:'Bearer '+'a'.repeat(43)})).status,403);
 await json('auth/logout','POST',{});assert.equal((await request('me')).status,401);
 assert.equal((await request(shotPath,'POST',{screenshot})).status,401);
 console.log('PASS HTTP: login/reuse/domain/CSRF, durable session+report after app restart, combined filters, comment/status/assignee, PNG history and readback, disabled device access.');
}finally{await stop();await client.db(database).dropDatabase();await client.close();await mongo.stop();await rm(mailDir,{recursive:true,force:true});}
