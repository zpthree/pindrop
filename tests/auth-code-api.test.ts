import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {spawn} from 'node:child_process';
import {readdir,readFile,unlink} from 'node:fs/promises';
const origin='http://localhost:5177',portalOrigin='https://portal.example.test';
test('real Mongo API: generic code errors, private delivery, cookies, domain and persistent limits',async()=>{
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect();const db=client.db('auth_api');
 const files:string[]=[];
 const app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--host','127.0.0.1','--port','5177','--strictPort'],{env:{...process.env,APP_ENV:'development',NODE_ENV:'development',MAILPIT_API_URL:'',DEV_FILE_MAIL:'true',PRIVATE_DEV_SETUP:'true',AUTH_CODE_SECRET:'synthetic-api-test-only-pepper-32-bytes',APP_ORIGIN:portalOrigin,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'auth_api',ALLOWED_EMAIL_DOMAINS:'example.test',BOOTSTRAP_ADMIN_EMAIL:'admin@example.test'},stdio:'ignore'});
 async function post(path:string,body:any,source=portalOrigin){return fetch(origin+'/api/'+path,{method:'POST',headers:{Origin:source,'Content-Type':'application/json'},body:JSON.stringify(body)});}
 async function delivery(email:string){const before=new Set(await readdir('.private-mail').catch(()=>[]));const r=await post('auth/request',{email});assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true});const file=(await readdir('.private-mail')).find(f=>!before.has(f))!;assert.ok(file);files.push(file);return JSON.parse(await readFile('.private-mail/'+file,'utf8'));}
 try{
  let ready=false;for(let i=0;i<150;i++){try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,100));}assert.ok(ready,'isolated app ready');
  const bad=await post('auth/code',{email:'unknown@example.test',code:'000000'});assert.equal(bad.status,401);assert.equal((await bad.json()).code,'INVALID_LOGIN');
  for(const body of [{email:'other@example.test',code:'000000'},{email:'bad',code:'abc'},{email:'x@closed.test',code:'123456'}]){const r=await post('auth/code',body);assert.equal(r.status,401);assert.deepEqual(await r.json(),{error:'Invalid or expired sign-in credentials',code:'INVALID_LOGIN'});}
  assert.equal((await post('auth/code',{email:'x@example.test',code:'123456'},'https://evil.test')).status,403);
  assert.equal((await post('auth/request',{email:'x@closed.test'})).status,403);
  const mail=await delivery(' ADMIN@example.test ');assert.ok(/^\d{6}$/.test(mail.code));assert.equal(mail.to,'admin@example.test');
  const response=await post('auth/code',{email:'ADMIN@example.test',code:mail.code});assert.equal(response.status,200);
  const payload=await response.json();assert.equal(payload.user.role,'admin');assert.ok(!('token'in payload)&&!('code'in payload));
  const cookie=response.headers.get('set-cookie')||'';assert.ok(/HttpOnly/i.test(cookie)&&/SameSite=Lax/i.test(cookie)&&/Path=\//i.test(cookie)&&/; Secure/i.test(cookie));
  const token=new URL(mail.link).searchParams.get('login');const reuse=await post('auth/consume',{token});assert.equal(reuse.status,401);assert.equal((await reuse.json()).code,'INVALID_LOGIN');
  // Invitation links are public; issuing them requires an admin portal session.
  const sessionCookie=cookie.split(';')[0];
  async function adminPost(path:string,body:any){return fetch(origin+'/api/'+path,{method:'POST',headers:{Origin:portalOrigin,Cookie:sessionCookie,'Content-Type':'application/json'},body:JSON.stringify(body)});}
  assert.equal((await post('invitations',{projectId:'000000000000000000000000',rules:['guest@outside.test']})).status,401);
  const project=await (await adminPost('projects',{name:'Invitation test',origins:['https://website.test']})).json();
  const invitationResponse=await adminPost('invitations',{projectId:project._id,rules:['guest@outside.test'],hours:24});assert.equal(invitationResponse.status,201);
  const invitation=await invitationResponse.json();const inviteToken=invitation.url.split('/').pop();
  const landing=await fetch(origin+'/join/'+inviteToken);assert.equal(landing.status,200);const html=await landing.text();assert.ok(html.includes('Invitation test')&&html.includes('Download Field Notes'));assert.ok(!html.includes('guest@outside.test'));
  const before=new Set(await readdir('.private-mail'));
  assert.equal((await post('invitations/'+inviteToken+'/request',{email:'blocked@outside.test'})).status,200);
  assert.equal((await readdir('.private-mail')).length,before.size);
  assert.equal((await post('invitations/'+inviteToken+'/request',{email:'guest@outside.test'})).status,200);
  const extensionMail=(await readdir('.private-mail')).find(f=>!before.has(f))!;files.push(extensionMail);
  const delivered=JSON.parse(await readFile('.private-mail/'+extensionMail,'utf8'));assert.match(delivered.code,/^\d{8}$/);assert.ok(!delivered.link);
  const {bundledExtensionOrigin}=await import('../src/lib/server/bundled-extension.js');
  const exchange=await post('pair/exchange',{email:'guest@outside.test',code:delivered.code},bundledExtensionOrigin);assert.equal(exchange.status,200);const device=await exchange.json();
  const deviceHeaders={Origin:bundledExtensionOrigin,Authorization:'Bearer '+device.token};
  const deviceMe=await fetch(origin+'/api/me',{headers:deviceHeaders});assert.equal(deviceMe.status,200);assert.equal((await deviceMe.json()).user.email,'guest@outside.test');
  assert.equal((await fetch(origin+'/api/users',{headers:deviceHeaders})).status,403);
  assert.equal((await post('pair/exchange',{email:'guest@outside.test',code:delivered.code},bundledExtensionOrigin)).status,401);
  const invitations=await (await fetch(origin+'/api/invitations',{headers:{Cookie:sessionCookie}})).json();
  assert.ok(!('hash'in invitations[0]));
  const revoked=await fetch(origin+'/api/invitations/'+invitations[0]._id,{method:'DELETE',headers:{Cookie:sessionCookie,Origin:portalOrigin,'Content-Type':'application/json'},body:'{}'});assert.equal(revoked.status,200);
  assert.equal((await fetch(origin+'/api/me',{headers:deviceHeaders})).status,401);assert.equal((await fetch(origin+'/join/'+inviteToken)).status,410);
  await db.collection('rates').deleteMany({});
  for(let i=0;i<10;i++)assert.equal((await post('auth/code',{email:'missing@example.test',code:'000000'})).status,401);
  assert.equal((await post('auth/code',{email:' MISSING@example.test ',code:'000000'})).status,429);
  await db.collection('rates').deleteMany({});
  for(let i=0;i<30;i++)assert.equal((await post('auth/code',{email:`missing${i}@example.test`,code:'000000'})).status,401);
  assert.equal((await post('auth/code',{email:'fresh@example.test',code:'000000'})).status,429);
 }finally{if(app.exitCode===null){const done=new Promise(r=>app.once('exit',r));app.kill('SIGTERM');await done;}for(const file of files)await unlink('.private-mail/'+file);await client.close();await mongo.stop();}
});
