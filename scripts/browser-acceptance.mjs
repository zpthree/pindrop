// Real headed Chromium + unpacked MV3 + isolated real Mongo. No credentials logged.
import assert from 'node:assert/strict';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {mkdir,readdir,readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH?pathToFileURL(process.env.PLAYWRIGHT_PATH).href:'playwright');
const extensionDist=process.env.EXTENSION_DIST?resolve(process.env.EXTENSION_DIST):'';
const portalOnly=process.env.PORTAL_ONLY==='true'||!extensionDist;
const out=resolve('.data/browser-acceptance');await mkdir(out+'/screenshots',{recursive:true});
const origin='http://localhost:5175',fixtureOrigin='http://localhost:5176';
const database='browser_qa_'+randomUUID().replaceAll('-','');
const log={started:new Date().toISOString(),browser:'',database,scenarios:[],records:[],consoleErrors:[],cleanup:{}};
async function checkpoint(name,status,details={}){log.scenarios.push({name,status,...details});await writeFile(out+'/run.json',JSON.stringify(log,null,2));console.log(status.toUpperCase()+': '+name);}
const mailDir=await mkdtemp(join(tmpdir(),'pindrop-browser-mail-'));
let browser,mongo,client,app,fixture,profile,worker;let phase='setup';
async function shot(page,name){await page.screenshot({path:out+'/screenshots/'+name+'.png',fullPage:true,timeout:15000});}
async function wait(fn){for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,100));}throw Error('Bounded condition timeout');}
try{
 profile=await mkdtemp(join(tmpdir(),'field-notes-browser-qa-'));
 browser=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:false,args:portalOnly?['--no-sandbox']:['--no-sandbox','--disable-extensions-except='+extensionDist,'--load-extension='+extensionDist],viewport:{width:1440,height:1000}});
 let extensionId='abcdefghijklmnopabcdefghijklmnop';
 if(!portalOnly){worker=browser.serviceWorkers()[0]||await browser.waitForEvent('serviceworker',{timeout:15000});extensionId=new URL(worker.url()).hostname;await checkpoint('Unpacked built MV3 service worker loads','passed',{extensionId});}
 log.browser=browser.browser()?.version()||'Chromium';
 mongo=await MongoMemoryServer.create({binary:{downloadDir:resolve('.data/mongodb-binaries')},instance:{ip:'127.0.0.1'}});client=await new MongoClient(mongo.getUri()).connect();
 app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5175','--strictPort'],{env:{...process.env,AUTH_CODE_SECRET:'synthetic-acceptance-pepper-32-bytes-minimum',APP_ENV:'development',MAILPIT_API_URL:'',NODE_ENV:'development',MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:database,APP_ORIGIN:origin,BOOTSTRAP_ADMIN_EMAIL:'admin@example.test',PRIVATE_DEV_SETUP:'true',CHROME_EXTENSION_IDS:portalOnly?'':extensionId,DEV_FILE_MAIL:'true',DEV_MAIL_DIR:mailDir},stdio:'ignore'});
 await wait(async()=>{try{return (await fetch(origin+'/api/me')).status===401}catch{return false}});
 fixture=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><title>Synthetic QA fixture</title></head><body style="font:20px system-ui;padding:60px;background:#edf4ef"><h1>Private synthetic test page</h1><button id="save" style="padding:25px;margin:40px">Save synthetic settings</button><p>No customer data.</p></body></html>')});await new Promise(r=>fixture.listen(5176,'127.0.0.1',r));
 const page=browser.pages()[0];page.on('pageerror',e=>log.consoleErrors.push({surface:'portal',message:e.message.replace(/login=[^\s]+/g,'login=[REDACTED]')}));
 browser.setDefaultTimeout(15000);
 const button=name=>page.getByRole('button',{name,exact:true});
 const email='admin@example.test';
 async function requestMail(email='admin@example.test'){
  await page.goto(origin+'/login',{waitUntil:'networkidle'});
  const before=new Set(await readdir(mailDir).catch(()=>[]));
  await page.getByLabel('Email address').fill(email);
  await button('Send sign-in code').click();
  await page.getByLabel('Email code').waitFor();
  for(const file of await readdir(mailDir)){
   if(before.has(file))continue;
   const mail=JSON.parse(await readFile(mailDir+'/'+file,'utf8'));
   if(mail.to===email){return mail;}
  }
  throw Error('Local sign-in mail missing');
 }
 phase='Portal magic link and fresh code sign-in';
 const issuesHeading=page.getByRole('heading',{name:'Issues',exact:true});
 await page.goto((await requestMail()).link);
 await issuesHeading.waitFor();
 await browser.clearCookies();
 const mail=await requestMail();
 await page.getByLabel('Email code').fill(mail.code);
 await button('Sign in').click();
 await issuesHeading.waitFor();
 await checkpoint(phase,'passed');
 phase='Issue creation, due dates, agent instructions, comments and responsive layout';
 await page.goto(origin+'/projects',{waitUntil:'networkidle'});
 await button('New project').click();
 await page.getByLabel('Project name').fill('Browser QA synthetic');
 await button('Create project').click();
 await page.getByText('Browser QA synthetic',{exact:true}).first().waitFor();
 await page.goto(origin+'/issues',{waitUntil:'networkidle'});
 await page.getByRole('banner').getByRole('button',{name:'New issue'}).click();
 const dialog=page.getByRole('dialog',{name:'New issue'});
 await dialog.getByLabel('Title',{exact:true}).fill('Browser QA report');
 await dialog.getByLabel('Page or file URL').fill(fixtureOrigin+'/settings');
 await dialog.getByLabel('Due date (optional)').fill('2028-02-29');
 await button('Create issue').click();
 await page.waitForURL(/\/issues\/[a-f0-9]{24}/);
 const dueDate=page.getByLabel('Due date',{exact:true});
 assert.equal(await dueDate.inputValue(),'2028-02-29');
 await dueDate.fill('2028-03-01');
 await page.locator('.change time[datetime="2028-03-01"]').waitFor();
 await page.reload({waitUntil:'networkidle'});
 assert.equal(await dueDate.inputValue(),'2028-03-01');
 await dueDate.fill('');
 await page.getByText(/Cleared the due date of/).waitFor();
 await browser.grantPermissions(['clipboard-read','clipboard-write'],{origin});
 await button('Copy agent instructions').click();
 await page.getByText('Instructions copied.').waitFor();
 const prompt=await page.evaluate(()=>navigator.clipboard.readText());
 assert.ok(prompt.includes(page.url())&&prompt.includes('get_issue_screenshot')&&prompt.includes('get_issue'));
 assert.ok(!prompt.includes('Browser QA report'));
 await button('Preview instructions').click();
 const preview=page.getByLabel('Agent instructions',{exact:true});
 assert.equal(await preview.inputValue(),prompt);
 await button('Hide instructions').click();
 await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true}));
 await button('Copy agent instructions').click();
 await preview.waitFor();
 assert.ok(await preview.evaluate(el=>el.selectionStart===0&&el.selectionEnd===el.value.length));
 await page.evaluate(()=>delete navigator.clipboard);
 await button('Hide instructions').click();
 await page.getByLabel('Add a comment').fill('**Browser QA comment**');
 await button('Comment').click();
 await page.locator('#conversation strong').filter({hasText:'Browser QA comment'}).waitFor();
 await page.reload();
 await page.locator('#conversation strong').filter({hasText:'Browser QA comment'}).waitFor();
 for(const width of [1440,1000,700,390]){
  await page.setViewportSize({width,height:900});
  await page.evaluate(async()=>{await document.fonts.ready;window.scrollTo(0,0);});
  if(width<=900){
   const controls=await page.getByRole('complementary',{name:'Issue properties'}).boundingBox();
   const activity=await page.locator('#conversation').boundingBox();
   assert.ok(controls.y+controls.height<=activity.y,'Issue controls precede activity on mobile');
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow at '+width);
  await shot(page,'detail-'+width);
 }
 await checkpoint(phase,'passed');
 if(!portalOnly){
  phase='Unpacked extension Settings sign-in';
  const settings=await browser.newPage();
  await settings.goto('chrome-extension://'+extensionId+'/settings.html');
  const opened=browser.waitForEvent('page');
  await settings.getByRole('button',{name:'Sign in',exact:true}).click();
  const approval=await opened;
  await approval.getByText(email,{exact:true}).waitFor();
  const original=await browser.cookies(origin);
  const request=await browser.request.post(origin+'/api/access-requests',{headers:{Origin:origin},data:{email:'other@example.test'}});
  assert.ok(request.ok());
  const {requests}=await (await browser.request.get(origin+'/api/access-requests')).json();
  const pending=requests.find(item=>item.email==='other@example.test');
  const approved=await browser.request.patch(origin+'/api/access-requests/'+pending._id,{headers:{Origin:origin},data:{decision:'approve'}});
  assert.ok(approved.ok());
  await browser.clearCookies();
  const other=await requestMail('other@example.test');
  await page.getByLabel('Email code').fill(other.code);
  await button('Sign in').click();
  await page.getByLabel('Organization name').fill('Other workspace');
  await button('Create organization').click();
  await page.waitForURL(origin+'/projects');
  await approval.getByRole('button',{name:'Connect extension'}).click();
  await approval.getByText(/Could not complete sign-in/).waitFor();
  assert.equal(await client.db(database).collection('devices').countDocuments(),0);
  await checkpoint('Stale extension confirmation after switching workspaces rejected','passed');
  await browser.clearCookies();
  await browser.addCookies(original);
  await page.goto(origin+'/issues',{waitUntil:'networkidle'});
  await approval.reload();
  await approval.getByText(email,{exact:true}).waitFor();
  await approval.getByRole('button',{name:'Connect extension'}).click();
  const logout=settings.getByRole('button',{name:'Sign out',exact:true});
  await logout.waitFor();
  await checkpoint(phase,'passed');
  phase='Real keyboard shortcut, injected pin composer and screenshot persistence';
  const target=await browser.newPage();
  await target.goto(fixtureOrigin+'/settings');
  await target.bringToFront();
  // Force Chrome's native PNG over the server limit without changing the anchor.
  await target.evaluate(()=>{
   const canvas=document.createElement('canvas');
   canvas.width=innerWidth;canvas.height=innerHeight;
   canvas.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:-1';
   const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(innerWidth,innerHeight);
   for(let i=0;i<pixels.data.length;i+=4){
    const n=Math.floor(Math.random()*16777216);
    pixels.data[i]=n&255;pixels.data[i+1]=(n>>8)&255;pixels.data[i+2]=n>>16;pixels.data[i+3]=255;
   }
   ctx.putImageData(pixels,0,0);document.body.append(canvas);
  });
  assert.ok((await target.screenshot()).length>2*1024*1024);
  const shortcut=()=>new Promise((resolve,reject)=>{
   const keys=spawn('xdotool',['key','ctrl+shift+y']);
   keys.once('error',reject);
   keys.once('exit',code=>code?reject(Error('Could not press shortcut')):resolve());
  });
  await shortcut();
  await target.locator('#fieldnote-extension').waitFor();
  const cdp=await browser.newCDPSession(target);
  await cdp.send('DOM.enable');
  async function shadow(expression){
   const {root}=await cdp.send('DOM.getDocument',{depth:-1,pierce:true});
   const find=node=>node.attributes?.includes('fieldnote-extension')?node:(node.children||[]).map(find).find(Boolean);
   const host=find(root);
   if(!host?.shadowRoots?.length)return null;
   const {object}=await cdp.send('DOM.resolveNode',{backendNodeId:host.shadowRoots[0].backendNodeId});
   const result=await cdp.send('Runtime.callFunctionOn',{objectId:object.objectId,functionDeclaration:'function(){return ('+expression+');}',returnByValue:true});
   return result.result.value;
  }
  await wait(async()=>{await target.mouse.move(50,50);return shadow("!!this.querySelector('.cursor-pin')");});
  await target.locator('#save').click();
  await wait(()=>shadow("!!this.querySelector('.composer')"));
  await target.keyboard.type('Unpacked extension capture');
  await shortcut();
  await target.waitForFunction(()=>document.hasFocus());
  await wait(()=>shadow("this.activeElement?.tagName==='INPUT'"));
  assert.equal(await shadow("this.activeElement.value"),'Unpacked extension capture');
  await shadow("[...this.querySelectorAll('button')].find(b=>b.textContent==='Capture & submit').click()");
  let captured;
  await wait(async()=>{
   captured=await page.evaluate(async()=>(await (await fetch('/api/reports')).json()).find(r=>r.title==='Unpacked extension capture'));
   return !!captured;
  });
  assert.equal(captured.pin.selector,'#save');
  const png=await page.request.get(origin+'/api/reports/'+captured._id+'/screenshot');
  assert.equal(png.headers()['content-type'],'image/png');
  const bytes=await png.body();
  assert.ok(bytes.length>1000&&bytes.length<=2*1024*1024);
  await target.evaluate(()=>document.querySelector('canvas').remove());
  await worker.evaluate(async url=>{
   const tab=(await chrome.tabs.query({})).find(tab=>tab.url===url);
   await chrome.tabs.sendMessage(tab.id,{type:'toggle-toolbar'},{frameId:0});
  },target.url());
  await wait(()=>shadow("!!this.querySelector('.pindrop-toolbar') && !!this.querySelector('button.pin')"));
  await shot(target,'extension-capture');
  // Recapture on a differently sized display after a layout change.
  await target.setViewportSize({width:1120,height:800});
  await target.locator('#save').evaluate(button=>button.style.marginLeft='160px');
  await shadow("this.querySelector('button.pin').click()");
  await wait(()=>shadow("!!this.querySelector('.screenshot-action button')"));
  await shadow("this.querySelector('.screenshot-action button').click()");
  await wait(()=>shadow("!!this.querySelector('.screenshot-action .notice, .screenshot-action .error')"));
  assert.equal(await shadow("this.querySelector('.screenshot-action .error')?.textContent ?? ''"),'');
  const reportPath=origin+'/api/reports/'+captured._id;
  const {screenshots}=await (await page.request.get(reportPath+'?activity=1')).json();
  assert.deepEqual(screenshots.map(shot=>shot.version),[2,1]);
  assert.equal(screenshots[0].viewport.width,1120);
  assert.equal(screenshots[0].viewport.height,800);
  assert.deepEqual(screenshots[1].viewport,captured.viewport);
  assert.ok(screenshots[0].screenshotPin.x>screenshots[1].screenshotPin.x);
  assert.deepEqual(await (await page.request.get(reportPath+'/screenshot?version=1')).body(),bytes);
  assert.notDeepEqual(await (await page.request.get(reportPath+'/screenshot')).body(),bytes);
  await logout.click();
  await settings.getByRole('button',{name:'Sign in',exact:true}).waitFor();
  await checkpoint(phase,'passed');
 }
 assert.deepEqual(log.consoleErrors,[]);
}catch(e){process.exitCode=1;await checkpoint(phase,'blocked',{classification:'Requires bounded classification; see error',error:String(e.message).slice(0,700).replace(/login=[^\s]+/g,'login=[REDACTED]')});}
finally{
 if(browser)await browser.close();log.cleanup.browserClosed=true;
 if(app&&app.exitCode===null){const done=new Promise(r=>app.once('exit',r));app.kill('SIGTERM');await done;}log.cleanup.appStopped=true;
 if(fixture)await new Promise(r=>fixture.close(r));log.cleanup.fixtureStopped=true;
 if(client){await client.db(database).dropDatabase();log.cleanup.databaseDropped=(await client.db().admin().listDatabases({nameOnly:true})).databases.every(d=>d.name!==database);await client.close();}
 if(mongo){await mongo.stop();log.cleanup.mongoStopped=true;}
 await rm(mailDir,{recursive:true,force:true});log.cleanup.ownMailDeleted=true;if(profile)await rm(profile,{recursive:true,force:true});log.cleanup.profileDeleted=true;
 log.finished=new Date().toISOString();await writeFile(out+'/run.json',JSON.stringify(log,null,2));
 const report='# Bounded real-browser acceptance\n\n'+log.scenarios.map(s=>'- **'+s.status.toUpperCase()+'** '+s.name+' — '+JSON.stringify(Object.fromEntries(Object.entries(s).filter(([k])=>!['name','status'].includes(k))))).join('\n')+'\n\n## Scope and evidence\nReal headed Chromium, isolated real mongod; extension scope is recorded per scenario, synthetic admin@example.test and other@example.test, local private file mail. No external email or production mutation. Portal 5175 and fixture 5176 only; intended preview 5173 untouched. Screenshots: `.data/browser-acceptance/screenshots/`. Raw structured evidence: `.data/browser-acceptance/run.json`. No auth links, cookies, pairing codes, tokens, browser profiles, traces or HARs retained.\n\n## Cleanup\n'+JSON.stringify(log.cleanup,null,2)+'\n\n## Browser exceptions\n'+JSON.stringify(log.consoleErrors,null,2)+'\n\n## Reproduce\nInstall Playwright (`playwright`) and its Chromium dependencies (optionally set `PLAYWRIGHT_PATH` to a custom Playwright entry module). From repository root run `xvfb-run -a node scripts/browser-acceptance.mjs` for bounded portal checks, or set `EXTENSION_DIST=/path/to/extension/dist` (built for `http://localhost:5175` with `xdotool` installed) to include extension checks. Ports 5175 and 5176 must be free.\n';await writeFile(out+'/report.md',report);console.log('REPORT '+out+'/report.md');
}
