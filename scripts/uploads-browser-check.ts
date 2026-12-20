import {once} from 'node:events';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {registerClient} from '../src/lib/server/mcp-oauth.js';
import {Store} from '../src/lib/server/store.js';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH?pathToFileURL(process.env.PLAYWRIGHT_PATH).href:'playwright');
process.env.AUTH_CODE_SECRET='synthetic-inbox-check-secret-at-least-32-bytes';
const origin='http://localhost:5192';
process.env.APP_ORIGIN=origin;
let mongo,client,app,browser;
const mail=createServer(async(req,res)=>{for await(const chunk of req){}res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ID:'fixture'}));});
await new Promise<void>(resolve=>mail.listen(0,'127.0.0.1',resolve));
try {
 mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 client=await new MongoClient(mongo.getUri()).connect();
 const store=new Store(client.db('inbox_check'));await store.init();
 const auth=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!;
 const project=await store.createProject(auth.user,{name:'Alpha'});
 const other=await store.createProject(auth.user,{name:'Beta'});
 for(const [p,title,status] of [[project,'Open Alpha','open'],[project,'Resolved Alpha','resolved'],[other,'Open Beta','open']] as const){const r=await store.createReport(auth.user,{projectId:String(p._id),title,page:'https://example.test',environment:'staging'});await store.updateReport(auth.user,String(r._id),{status,assigneeId:String(auth.user._id)});}
 app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5192','--strictPort'],{env:{...process.env,NODE_ENV:'development',APP_ENV:'development',MAILPIT_API_URL:'http://127.0.0.1:'+(mail.address() as any).port,MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'inbox_check',APP_ORIGIN:origin,ALLOWED_EMAIL_DOMAINS:'example.test'},stdio:['ignore','ignore','inherit']});
 let ready=false;
 for(let i=0;i<150&&!ready;i++){
  assert.equal(app.exitCode,null,'app exited before readiness');
  try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}
  if(!ready)await new Promise(r=>setTimeout(r,100));
 }
 assert.ok(ready,'app readiness timeout');
 console.log('Browser start');browser=await chromium.launch({headless:true,args:['--no-sandbox']});const context=await browser.newContext();await context.addCookies([{name:'feedback_session',value:auth.token,url:origin}]);const page=await context.newPage();page.on('pageerror',(e:Error)=>console.log('BROWSER ERROR',e.message));
 await page.goto(origin+'/inbox');await page.locator('.report-row').first().waitFor();
 await page.locator('button.fn-select').first().waitFor();console.log('Inbox ready');await page.getByRole('button',{name:'Request review',exact:true}).click();
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
 // An 8×8 solid red JPEG 2000 image. A blank canvas would still pass a page-count check.
 const jpx=Buffer.from('AAAADGpQICANCocKAAAAFGZ0eXBqcDIgAAAAAGpwMiAAAAAtanAyaAAAABZpaGRyAAAACAAAAAgAAwcHAAAAAAAPY29scgEAAAAAABAAAACfanAyY/9P/1EALwAAAAAACAAAAAgAAAAAAAAAAAAAAAgAAAAIAAAAAAAAAAAAAwcBAQcBAQcBAf9SAAwAAAABAQEEBAAB/1wAB0BASEhQ/2QAJQABQ3JlYXRlZCBieSBPcGVuSlBFRyB2ZXJzaW9uIDIuNS40/5AACgAAAAAAJAAB/5PPtCARUEmKZSAABYDfgCAUAFyvgICA/9k=','base64');
 const paint='q 300 0 0 300 0 0 cm /Scan Do Q';
 const pdf=Buffer.concat([
  Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 300]/Resources<</XObject<</Scan 5 0 R>>>>/Contents 4 0 R>>endobj
4 0 obj<</Length ${paint.length}>>stream
${paint}
endstream
endobj
5 0 obj<</Type/XObject/Subtype/Image/Width 8/Height 8/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/JPXDecode/Length ${jpx.length}>>stream
`),jpx,Buffer.from('\nendstream\nendobj\ntrailer<</Root 1 0 R>>\n%%EOF')
 ]);
 console.log('Upload dialog');
 const selectFiles=async(button:string,files:{name:string;mimeType:string;buffer:Buffer}[])=>{
  const picker=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:button,exact:true}).click();
  await (await picker).setFiles(files);
 };
 await selectFiles('Add files',[{name:'Design.png',mimeType:'image/png',buffer:png},{name:'Unused.png',mimeType:'image/png',buffer:png}]);
 const design=page.getByLabel('Display name for Design.png');
 assert.equal(await design.inputValue(),'Design.png');
 await design.fill('Homepage concept');
 await page.getByRole('button',{name:'Remove Unused.png'}).click();
 await selectFiles('Add more files',[{name:'Brochure.pdf',mimeType:'application/pdf',buffer:pdf}]);
 await page.getByLabel('Display name for Brochure.pdf').fill('');
 assert.equal(await design.inputValue(),'Homepage concept');
 await page.locator('summary').click();
 const preview=await page.locator('iframe').getAttribute('srcdoc');
 assert.match(preview!,/Homepage concept/);assert.match(preview!,/Brochure.pdf/);assert.doesNotMatch(preview!,/Unused.png|\/files\//);
 await page.locator('summary').click();
 const duration=page.getByRole('combobox',{name:'Review guide availability',exact:true});
 assert.equal(await duration.innerText(),'3 days');
 await duration.click();
 assert.deepEqual(await page.getByRole('option').evaluateAll((options:Element[])=>options.map(option=>option.firstElementChild?.textContent)),['1 day','3 days','7 days','28 days','Until revoked']);
 await page.getByRole('option',{name:'Until revoked',exact:true}).click();
 await page.locator('summary').click();
 assert.match((await page.locator('iframe').getAttribute('srcdoc'))!,/available until revoked/);
 await page.locator('summary').click();
 await duration.click();
 await page.getByRole('option',{name:'28 days',exact:true}).click();
 const requestTime=Date.now();
 console.log('Files uploaded');await page.getByLabel('Reviewers’ emails').fill('reviewer@example.test');await page.getByRole('button',{name:'Send review email',exact:true}).click();await page.getByLabel('Review guide',{exact:true}).waitFor();
 console.log('Review created');const guide=await page.getByLabel('Review guide',{exact:true}).inputValue();
 const invitation=await store.invitation(new URL(guide).pathname.split('/').at(-1)!);
 const createdAt=invitation!.expiresAt.getTime()-28*86400000;
 assert.ok(createdAt>=requestTime&&createdAt<=Date.now());
 const reviewer=await browser.newContext();const reviewPage=await reviewer.newPage();await reviewPage.goto(guide);const links=reviewPage.locator('main ol a');
 assert.deepEqual(await links.allTextContents(),['Homepage concept','Brochure.pdf']);
 const imageLink=await links.nth(0).getAttribute('href'),pdfLink=await links.nth(1).getAttribute('href');
 await reviewPage.goto(origin+imageLink);await reviewPage.getByRole('heading',{name:'Homepage concept',level:1}).waitFor();await reviewPage.locator('.image-sheet img').waitFor();assert.ok(await reviewPage.locator('.image-sheet img').evaluate((img:HTMLImageElement)=>img.complete&&img.naturalWidth>0));
 assert.equal(await reviewPage.getByLabel('Email',{exact:true}).inputValue(),'reviewer@example.test');await reviewPage.getByLabel('Add as a separate issue').check();await reviewPage.getByLabel('Summary',{exact:true}).fill('Image browser review');await reviewPage.getByLabel('Details',{exact:true}).fill('Please update the heading');await reviewPage.waitForLoadState('networkidle');
 await reviewPage.locator('form').evaluate((form:HTMLFormElement)=>{form.requestSubmit();form.requestSubmit();});
 await reviewPage.getByText('Your feedback has been sent to the team.',{exact:true}).waitFor();
 assert.equal(await store.db.collection('reports').countDocuments({title:'Image browser review'}),1);
 await reviewPage.goto(origin+pdfLink);await reviewPage.getByLabel('Page number',{exact:true}).waitFor();
 await reviewPage.getByText('Loading page 1…',{exact:true}).waitFor({state:'hidden'});
 const [red,green,blue]=await reviewPage.locator('canvas').evaluate((canvas:HTMLCanvasElement)=>Array.from(canvas.getContext('2d')!.getImageData(canvas.width/2,canvas.height/2,1,1).data));
 assert.ok(red>240&&green<15&&blue<15,'JPEG 2000 image rendered in the uploaded PDF');
 const source=new URL(await reviewPage.getByRole('link',{name:'Open original file'}).getAttribute('href'),origin).pathname+new URL(reviewPage.url()).search;const response=await reviewer.request.get(origin+source);assert.equal(response.status(),200);assert.equal(response.headers()['content-type'],'application/pdf');assert.deepEqual(await response.body(),pdf);

 assert.equal(await reviewPage.getByLabel('Email',{exact:true}).inputValue(),'reviewer@example.test');await reviewPage.getByLabel('Add as a separate issue').check();await reviewPage.getByLabel('Summary',{exact:true}).fill('PDF browser review');await reviewPage.getByRole('button',{name:'Send feedback',exact:true}).click();await reviewPage.getByText('Your feedback has been sent to the team.',{exact:true}).waitFor();
 await page.goto(origin+'/inbox');await page.getByText('Image browser review',{exact:true}).waitFor();await page.getByText('PDF browser review',{exact:true}).waitFor();
 await page.goto(origin+'/settings/reviews',{waitUntil:'networkidle'});
 const guideRow=page.locator('.settings-list-row').filter({hasText:'Brochure.pdf'});
 assert.match(await guideRow.innerText(),/Created .*Homepage concept \(Design.png\)/);
 await guideRow.getByRole('button',{name:'Revoke guide'}).click();
 const confirmation=page.getByRole('dialog',{name:'Revoke review guide?'});
 assert.match(await confirmation.innerText(),/Created .*Homepage concept \(Design.png\).*Brochure.pdf/);
 await page.keyboard.press('Escape');
 console.log('PASS: guide row and confirmation identify shared files and creation date');

 // A signed-out reviewer can use an already connected drive, without any file pickers.
 const projectId=String(project._id);
 const sharedId=String((await store.createProof(auth.user,{projectId,title:'Print review',pages:['https://example.test/']}))._id);
 const connection=await store.createFolderConnection(auth.user,{projectId,proofId:sharedId,label:'Print share',kind:'folder'});
 const name='Shared brochure.pdf',fingerprint=createHash('sha256').update(pdf).digest('hex');
 const [connected]=(await store.syncFolderConnection(auth.user,String(connection._id),{entries:[
  {relativePath:'Private drafts/'+name,size:pdf.length,mimeType:'application/pdf',lastModified:123,fingerprint}
 ]})).files;
 const shared=await store.createReviewRequest(auth.user,{proofId:sharedId,recipients:['reviewer@example.test']});
 const sharedUrl=origin+'/join/'+shared.token+'?email=reviewer@example.test';
 const local=await reviewer.newPage();
 const localErrors:string[]=[];
 local.on('pageerror',(error:Error)=>localErrors.push(error.message));
 const posts:string[]=[];
 local.on('request',(request:{method():string;postData():string|null})=>{
  if(request.method()==='POST')posts.push(request.postData()||'');
 });
 const open=local.getByRole('button',{name:/Shared brochure\.pdf/});
 const noPickers=async()=>{
  assert.equal(await local.locator('input[type=file]').count(),0);
  assert.equal(await local.getByRole('button',{name:/Choose (files?|folder)|Connect local copy/i}).count(),0);
 };
 const firstVisit=await local.goto(sharedUrl,{waitUntil:'networkidle'});
 assert.doesNotMatch(await firstVisit.text(),/Shared brochure\.pdf|Private drafts|Print share/);
 await local.getByRole('link',{name:'https://example.test/'}).waitFor();
 await local.getByText(/Local copy not connected/).waitFor();
 assert.equal(await open.count(),0);
 await noPickers();

 // Persist real handles in the guest's origin-private filesystem and IndexedDB.
 const saveHandle=(connectionId:string,kind:'folder'|'files',content=pdf)=>local.evaluate(async(
  {organizationId,connectionId,name,bytes,kind}:{organizationId:string;connectionId:string;name:string;bytes:number[];kind:string}
 )=>{
  const path='/src/lib/files/handles-db.ts';
  const {saveConnectionHandle}=await import(path);
  const directoryHandle=await navigator.storage.getDirectory();
  const drafts=kind==='folder'?await directoryHandle.getDirectoryHandle('Private drafts',{create:true}):directoryHandle;
  const file=await drafts.getFileHandle(name,{create:true});
  const writer=await file.createWritable();
  await writer.write(new Uint8Array(bytes));
  await writer.close();
  await saveConnectionHandle(organizationId,connectionId,kind==='folder'
   ?{kind,label:'Print share',directoryHandle}:{kind,label:name,fileHandles:[file]});
 },{organizationId:store.organizationId,connectionId,name,bytes:Array.from(content),kind});
 // A matching filename and size alone must not reveal the file.
 const wrong=Buffer.from(pdf);
 wrong[0]^=1;
 await saveHandle(String(connection._id),'folder',wrong);
 await local.reload({waitUntil:'networkidle'});
 await local.getByText('Local copy not connected',{exact:true}).waitFor();
 assert.equal(await open.count(),0);
 await noPickers();
 await saveHandle(String(connection._id),'folder');
 await local.reload();
 await open.waitFor();
 await noPickers();
 await open.click();
 await local.getByRole('button',{name:'Drop pin',exact:true}).click();
 await local.locator('canvas').first().click();
 await local.getByText(/Pin selected/).waitFor();
 assert.equal(await local.getByLabel('Email',{exact:true}).inputValue(),'reviewer@example.test');
 await local.getByLabel('Summary',{exact:true}).fill('Shared drive pin');
 assert.equal(posts.length,0);
 await local.getByRole('button',{name:'Send feedback',exact:true}).click();
 await local.getByText('Your feedback has been sent to the team.',{exact:true}).waitFor();
 assert.equal(posts.length,1);
 assert.doesNotMatch(posts[0],/screenshot|%PDF-|%25PDF-|Shared brochure\.pdf/);
 const pin=await store.db.collection('reports').findOne({title:'Shared drive pin'});
 assert.equal(pin?.proofId,sharedId);
 assert.equal(pin?.fileFeedback.fileId,String(connected._id));
 assert.equal(pin?.fileFeedback.pin.pageNumber,1);
 assert.ok(!pin?.hasScreenshot);
 await local.getByRole('button',{name:'Back to review guide'}).click();
 await open.waitFor();
 console.log('PASS: shared PDF appears only after a match and accepts pins without uploading file bytes or screenshots');

 // A connected-only proof can be sent and opened in the same signed-out browser.
 await store.updateProof(auth.user,sharedId,{pages:[]});
 const member=await context.newPage();
 await member.goto(origin+'/proofs/'+sharedId,{waitUntil:'networkidle'});
 await member.getByRole('button',{name:'Request review',exact:true}).click();
 const dialog=member.getByRole('dialog',{name:'Request a review'});
 await dialog.getByLabel('Reviewers’ emails').fill('guest@example.test');
 await dialog.getByRole('button',{name:'Send review email'}).click();
 const localOnlyUrl=await dialog.getByLabel('Review guide',{exact:true}).inputValue();
 await member.close();
 await local.goto(localOnlyUrl);
 await open.waitFor();
 await local.evaluate(async()=>{
  const dir=await navigator.storage.getDirectory();
  await dir.removeEntry('Private drafts',{recursive:true});
 });
 await open.click();
 await local.getByText(/Drive disconnected|Local copy not connected/).waitFor();
 assert.equal(await open.count(),0);
 await noPickers();

 // Restore the old folder, then supersede it with a picked file of the same name
 // and content. Only the current connection should work on the original link.
 await saveHandle(String(connection._id),'folder');
 const picked=await store.createFolderConnection(auth.user,{projectId,proofId:sharedId,label:name,kind:'files'});
 const [current]=(await store.syncFolderConnection(auth.user,String(picked._id),{entries:[
  {relativePath:name,size:pdf.length,mimeType:'application/pdf',lastModified:124,fingerprint}
 ]})).files;
 await store.addProofFileRevision(auth.user,sharedId,{currentFileId:String(connected._id),fileId:String(current._id),source:'local'});
 await local.goto(sharedUrl,{waitUntil:'networkidle'});
 await local.getByText(/Local copy not connected/).waitFor();
 assert.equal(await open.count(),0);
 await saveHandle(String(picked._id),'files');
 await local.reload();
 await open.waitFor();
 assert.equal(await open.count(),1);
 await noPickers();

 // Simulate expired read permission and an offline share on the saved handle.
 // The review guide should recover without asking the reviewer to reselect it.
 await local.addInitScript(()=>{
  let permission='prompt', offline=true;
  const prototype=FileSystemFileHandle.prototype;
  const read=prototype.getFile;
  Object.assign(prototype,{
   async queryPermission(){return permission;},
   async requestPermission(){permission='granted';return permission;},
   async getFile(){
    if(offline){
     offline=false;
     throw new DOMException('Drive offline','NotFoundError');
    }
    return read.call(this);
   }
  });
 });
 await local.reload();
 await local.getByText('Permission needed',{exact:true}).waitFor();
 assert.equal(await open.count(),0);
 await noPickers();
 await local.getByRole('button',{name:'Grant access'}).click();
 await local.getByText('Drive disconnected',{exact:true}).waitFor();
 assert.equal(await open.count(),0);
 await local.getByRole('button',{name:'Retry',exact:true}).click();
 await open.waitFor();
 await noPickers();
 assert.equal(posts.length,1);
 assert.deepEqual(localErrors,[]);
 await local.close();
 console.log('PASS: authorized folders and picked files match, missing files and superseded revisions stay hidden');

 // Only page 42 is green. Capturing the original page or another rendered canvas must fail this check.
 const upload=async(name:string,data:Buffer)=>{
  const result=await context.request.post(origin+'/api/uploads?'+new URLSearchParams({projectId:String(project._id),name}),{
   headers:{Origin:origin,'Content-Type':'application/octet-stream'},data
  });
  assert.equal(result.status(),201);
  return result.json();
 };
 const sheets=Array.from({length:64},(_,i)=>i+3);
 const paintPage=(color:string)=>{
  const stream=color+' rg 0 0 600 800 re f';
  return `<</Length ${stream.length}>>stream\n${stream}\nendstream\nendobj`;
 };
 const longPdf=Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[${sheets.map(n=>n+' 0 R').join(' ')}]/Count 64>>endobj
${sheets.map((n,i)=>`${n} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Resources<<>>/Contents ${i===41?68:67} 0 R>>endobj`).join('\n')}
67 0 obj${paintPage('1 0 0')}
68 0 obj${paintPage('0 1 0')}
trailer<</Root 1 0 R>>
%%EOF`);
 const first=await upload('Program.pdf',pdf),second=await upload('Draft.png',png),third=await upload('Final program.pdf',longPdf);
 const proofId=String((await store.createProof(auth.user,{projectId,pages:[first.page]}))._id);
 const report=await store.createReport(auth.user,{
  projectId,proofId,title:'Check program dates',screenshot:'data:image/png;base64,'+png.toString('base64'),
  fileFeedback:{source:'upload',fileId:first.id,pin:{pageNumber:1,x:.3,y:.4}}
 });
 await store.addProofFileRevision(auth.user,proofId,{currentFileId:first.id,fileId:second.id,source:'upload'});
 await store.addProofFileRevision(auth.user,proofId,{currentFileId:second.id,fileId:third.id,source:'upload'});
 const viewer=await context.newPage();
 await viewer.goto(third.page+'?proofId='+proofId,{waitUntil:'networkidle'});
 await viewer.getByRole('button',{name:/Check program dates/}).click();
 await viewer.getByRole('button',{name:'Use page 1 from revision 3'}).waitFor();
 const pageNumber=viewer.getByLabel('Page number',{exact:true});
 await pageNumber.fill('42');
 await pageNumber.press('Enter');
 const capture=viewer.getByRole('button',{name:'Use page 42 from revision 3'});
 await capture.click();
 await viewer.getByRole('button',{name:'View screenshot history'}).waitFor();
 assert.equal(await pageNumber.inputValue(),'42');
 assert.equal(await viewer.locator('.workspace .pin').count(),0);
 const pixel=await viewer.locator('.current-shot img').evaluate(async(img:HTMLImageElement)=>{
  await img.decode();
  const ctx=document.createElement('canvas').getContext('2d')!;
  ctx.drawImage(img,0,0);
  return Array.from(ctx.getImageData(0,0,1,1).data);
 });
 assert.deepEqual(pixel,[0,255,0,255]);
 const inbox=await context.newPage();
 await inbox.goto(origin+'/inbox/'+report._id);
 await inbox.getByText('Revision 1 of 3',{exact:true}).waitFor();
 await inbox.getByText(/Revision 3 · Page 42 ·/).waitFor();
 await inbox.close();
 await viewer.getByRole('button',{name:'View screenshot history'}).click();
 const history=viewer.getByRole('dialog');
 await history.getByText('Revision 3 · Page 42',{exact:true}).waitFor();
 assert.equal(await history.getByLabel('Feedback pin').count(),0);
 await history.getByRole('button',{name:'Older screenshot'}).click();
 await history.getByText('Revision 1 · Page 1',{exact:true}).waitFor();
 await history.getByLabel('Feedback pin').waitFor();
 await history.getByRole('button',{name:'Close screenshot'}).click();
 await viewer.getByRole('button',{name:'Undo',exact:true}).click();
 await viewer.getByText('Previous screenshot restored.').waitFor();
 assert.deepEqual((await store.screenshot(String(report._id)))!.bytes,png);
 await viewer.reload({waitUntil:'networkidle'});
 await viewer.getByRole('button',{name:/Check program dates/}).click();
 await viewer.getByRole('button',{name:/Current screenshot Revision 1 · Page 1/}).waitFor();
 await viewer.close();
 console.log('PASS: capture the open page of a 64-page revision, browse screenshot history and undo');

 const privateFile=await context.newPage(),consent=await context.newPage();
 await privateFile.goto(origin+new URL(pdfLink,origin).pathname,{waitUntil:'networkidle'});
 await privateFile.locator('canvas').first().waitFor();
 await privateFile.getByRole('button',{name:'Drop pin',exact:true}).click();
 await privateFile.locator('canvas').first().click();
 await privateFile.getByLabel('Title',{exact:true}).fill('Private draft');
 const callback='https://client.example.test/callback';
 const registration=await registerClient(store,{client_name:'Test consent',redirect_uris:[callback]});
 const params=new URLSearchParams({client_id:registration.client_id,response_type:'code',redirect_uri:callback,code_challenge:'a'.repeat(43),code_challenge_method:'S256'});
 await consent.goto(origin+'/oauth/authorize?'+params,{waitUntil:'networkidle'});
 await consent.getByRole('button',{name:'Allow access'}).waitFor();
 await page.getByRole('button',{name:/Profile menu for/}).click();
 await page.getByRole('menuitem',{name:'Log out'}).click();
 await consent.waitForURL(/\/login\?next=/);
 await privateFile.getByText('Sign in to an organization.',{exact:false}).first().waitFor({timeout:6000});
 assert.equal(await privateFile.locator('canvas,textarea,.draft-form input').count(),0);
 assert.equal(await reviewPage.locator('canvas').count(),1);
 console.log('PASS: logout clears private preview, form and OAuth consent');
 console.log('PASS: image and PDF uploads, review guide, anonymous image preview, PDF bytes, feedback forms and inbox delivery');
}finally{await browser?.close();if(app&&app.exitCode===null&&app.signalCode===null){
  const done=once(app,'exit');app.kill('SIGTERM');await done;
 }
 await client?.close();await mongo?.stop();mail.close();}
