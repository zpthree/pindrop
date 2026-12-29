import {hash} from '../src/lib/server/store.js';
import {runInNewContext} from 'node:vm';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {spawn} from 'node:child_process';
import {readdir,readFile,mkdtemp,rm} from 'node:fs/promises';
const origin='http://localhost:5177',portalOrigin='https://portal.example.test';
const testExtensionId='b'.repeat(32),testExtensionOrigin='chrome-extension://'+testExtensionId;
test('real Mongo API: generic code errors, private delivery, cookies, domain and persistent limits',async()=>{
 const mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 const client=await new MongoClient(mongo.getUri()).connect();const db=client.db('auth_api');
 const mailDir=await mkdtemp(join(tmpdir(),'pindrop-auth-'));
 const app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5177','--strictPort'],{env:{...process.env,APP_ENV:'development',NODE_ENV:'development',MAILPIT_API_URL:'',DEV_FILE_MAIL:'true',DEV_MAIL_DIR:mailDir,PRIVATE_DEV_SETUP:'true',CHROME_EXTENSION_IDS:testExtensionId,AUTH_CODE_SECRET:'synthetic-api-test-only-pepper-32-bytes',APP_ORIGIN:portalOrigin,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'auth_api',ALLOWED_EMAIL_DOMAINS:'example.test',BOOTSTRAP_ADMIN_EMAIL:'admin@example.test',ACCESS_REQUEST_EMAIL:'intake@example.test'},stdio:'ignore'});
 async function post(path:string,body:any,source=portalOrigin){return fetch(origin+'/api/'+path,{method:'POST',headers:{Origin:source,'Content-Type':'application/json'},body:JSON.stringify(body)});}
 async function delivery(email:string,next?:string){const before=new Set(await readdir(mailDir).catch(()=>[]));const r=await post('auth/request',{email,next});assert.equal(r.status,200);assert.deepEqual(await r.json(),{ok:true});const file=(await readdir(mailDir)).find(f=>!before.has(f))!;assert.ok(file);return JSON.parse(await readFile(mailDir+'/'+file,'utf8'));}
 try{
  let ready=false;for(let i=0;i<150;i++){try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}if(ready)break;await new Promise(r=>setTimeout(r,100));}assert.ok(ready,'isolated app ready');
  const tooLarge=async(response:Response)=>{
   assert.equal(response.status,413);
   assert.equal(response.headers.get('connection'),'close');
   await response.text();
  };
  for(const path of ['auth/request','access-requests'])await tooLarge(await post(path,{pad:'x'.repeat(65536)}));
  await tooLarge(await post('nonexistent',{pad:'x'.repeat(256*1024)}));
  const chunked:RequestInit & {duplex:'half'}={
   method:'POST',headers:{Origin:portalOrigin,'Content-Type':'application/json'},duplex:'half',
   body:new ReadableStream({start(controller){controller.enqueue(new Uint8Array(65537));controller.close();}})
  };
  await tooLarge(await fetch(origin+'/api/auth/code',chunked));
  assert.equal((await post('reports',{pad:'x'.repeat(300000)})).status,401);
  const existingMail=new Set(await readdir(mailDir).catch(()=>[]));
  const access=await post('access-requests',{email:'visitor@example.test',to:'other@example.test'});
  assert.equal(access.status,200);
  assert.deepEqual(await access.json(),{ok:true});
  const message=(await readdir(mailDir)).find(file=>!existingMail.has(file))!;
  const request=JSON.parse(await readFile(mailDir+'/'+message,'utf8'));
  assert.equal(request.to,'intake@example.test');
  assert.match(request.text,/visitor@example\.test/);
  const bad=await post('auth/code',{email:'unknown@example.test',code:'000000'});assert.equal(bad.status,401);assert.equal((await bad.json()).code,'INVALID_LOGIN');
  for(const body of [{email:'other@example.test',code:'000000'},{email:'bad',code:'abc'},{email:'x@closed.test',code:'123456'}]){const r=await post('auth/code',body);assert.equal(r.status,401);assert.deepEqual(await r.json(),{error:'Invalid or expired sign-in credentials',code:'INVALID_LOGIN'});}
  assert.equal((await post('auth/code',{email:'x@example.test',code:'123456'},'https://evil.test')).status,403);
  const denied=await post('auth/request',{email:'x@closed.test'});
  assert.equal(denied.status,200);
  assert.deepEqual(await denied.json(),{ok:true});
  assert.equal(await db.collection('links').countDocuments({email:'x@closed.test'}),0);
  const formPost=(email:string)=>fetch(origin+'/request-access',{
   method:'POST',headers:{Origin:portalOrigin,Accept:'text/html'},body:new URLSearchParams({email})
  });
  const submitted=await formPost(' Visitor@example.test ');
  assert.equal(submitted.status,200);
  assert.match(await submitted.text(),/Request received/);
  assert.equal((await formPost('invalid')).status,400);
  assert.equal((await post('access-requests',{email:'visitor@example.test'})).status,429);
  for(let i=0;i<3;i++)assert.equal((await post('auth/request',{email:'limited@closed.test'})).status,200);
  assert.equal((await post('auth/request',{email:'limited@closed.test'})).status,429);
  const mail=await delivery(' ADMIN@example.test ');assert.ok(/^\d{6}$/.test(mail.code));assert.equal(mail.to,'admin@example.test');
  assert.ok(mail.html.includes('href="'+mail.link+'"') && mail.html.includes('>'+mail.code+'<'));
  assert.ok(mail.html.includes('src="'+portalOrigin+'/email/pindrop.png"') && mail.html.includes('src="'+portalOrigin+'/email/landscape.png"') && !mail.html.includes('src="cid:') && !mail.html.includes('data:image/png;base64,'));
  const response=await post('auth/code',{email:'ADMIN@example.test',code:mail.code});assert.equal(response.status,200);
  const payload=await response.json();assert.equal(payload.user.role,'admin');assert.ok(!('token'in payload)&&!('code'in payload));
  const cookie=response.headers.get('set-cookie')||'';assert.ok(/HttpOnly/i.test(cookie)&&/SameSite=Lax/i.test(cookie)&&/Path=\//i.test(cookie)&&/; Secure/i.test(cookie));
  const token=new URL(mail.link).searchParams.get('login');const reuse=await post('auth/consume',{token});assert.equal(reuse.status,401);assert.equal((await reuse.json()).code,'INVALID_LOGIN');
  // A valid portal session cannot create device codes or issue old sign-in links.
  const sessionCookie=cookie.split(';')[0];
  const before=new Set(await readdir(mailDir));
  for(const path of ['extension/sign-in','invitations','invitations/'+'a'.repeat(43)+'/request','pair/request','pair/exchange']){
   const response=await fetch(origin+'/api/'+path,{method:'POST',headers:{Origin:portalOrigin,Cookie:sessionCookie,'Content-Type':'application/json'},body:'{}'});
   assert.equal(response.status,404,path);
  }
  assert.equal((await readdir(mailDir)).length,before.size);
  // Configured Chrome extensions can call the API with bearer auth, without ever accepting portal cookies.
  const other='chrome-extension://'+'a'.repeat(32);
  for(const path of ['me','projects']){
   const preflight=(Origin:string)=>fetch(origin+'/api/'+path,{method:'OPTIONS',headers:{Origin,
    'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization,x-fieldnote-extension'}});
   const allowed=await preflight(testExtensionOrigin);
   assert.equal(allowed.status,204);
   assert.equal(allowed.headers.get('access-control-allow-origin'),testExtensionOrigin);
   assert.equal(allowed.headers.get('access-control-allow-credentials'),null);
   assert.match(allowed.headers.get('access-control-allow-headers')!,/Authorization.*X-Fieldnote-Extension/i);
   const blocked=await preflight(other);
   assert.equal(blocked.status,403);assert.equal(blocked.headers.get('access-control-allow-origin'),null);
   assert.equal((await fetch(origin+'/api/'+path,{headers:{Origin:testExtensionOrigin,Cookie:sessionCookie}})).status,401);
  }
  assert.equal((await post('pair/exchange',{},testExtensionOrigin)).status,403);
  for(const header of ['Origin','X-Fieldnote-Extension']){
   const request=await fetch(origin+'/api/me',{headers:{Cookie:sessionCookie,Authorization:'Bearer '+'a'.repeat(43),[header]:testExtensionOrigin}});
   assert.equal(request.status,401);
   assert.equal(request.headers.get('access-control-allow-origin'),testExtensionOrigin);
  }
  const project=await fetch(origin+'/api/projects',{method:'POST',headers:{Origin:portalOrigin,Cookie:sessionCookie,'Content-Type':'application/json'},body:JSON.stringify({name:'Preview'})});
  assert.equal(project.status,201);
  const callback='/auth/extension-callback?state='+'a'.repeat(64);
  const extensionMail=await delivery('admin@example.test',callback);
  assert.equal(new URL(extensionMail.link).searchParams.has('next'),false);
  assert.ok(!extensionMail.text.includes('extension-callback'));
  const login=await fetch(origin+callback,{redirect:'manual'});
  assert.equal(login.status,303);
  assert.equal(login.headers.get('location'),'/login?next='+encodeURIComponent(callback));
  const web={Cookie:sessionCookie,Origin:portalOrigin,'Content-Type':'application/json'};
  const binding={userId:payload.user._id,organizationId:(await (await fetch(origin+'/api/me',{headers:web})).json()).organization.id};
  const members=origin+'/api/organizations/'+binding.organizationId+'/members';
  const revoked='revoked@example.test';
  const changeInvite=(method:string)=>fetch(members,{method,headers:web,body:JSON.stringify({email:revoked,role:'member'})});
  assert.equal((await changeInvite('POST')).status,201);
  const revokedToken=new URL((await delivery(revoked)).link).searchParams.get('login');
  assert.equal((await changeInvite('DELETE')).status,200);
  const sessionCount=await db.collection('sessions').countDocuments();
  const rejected=await post('auth/consume',{token:revokedToken});
  assert.equal(rejected.status,403);
  assert.equal(rejected.headers.get('set-cookie'),null);
  assert.equal(await db.collection('users').countDocuments({email:revoked}),0);
  assert.equal(await db.collection('sessions').countDocuments(),sessionCount);
  assert.equal((await post('auth/consume',{token:revokedToken})).status,401);
  const mint=(headers:Record<string,string>=web,body= binding)=>fetch(origin+callback,{method:'POST',headers,body:JSON.stringify(body)});
  assert.equal((await fetch(origin+callback+'&extra=1',{headers:web})).status,400);
  assert.equal((await mint({...web,Origin:'https://evil.test'})).status,403);
  assert.equal((await mint({...web,Cookie:''})).status,401);
  const page=await fetch(origin+callback,{headers:web});
  assert.equal(page.status,200);
  const html=await page.text();
  assert.match(html,/class="wordmark".*pindrop/s);
  assert.match(html,/class="mountain-landscape"/);
  assert.match(html,/Connect extension/);
  assert.match(html,/admin\\u0040example\.test/);
  assert.ok(!html.includes('admin@example.test'));
  const script=[...html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)].at(-1)![1];
  for(const event of ['timeout','pagehide','beforeunload']){
   const handlers=new Map<string,()=>void>();
   const button={} as {onclick:()=>Promise<void>};
   const status={textContent:''};
   const location={pathname:'/auth/extension-callback',search:callback.slice(callback.indexOf('?')),hash:'',
    replace(hash:string){this.hash=hash;}};
   runInNewContext(script,{
    document:{getElementById:()=>({}),querySelector:(selector:string)=>selector==='button'?button:status},
    fetch:async()=>Response.json({token:'sensitive',user:'test'}),URLSearchParams,location,
    history:{replaceState:(_:unknown,_title:string,url:string)=>{
     assert.equal(url,callback);
     assert.equal(status.textContent,'Finishing handoff…');
     location.hash='';
    }},
    addEventListener:(name:string,fn:()=>void)=>handlers.set(name,fn),
    removeEventListener:(name:string)=>handlers.delete(name),
    setTimeout:(fn:()=>void,ms:number)=>{assert.equal(ms,1500);handlers.set('timeout',fn);}
   });
   await button.onclick();
   assert.match(location.hash,/^#token=sensitive/);
   assert.equal(status.textContent,'Finishing handoff…');
   handlers.get(event)!();
   assert.equal(location.hash,'');
   assert.equal(status.textContent,'You can close this tab.');
  }
  assert.match(page.headers.get('content-security-policy')!,/default-src 'none'/);
  assert.equal(page.headers.get('referrer-policy'),'no-referrer');
  assert.match(page.headers.get('cache-control')!,/no-store/);
  await tooLarge(await mint(web,{...binding,userId:'x'.repeat(4096)}));
  assert.equal((await mint(web,{...binding,userId:'bad'})).status,409);
  assert.equal((await mint(web,{...binding,organizationId:'bad'})).status,409);
  assert.equal(await db.collection('devices').countDocuments(),0);
  const issued=await mint();assert.equal(issued.status,200);
  const device=await issued.json();assert.equal(device.user,payload.user._id);
  assert.match(device.token,/^[A-Za-z0-9_-]{43}$/);
  assert.ok(!sessionCookie.includes(device.token));
  const otherDevice=await (await mint()).json();
  assert.notEqual(otherDevice.token,device.token);
  const deviceGet=(path:string,header='Origin',token=device.token)=>fetch(origin+'/api/'+path,{headers:{[header]:testExtensionOrigin,Authorization:'Bearer '+token}});
  assert.equal((await (await deviceGet('me')).json()).user.email,'admin@example.test');
  const projects=await (await deviceGet('projects','X-Fieldnote-Extension')).json();
  assert.equal(projects.length,1);assert.equal(projects[0]._id,(await project.json())._id);
  assert.equal((await deviceGet('api-keys')).status,403);
  assert.equal((await deviceGet('organizations')).status,403);
  const logout=await fetch(origin+'/api/auth/logout',{method:'POST',headers:{...web,Origin:testExtensionOrigin,Authorization:'Bearer '+device.token},body:'{}'});
  assert.equal(logout.status,200);
  assert.equal(logout.headers.get('set-cookie'),null);
  assert.equal((await deviceGet('projects')).status,401);
  assert.equal((await deviceGet('me','Origin',otherDevice.token)).status,200);
  assert.equal((await fetch(origin+'/api/me',{headers:web})).status,200);
  const lost=await (await mint()).json();
  const devices=await (await fetch(origin+'/api/devices',{headers:web})).json();
  assert.equal(devices.length,2);
  assert.deepEqual(Object.keys(devices[0]).sort(),['_id','createdAt','email','expiresAt','kind','userId']);
  const lostId=(await db.collection('devices').findOne({hash:hash(lost.token)}))!._id;
  assert.ok(devices.some((item:any)=>item._id===String(lostId)));
  const revokeDevice=(headers:Record<string,string>)=>fetch(origin+'/api/devices/'+lostId,{method:'DELETE',headers,body:'{}'});
  assert.equal((await deviceGet('devices','Origin',lost.token)).status,403);
  assert.equal((await revokeDevice({...web,Origin:testExtensionOrigin,Authorization:'Bearer '+lost.token})).status,403);
  assert.equal((await revokeDevice(web)).status,200);
  assert.equal((await deviceGet('me','Origin',lost.token)).status,401);
  // Missing, invalid and revoked device credentials share the logout budget.
  await db.collection('rates').deleteMany({});
  assert.equal((await fetch(origin+'/api/me',{headers:{Origin:testExtensionOrigin}})).status,401);
  for(let i=0;i<28;i++)assert.equal((await deviceGet('me','X-Fieldnote-Extension','b'.repeat(43))).status,401);
  assert.equal((await deviceGet('me','Origin',otherDevice.token)).status,200);
  assert.equal((await post('auth/logout',{},testExtensionOrigin)).status,401);
  assert.equal((await deviceGet('me','Origin',otherDevice.token)).status,429);
  const blockedLogout=await fetch(origin+'/api/auth/logout',{method:'POST',headers:{...web,Origin:testExtensionOrigin,Authorization:'Bearer '+otherDevice.token},body:'{}'});
  assert.equal(blockedLogout.status,429);
  await db.collection('rates').deleteMany({});
  assert.equal((await deviceGet('me','Origin',otherDevice.token)).status,200);
  await db.collection('sessions').updateMany({},{$set:{expiresAt:new Date(0)}});
  assert.equal((await fetch(origin+'/api/me',{headers:web})).status,401);
  await db.collection('devices').updateMany({},{$set:{expiresAt:new Date(0)}});
  assert.equal((await deviceGet('me','Origin',otherDevice.token)).status,401);
  await db.collection('rates').deleteMany({});
  for(let i=0;i<10;i++)assert.equal((await post('auth/code',{email:'missing@example.test',code:'000000'})).status,401);
  assert.equal((await post('auth/code',{email:' MISSING@example.test ',code:'000000'})).status,429);
  await db.collection('rates').deleteMany({});
  for(let i=0;i<30;i++)assert.equal((await post('auth/code',{email:`missing${i}@example.test`,code:'000000'})).status,401);
  assert.equal((await post('auth/code',{email:'fresh@example.test',code:'000000'})).status,429);
 }finally{if(app.exitCode===null){const done=new Promise(r=>app.once('exit',r));app.kill('SIGTERM');await done;}await rm(mailDir,{recursive:true,force:true});await client.close();await mongo.stop();}
});
