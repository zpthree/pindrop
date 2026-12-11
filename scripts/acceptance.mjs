// Isolated HTTP acceptance with real mongod. Never prints links, cookies or tokens.
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {mkdir,readdir,readFile,unlink} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
const origin='http://localhost:5174',extension='chrome-extension://abcdefghijklmnopabcdefghijklmnop';
const database='acceptance_'+randomUUID().replaceAll('-','');
await mkdir('.data/http-acceptance',{recursive:true});
const mongo=await MongoMemoryServer.create({binary:{downloadDir:resolve('.data/mongodb-binaries')},instance:{dbPath:resolve('.data/http-acceptance'),storageEngine:'wiredTiger',ip:'127.0.0.1'}});
const client=await new MongoClient(mongo.getUri()).connect();let app;let appOutput='';let mailFile;let extensionMailFile;
const email='admin@example.test';
function start(){app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--host','127.0.0.1','--port','5174','--strictPort'],{env:{...process.env,AUTH_CODE_SECRET:'synthetic-acceptance-pepper-32-bytes-minimum',APP_ENV:'development',MAILPIT_API_URL:'',NODE_ENV:'development',MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:database,APP_ORIGIN:origin,ALLOWED_EMAIL_DOMAINS:'example.test',EXTENSION_WORKSPACE_EMAILS:'',BOOTSTRAP_ADMIN_EMAIL:email,PRIVATE_DEV_SETUP:'true',DEV_FILE_MAIL:'true',EXTENSION_ORIGINS:extension},stdio:['ignore','pipe','pipe']});app.stdout.on('data',()=>{});app.stderr.on('data',()=>{});}
async function stop(){if(app&&app.exitCode===null){const closed=new Promise(r=>app.once('exit',r));app.kill('SIGTERM');await closed;}}
async function ready(){for(let i=0;i<100;i++){if(app.exitCode!==null)throw new Error('Acceptance app exited before readiness');try{const r=await fetch(origin+'/api/me');if(r.status===401)return;}catch{}await new Promise(r=>setTimeout(r,100));}throw new Error('App readiness timeout');}
let cookie='';
async function request(path,method='GET',body,extra={}){const response=await fetch(origin+'/api/'+path,{method,headers:{Origin:origin,...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...extra},body:body?JSON.stringify(body):undefined});return response;}
async function json(path,method='GET',body,extra={}){const response=await request(path,method,body,extra);assert.ok(response.ok,`${method} ${path} returned ${response.status}`);return response.json();}
try{
 start();await ready();
 assert.equal((await request('me')).status,401);
 assert.equal((await request('auth/request','POST',{email:'user@closed.test'})).status,403);
 assert.equal((await request('auth/request','POST',{email},{Origin:'https://evil.test'})).status,403);
 const before=new Set(await readdir('.private-mail').catch(()=>[]));
 await json('auth/request','POST',{email});
 const files=await readdir('.private-mail');mailFile=files.find(f=>!before.has(f));assert.ok(mailFile);
 const mail=JSON.parse(await readFile('.private-mail/'+mailFile,'utf8'));assert.equal(mail.to,email);
 const token=new URL(mail.link).searchParams.get('login');
 const consumed=await request('auth/consume','POST',{token});assert.equal(consumed.status,200);cookie=consumed.headers.get('set-cookie').split(';')[0];assert.match(consumed.headers.get('set-cookie'),/HttpOnly/i);
 assert.equal((await request('auth/consume','POST',{token})).status,401);
 const me=await json('me');assert.equal(me.user.role,'admin');
 const project=await json('projects','POST',{name:'HTTP acceptance',origins:['https://example.test']});
 const screenshot='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
 const report=await json('reports','POST',{projectId:project._id,title:'HTTP durable feedback',description:'Acceptance',page:'https://example.test/settings?mode=edit#save',environment:'test',pin:{selector:'#save',x:.2,y:.5},viewport:{width:800,height:600},screenshot});
 await json('reports/'+report._id+'/comments','POST',{body:'Reproduced over HTTP'});
 await json('reports/'+report._id,'PATCH',{status:'in_progress',assigneeId:me.user._id});
 await stop();start();await ready();
 assert.equal((await json('me')).user._id,me.user._id);
 const detail=await json('reports/'+report._id);assert.equal(detail.report.status,'in_progress');assert.equal(detail.comments.length,1);
 const filtered=await json('reports?'+new URLSearchParams({projectId:project._id,status:'in_progress',assigneeId:me.user._id,environment:'test',q:'durable',page:'https://example.test/settings?mode=edit#other'}));assert.equal(filtered.length,1);
 const shot=await request('reports/'+report._id+'/screenshot');assert.equal(shot.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await shot.arrayBuffer()),Buffer.from(screenshot.split(',')[1],'base64'));
 // An internal admin has workspace access. Use an external reviewer to exercise project scope.
 const reviewer='reviewer@outside.test';
 const invitation=await json('invitations','POST',{projectId:project._id,rules:[reviewer],hours:24});
 const mailBefore=new Set(await readdir('.private-mail'));
 await json('invitations/'+invitation.url.split('/').pop()+'/request','POST',{email:reviewer});
 extensionMailFile=(await readdir('.private-mail')).find(f=>!mailBefore.has(f));
 const extensionMail=JSON.parse(await readFile('.private-mail/'+extensionMailFile,'utf8'));
 assert.equal(extensionMail.to,reviewer);
 const exchanged=await json('pair/exchange','POST',{email:reviewer,code:extensionMail.code},{Origin:extension});
 const bearer={Origin:extension,Authorization:'Bearer '+exchanged.token};
 assert.equal((await json('reports','GET',undefined,bearer)).length,1);
 const other=await json('projects','POST',{name:'Other project',origins:['https://other.test']});
 assert.equal((await request('reports','POST',{projectId:other._id,title:'Forbidden',page:'https://other.test',environment:'test'},bearer)).status,403);
 assert.equal((await request('reports','GET',undefined,{...bearer,Origin:'https://evil.test'})).status,403);
 await json('devices/'+exchanged.id,'DELETE',{});
 assert.equal((await request('reports','GET',undefined,bearer)).status,401);
 await json('auth/logout','POST',{});assert.equal((await request('me')).status,401);
 console.log('PASS HTTP: login/reuse/domain/CSRF, durable session+report after app restart, combined filters, comment/status/assignee, PNG readback, device scope+CORS+revocation.');
}finally{await stop();await client.db(database).dropDatabase();await client.close();await mongo.stop({doCleanup:false,force:false});if(mailFile)await unlink('.private-mail/'+mailFile);if(extensionMailFile)await unlink('.private-mail/'+extensionMailFile);}
