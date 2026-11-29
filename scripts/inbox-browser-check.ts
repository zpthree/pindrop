import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {spawn} from 'node:child_process';
import {Store} from '../src/lib/server/store.js';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH?pathToFileURL(process.env.PLAYWRIGHT_PATH).href:'playwright');
process.env.AUTH_CODE_SECRET='synthetic-inbox-check-secret-at-least-32-bytes';
const origin='http://localhost:5177';
let mongo,client,app,browser;
try {
 mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 client=await new MongoClient(mongo.getUri()).connect();
 const store=new Store(client.db('inbox_check'));await store.init();
 const auth=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!;
 const project=await store.createProject(auth.user,{name:'Alpha',origins:['https://example.test']});
 const other=await store.createProject(auth.user,{name:'Beta',origins:['https://example.test']});
 for(const [p,title,status] of [[project,'Open Alpha','open'],[project,'Resolved Alpha','resolved'],[other,'Open Beta','open']] as const){const r=await store.createReport(auth.user,{projectId:String(p._id),title,page:'https://example.test',environment:'staging'});await store.updateReport(auth.user,String(r._id),{status,assigneeId:String(auth.user._id)});}
 app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--host','127.0.0.1','--port','5177','--strictPort'],{env:{...process.env,NODE_ENV:'development',MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'inbox_check',APP_ORIGIN:origin,ALLOWED_EMAIL_DOMAINS:'example.test'},stdio:'ignore'});
 for(let i=0;i<100;i++){try{if((await fetch(origin+'/api/me')).status===401)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true,args:['--no-sandbox']});const context=await browser.newContext();await context.addCookies([{name:'feedback_session',value:auth.token,url:origin}]);const page=await context.newPage();page.on('pageerror',e=>console.log('BROWSER ERROR',e.message));
 await page.goto(origin+'/inbox');await page.locator('.report-row').first().waitFor();
 assert.deepEqual(new Set(await page.locator('.report-row b').allTextContents()),new Set(['Open Alpha','Open Beta']));
 await page.locator('button.fn-select[aria-label="Status filter"]').click();await page.getByRole('option',{name:'All statuses',exact:true}).click();
 await page.getByRole('button',{name:'Filter',exact:true}).click();await page.waitForTimeout(500);
 assert.deepEqual(new Set(await page.locator('.report-row b').allTextContents()),new Set(['Open Alpha','Resolved Alpha','Open Beta']));
 await page.locator('button.fn-select[aria-label="Status filter"]').click();await page.getByRole('option',{name:'Resolved',exact:true}).click();

 await page.getByRole('button',{name:'Filter',exact:true}).click();await page.waitForTimeout(1000);
 assert.deepEqual(await page.locator('.report-row b').allTextContents(),['Resolved Alpha']);
 await page.locator('button.fn-select[aria-label="Project filter"]').click();await page.getByRole('option',{name:'Beta',exact:true}).click();await page.getByRole('button',{name:'Filter',exact:true}).click();await page.waitForTimeout(500);assert.equal(await page.locator('.report-row').count(),0);
 await page.goBack();await page.locator('.report-row').waitFor();assert.deepEqual(await page.locator('.report-row b').allTextContents(),['Resolved Alpha']);
 await page.goto(origin+'/devices');await page.locator('button.fn-select[aria-label="Extension project"]').click();await page.getByRole('option',{name:'Alpha',exact:true}).click();await page.getByRole('button',{name:'Generate extension code',exact:true}).click();await page.getByLabel('Extension sign-in code',{exact:true}).waitFor();
 const code=await page.getByLabel('Extension sign-in code',{exact:true}).inputValue();assert.match(code,/^\d{8}$/);const device=await store.exchangeExtensionCode(auth.user.email,code);assert.ok(device);assert.equal(device.projectId,String(project._id));
 assert.equal(await store.exchangeExtensionCode(auth.user.email,code),null);
 console.log('PASS: dropdown filtering, combined filters, browser back, application extension sign-in and single-use exchange');
}finally{await browser?.close();app?.kill('SIGTERM');await client?.close();await mongo?.stop();}
