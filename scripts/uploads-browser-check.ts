import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {Store} from '../src/lib/server/store.js';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH?pathToFileURL(process.env.PLAYWRIGHT_PATH).href:'playwright');
process.env.AUTH_CODE_SECRET='synthetic-inbox-check-secret-at-least-32-bytes';
const origin='http://localhost:5177';
let mongo,client,app,browser;
const mail=createServer(async(req,res)=>{for await(const chunk of req){}res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ID:'fixture'}));});
await new Promise<void>(resolve=>mail.listen(0,'127.0.0.1',resolve));
try {
 mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 client=await new MongoClient(mongo.getUri()).connect();
 const store=new Store(client.db('inbox_check'));await store.init();
 const auth=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!;
 const project=await store.createProject(auth.user,{name:'Alpha',origins:['https://example.test']});
 const other=await store.createProject(auth.user,{name:'Beta',origins:['https://example.test']});
 for(const [p,title,status] of [[project,'Open Alpha','open'],[project,'Resolved Alpha','resolved'],[other,'Open Beta','open']] as const){const r=await store.createReport(auth.user,{projectId:String(p._id),title,page:'https://example.test',environment:'staging'});await store.updateReport(auth.user,String(r._id),{status,assigneeId:String(auth.user._id)});}
 app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--host','127.0.0.1','--port','5177','--strictPort'],{env:{...process.env,NODE_ENV:'development',APP_ENV:'development',MAILPIT_API_URL:'http://127.0.0.1:'+(mail.address() as any).port,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'inbox_check',APP_ORIGIN:origin,ALLOWED_EMAIL_DOMAINS:'example.test'},stdio:'ignore'});
 for(let i=0;i<100;i++){try{if((await fetch(origin+'/api/me')).status===401)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 console.log('Browser start');browser=await chromium.launch({headless:true,args:['--no-sandbox']});const context=await browser.newContext();await context.addCookies([{name:'feedback_session',value:auth.token,url:origin}]);const page=await context.newPage();page.on('pageerror',e=>console.log('BROWSER ERROR',e.message));
 await page.goto(origin+'/inbox');await page.locator('.report-row').first().waitFor();
 await page.locator('button.fn-select').first().waitFor();console.log('Inbox ready');await page.getByRole('button',{name:'Request review',exact:true}).click();
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
 const pdf=Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Contents 4 0 R>>endobj\n4 0 obj<</Length 0>>stream\n\nendstream\nendobj\ntrailer<</Root 1 0 R>>\n%%EOF');
 console.log('Upload dialog');await page.getByLabel('Images or PDFs').setInputFiles([{name:'Design.png',mimeType:'image/png',buffer:png},{name:'Brochure.pdf',mimeType:'application/pdf',buffer:pdf}]);
 await page.getByText('Brochure.pdf',{exact:false}).first().waitFor();
 console.log('Files uploaded');await page.getByLabel('Reviewers’ emails').fill('reviewer@example.test');await page.getByRole('button',{name:'Send review email',exact:true}).click();await page.getByLabel('Review guide',{exact:true}).waitFor();
 console.log('Review created');const guide=await page.getByLabel('Review guide',{exact:true}).inputValue();
 const reviewer=await browser.newContext();const reviewPage=await reviewer.newPage();await reviewPage.goto(guide);const links=reviewPage.getByRole('link',{name:'Open file and leave feedback',exact:true});assert.equal(await links.count(),2);
 const imageLink=await links.nth(0).getAttribute('href'),pdfLink=await links.nth(1).getAttribute('href');await reviewPage.goto(origin+imageLink);await reviewPage.locator('img').waitFor();assert.ok(await reviewPage.locator('img').evaluate((img:HTMLImageElement)=>img.complete&&img.naturalWidth>0));
 await reviewPage.getByLabel('Email',{exact:true}).fill('reviewer@example.test');await reviewPage.getByLabel('Summary',{exact:true}).fill('Image browser review');await reviewPage.getByLabel('Details',{exact:true}).fill('Please update the heading');await reviewPage.getByRole('button',{name:'Send feedback',exact:true}).click();await reviewPage.getByRole('status').waitFor();
 await reviewPage.goto(origin+pdfLink);await reviewPage.getByText('Page 1 of 1',{exact:true}).waitFor();await reviewPage.getByRole('status').waitFor({state:'hidden'});assert.ok(await reviewPage.locator('canvas').evaluate((canvas:HTMLCanvasElement)=>canvas.width>0));const source=new URL(await reviewPage.getByRole('link',{name:'Open original file'}).getAttribute('href'),origin).pathname+new URL(reviewPage.url()).search;const response=await reviewer.request.get(origin+source);assert.equal(response.status(),200);assert.equal(response.headers()['content-type'],'application/pdf');assert.deepEqual(await response.body(),pdf);
 await reviewPage.waitForTimeout(1000);await reviewPage.screenshot({path:'/tmp/uploaded-pdf-review.png'});
 await reviewPage.getByLabel('Email',{exact:true}).fill('reviewer@example.test');await reviewPage.getByLabel('Summary',{exact:true}).fill('PDF browser review');await reviewPage.getByRole('button',{name:'Send feedback',exact:true}).click();await reviewPage.getByRole('status').waitFor();
 await page.goto(origin+'/inbox');await page.getByText('Image browser review',{exact:true}).waitFor();await page.getByText('PDF browser review',{exact:true}).waitFor();
 console.log('PASS: image and PDF uploads, review guide, anonymous image preview, PDF bytes, feedback forms and inbox delivery');
}finally{await browser?.close();app?.kill('SIGTERM');await client?.close();await mongo?.stop();mail.close();}
