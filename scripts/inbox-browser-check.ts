import {once} from 'node:events';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {MongoMemoryServer} from 'mongodb-memory-server';
import {MongoClient} from 'mongodb';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {addTeammate} from '../tests/team-fixture.js';
import {Store} from '../src/lib/server/store.js';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH?pathToFileURL(process.env.PLAYWRIGHT_PATH).href:'playwright');
process.env.AUTH_CODE_SECRET='synthetic-inbox-check-secret-at-least-32-bytes';
const origin='http://localhost:5191';
let mongo,client,app,browser;
const fixture=createServer((_,res)=>{res.setHeader('Content-Type','text/html');res.end('<body><h1>Widget fixture</h1></body>');});
try {
 mongo=await MongoMemoryServer.create({binary:{downloadDir:'.data/mongodb-binaries'}});
 client=await new MongoClient(mongo.getUri()).connect();
 const store=new Store(client.db('inbox_check'));await store.init();
 const auth=(await store.consumeLogin(await store.issueLogin('admin@example.test'),'admin@example.test'))!;
 const project=await store.createProject(auth.user,{name:'Alpha'});
 const other=await store.createProject(auth.user,{name:'Beta'});
 await store.updateProject(auth.user,String(other._id),{visitorFeedback:true,shareWebsiteIssues:true});
 for(const [p,title,status] of [[project,'Open Alpha','open'],[project,'Resolved Alpha','resolved'],[other,'Open Beta','open']] as const){const r=await store.createReport(auth.user,{projectId:String(p._id),title,page:'https://example.test',environment:'staging'});await store.updateReport(auth.user,String(r._id),{status,assigneeId:String(auth.user._id)});}
 app=spawn(process.execPath,['node_modules/vite/bin/vite.js','dev','--mode','test','--host','127.0.0.1','--port','5191','--strictPort'],{env:{...process.env,NODE_ENV:'development',MONGODB_URI:mongo.getUri(),MONGODB_DATABASE:'inbox_check',APP_ORIGIN:origin,ALLOWED_EMAIL_DOMAINS:'example.test'},stdio:['ignore','ignore','inherit']});
 let ready=false;
 for(let i=0;i<150&&!ready;i++){
  assert.equal(app.exitCode,null,'app exited before readiness');
  try{ready=(await fetch(origin+'/api/me')).status===401;}catch{}
  if(!ready)await new Promise(r=>setTimeout(r,100));
 }
 assert.ok(ready,'app readiness timeout');
 browser=await chromium.launch({headless:true,args:['--no-sandbox']});const context=await browser.newContext();await context.addCookies([{name:'feedback_session',value:auth.token,url:origin}]);const page=await context.newPage();page.on('pageerror',(e:Error)=>console.log('BROWSER ERROR',e.message));
 await page.goto(origin+'/issues');await page.locator('.report-row').first().waitFor();
 assert.deepEqual(new Set(await page.locator('.report-row b').allTextContents()),new Set(['Open Alpha','Open Beta']));
 await page.locator('button.fn-select[aria-label="Project filter"]').waitFor();
 assert.match(await page.locator('h1').evaluate((element:Element) => getComputedStyle(element).fontFamily), /Rubik/);
 assert.deepEqual(await page.locator('.report-status-cell').allInnerTexts(), ['Open', 'Open']);
 // Simulate a tab becoming visible after the minimum poll interval.
 let elapsed=0;
 const pollBadge=async(count:number)=>{
  await page.route('**/api/notifications/unread-count',(route:{fulfill(options:object):Promise<void>})=>route.fulfill({json:{unreadCount:count}}),{times:1});
  elapsed+=60_000;
  await page.evaluate((offset:number)=>{
   const now=Date.now;
   Date.now=()=>now()+offset;
   try{document.dispatchEvent(new Event('visibilitychange'));}finally{Date.now=now;}
  },elapsed);
  await page.getByRole('link',{name:'Notifications ('+count+' unread)'}).waitFor({timeout:5000});
 };
 const search=page.getByLabel('Search titles');
 await search.fill('Unapplied search');
 await pollBadge(7);
 assert.equal(await search.inputValue(),'Unapplied search');
 await search.fill('');
 const pageOverflow = () => page.evaluate(() => getComputedStyle(document.documentElement).overflowY);
 const initialOverflow = await pageOverflow();
 assert.notEqual(initialOverflow, 'hidden');
 await page.getByRole('button', {name:'New feedback', exact:true}).click();
 const dialog = page.getByRole('dialog', {name:'New feedback'});
 await dialog.waitFor();
 assert.equal(await pageOverflow(), 'hidden');
 await dialog.getByRole('combobox', {name:'Project', exact:true}).click();
 await page.mouse.click(2,2);
 assert.ok(await dialog.isVisible(),'first backdrop press only closes the menu');
 await page.keyboard.press('Escape');
 await dialog.waitFor({state:'detached'});
 assert.equal(await page.evaluate(()=>document.activeElement?.textContent?.trim()),'New feedback');
 await page.getByRole('button', {name:'New feedback', exact:true}).click();
 await dialog.getByRole('combobox', {name:'Project', exact:true}).click();
 await page.getByRole('option', {name:'Beta', exact:true}).click();
 assert.equal(await dialog.locator('select').inputValue(), String(other._id));
 await dialog.getByLabel('Title', {exact:true}).fill('New report');
 await dialog.getByLabel('Page or file URL').fill('https://example.test');
 const submit = dialog.getByRole('button', {name:'Create feedback'});
 // Hold the response so we can verify pending and failure states independently.
 let release!: () => void;
 const pending = new Promise<void>(resolve => { release = resolve; });
 await page.route('**/api/reports', async (route:{fulfill(options:object):Promise<void>}) => {
  await pending;
  await route.fulfill({status:400, json:{error:'Test submission failed'}});
 }, {times:1});
 await submit.click();
 await dialog.getByRole('button',{name:'Close',exact:true,disabled:true}).waitFor();
 assert.ok(await submit.isDisabled());
 await page.keyboard.press('Escape');
 assert.ok(await dialog.isVisible());
 release();
 await dialog.getByRole('alert').filter({hasText:'Test submission failed'}).waitFor();
 assert.ok(await submit.isEnabled());
 await dialog.getByRole('button', {name:'Close', exact:true}).click();
 assert.equal(await pageOverflow(), initialOverflow);
 await page.locator('button.fn-select[aria-label="Status filter"]').click();await page.getByRole('option',{name:'All statuses',exact:true}).click();
 await page.getByRole('button',{name:'Save filter',exact:true}).click();await page.waitForTimeout(500);
 assert.deepEqual(new Set(await page.locator('.report-row b').allTextContents()),new Set(['Open Alpha','Resolved Alpha','Open Beta']));
 // Navigating back to /issues remembers the saved view from the user's profile.
 await page.goto(origin+'/issues');await page.locator('.report-row').first().waitFor();
 assert.deepEqual(new Set(await page.locator('.report-row b').allTextContents()),new Set(['Open Alpha','Resolved Alpha','Open Beta']));
 await page.locator('button.fn-select[aria-label="Status filter"]').click();await page.getByRole('option',{name:'Done',exact:true}).click();

 await page.getByRole('button',{name:'Save filter',exact:true}).click();await page.waitForTimeout(1000);
 assert.deepEqual(await page.locator('.report-row b').allTextContents(),['Resolved Alpha']);
 await page.locator('button.fn-select[aria-label="Project filter"]').click();await page.getByRole('option',{name:'Beta',exact:true}).click();await page.getByRole('button',{name:'Save filter',exact:true}).click();await page.waitForTimeout(500);assert.equal(await page.locator('.report-row').count(),0);
 await page.goBack();await page.locator('.report-row').waitFor();assert.deepEqual(await page.locator('.report-row b').allTextContents(),['Resolved Alpha']);
 await page.getByRole('button',{name:'Reset',exact:true}).click();await page.waitForTimeout(500);
 assert.deepEqual(new Set(await page.locator('.report-row b').allTextContents()),new Set(['Open Alpha','Open Beta']));
 // Use a short viewport so both the inbox and the review form can scroll.
 const viewport = page.viewportSize()!;
 await page.setViewportSize({width:viewport.width, height:320});
 await page.evaluate(() => window.scrollTo(0, 40));
 const scrollY = await page.evaluate(() => window.scrollY);
 assert.equal(scrollY, 40);
 await page.getByRole('button',{name:'Request review',exact:true}).click();
 const review=page.getByRole('dialog',{name:'Request a review'});
 await review.getByLabel('Pages to review').waitFor();
 assert.equal(await pageOverflow(), 'hidden');
 await page.mouse.move(5, 100);
 await page.mouse.wheel(0, -150);
 await review.hover({position:{x:10, y:100}});
 await page.mouse.wheel(0, 150);
 await page.waitForFunction(() => document.querySelector('dialog:modal')!.scrollTop > 0);
 assert.equal(await page.evaluate(() => window.scrollY), scrollY);
 await page.setViewportSize(viewport);
 await review.getByLabel('Pages to review').fill('/shared/catalog.pdf');
 assert.doesNotMatch(await review.innerText(),/enable visitor feedback/i);
 assert.doesNotMatch(await review.innerText(),/extension/i);
 await review.getByRole('combobox',{name:'Project',exact:true}).click();
 await page.getByRole('option',{name:'Beta',exact:true}).click();
 await review.getByLabel('Pages to review').fill('https://example.test/');
 await review.locator('summary').click();
 const preview=await review.locator('iframe').getAttribute('srcdoc');
 assert.match(preview!,/No account is required/);
 assert.doesNotMatch(preview!,/extension/i);
 await review.getByRole('heading',{name:'Request a review'}).click();
 assert.ok(await review.isVisible());
 await page.mouse.click(5, 100);
 await review.waitFor({state:'hidden'});
 const guide=await store.createReviewRequest(auth.user,{projectId:String(project._id),pages:['https://example.test'],recipients:['reviewer@example.test']});
 assert.equal(await pageOverflow(), initialOverflow);
 // Saving filters and reloading the inbox both fetch a fresh unread count.
 await pollBadge(7);
 await page.getByRole('button',{name:/Profile menu for/}).click();
 await page.getByRole('menuitem',{name:'Organization settings'}).click();
 await page.getByRole('link',{name:'Notifications (7 unread)'}).waitFor({timeout:5000});
 const organization=page.getByLabel('Organization name',{exact:true});
 await organization.fill('Unsaved new name');
 await pollBadge(8);
 assert.equal(await organization.inputValue(),'Unsaved new name');
 console.log('PASS: notification polling preserves form drafts and badge across navigation');
 await page.getByRole('link',{name:'Review guides',exact:true}).click();
 await page.getByRole('heading',{name:'Review guides'}).waitFor();
 await page.getByRole('button',{name:'Revoke guide'}).click();
 const confirmation=page.getByRole('dialog',{name:'Revoke review guide?'});
 assert.match(await confirmation.innerText(),/Created .*https:\/\/example\.test/);
 await confirmation.click({position:{x:12,y:12}});
 assert.ok(await confirmation.isVisible());
 await page.mouse.click(5, 100);
 await confirmation.waitFor({state:'hidden'});
 assert.ok(await store.invitation(guide.token));
 assert.doesNotMatch(await page.locator('body').innerText(), /extension|browser devices/i);
 await page.getByRole('link',{name:'Appearance', exact:true}).click();
 await page.getByRole('radio',{name:'Auto'}).press('ArrowRight');
 const darkChoice=page.getByRole('radio',{name:'Dark',checked:true});
 await darkChoice.waitFor();
 assert.equal(await darkChoice.evaluate((button:Element)=>document.activeElement===button),true);
 assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'dark');
 const darkInk=await page.locator('.dashboard').evaluate((element:Element)=>getComputedStyle(element).color);
 await page.goto(origin+'/changelog');
 await page.waitForLoadState('networkidle');
 await page.getByRole('button',{name:'Dark theme',pressed:true}).waitFor();
 assert.equal(await page.locator('.changelog-page').evaluate((element:Element) => getComputedStyle(element).color), darkInk);
 await page.getByRole('button',{name:'Light theme', exact:true}).click();
 await page.goto(origin+'/settings/appearance');
 await page.getByRole('radio',{name:'Light', checked:true}).waitFor();
 for(let i=0;i<10;i++){
  const email='member'+i+'@example.test';
  await addTeammate(store,email);
  const member=(await store.consumeLogin(await store.issueLogin(email),'admin@example.test'))!;
  if(!i)await store.updateProfile(member.user,{username:'alex',firstName:'Alex',lastName:'Example'});
 }
 await new Promise<void>(resolve=>fixture.listen(0,'127.0.0.1',resolve));
 const siteUrl='http://localhost:'+(fixture.address() as import('node:net').AddressInfo).port;
 await store.setVisitorFeedback(auth.user,String(project._id),true);
 const issue=await store.createReport(auth.user,{projectId:String(project._id),title:'Former teammate',
  screenshot:await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;return canvas.toDataURL();}),
  screenshotPin:{x:.5,y:.5},viewport:{...viewport,scrollX:0,scrollY:0},pin:{selector:'h1',x:.5,y:.5},environment:'staging',page:siteUrl+'/capture'});
 const former='0123456789abcdef01234567';
 await store.db.collection('reports').updateOne({_id:issue._id},{$set:{assigneeId:former,assigneeIds:[former]}});
 const comment=await store.addComment(auth.user,String(issue._id),'Original comment');
 await page.goto(origin+'/issues/'+issue._id,{waitUntil:'networkidle'});
 await page.getByRole('button',{name:'Open screenshot'}).click({position:{x:30,y:25}});
 const expanded=page.getByRole('dialog',{name:'Screenshot'});
 await expanded.getByRole('button',{name:'Full size'}).click();
 assert.equal(await expanded.locator('.modal-frame').evaluate((node:HTMLElement)=>node.offsetWidth),320);
 const marker=expanded.getByRole('button',{name:'Feedback pin'});
 await marker.focus();
 await marker.evaluate((node:HTMLElement)=>node.getAnimations({subtree:true}).forEach(animation=>animation.finish()));
 await marker.press('Enter');
 assert.ok(await marker.evaluate((node:HTMLElement)=>node.getAnimations({subtree:true}).some(animation=>animation.playState==='running')));
 assert.ok(await marker.evaluate((node:HTMLElement)=>node===document.activeElement));
 await page.keyboard.press('Escape');
 const update=page.getByRole('button',{name:'Update screenshot'});
 const popup=page.waitForEvent('popup');
 await update.click();
 const target=await popup;
 target.on('pageerror',(e:Error)=>console.log('WIDGET ERROR',e.message));
 await target.waitForURL(siteUrl+'/capture#*');
 assert.equal(await target.evaluate(()=>window.opener),null);
 await target.evaluate(()=>{
  // Simulate the browser’s share-this-tab picker using a live canvas stream.
  const canvas=document.createElement('canvas');
  canvas.width=640;canvas.height=480;
  let handle='';
  Object.assign(navigator.mediaDevices,{
   setCaptureHandleConfig(config:{handle:string}){handle=config.handle;},
   async getDisplayMedia(){
    // Chrome can add a sharing bar after the user accepts the prompt.
    Object.defineProperty(window,'innerHeight',{configurable:true,value:innerHeight-52});
    const stream=canvas.captureStream(30);
    Object.assign(stream.getVideoTracks()[0],{getCaptureHandle(){return {handle}}});
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#ddf4ea';ctx.fillRect(0,0,640,480);
    return stream;
   }
  });
 });
 await target.addScriptTag({url:origin+'/widget/'+project._id});
 const take=target.getByRole('button',{name:'Capture screenshot'});
 await take.waitFor({timeout:8000});
 const dismissCapture=target.getByRole('button',{name:'Cancel',exact:true});
 for(const width of [320,390,1024]){
  await target.setViewportSize({width,height:700});
  const primary=await take.boundingBox(),secondary=await dismissCapture.boundingBox();
  assert.ok(primary&&secondary);
  assert.equal(primary.y,secondary.y);
  assert.equal(primary.height,secondary.height);
  assert.ok(primary.x+primary.width<secondary.x&&secondary.x+secondary.width<=width);
 }
 assert.equal(await take.evaluate((button:HTMLElement)=>getComputedStyle(button).boxShadow),'none');
 assert.equal(await dismissCapture.evaluate((button:HTMLElement)=>getComputedStyle(button).borderRadius),'8px');
 // The update uses a 4:3 viewport, unlike the original 16:9 screenshot.
 await target.setViewportSize({width:1024,height:768+52});
 await take.click();
 const reviewShot=page.getByRole('dialog',{name:'Review screenshot'});
 await reviewShot.getByAltText('Screenshot preview').waitFor({timeout:10000});
 assert.equal((await store.report(String(issue._id))).screenshotVersion,undefined);
 await reviewShot.getByRole('button',{name:'Save screenshot'}).click();
 await reviewShot.waitFor({state:'detached'});
 await target.close();
 const saved=await store.report(String(issue._id));
 assert.deepEqual(saved.viewport,{width:1024,height:768,scrollX:0,scrollY:0});
 const history=page.getByRole('combobox',{name:'Screenshot history'});
 await history.waitFor();
 const screenshot=page.getByAltText('Captured viewport');
 await screenshot.evaluate((image:HTMLImageElement)=>image.decode());
 assert.equal(await screenshot.evaluate((image:HTMLImageElement)=>image.naturalWidth),640);
 assert.match(await history.innerText(),/Version 2.*Latest/);
 await page.getByRole('button',{name:'Compare',exact:true}).click();
 const slider=page.getByRole('slider',{name:'Compare screenshots'});
 await slider.waitFor();
 assert.equal(await slider.inputValue(),'50');
 assert.equal(await page.getByAltText('Before',{exact:true}).first().evaluate((img:HTMLImageElement)=>getComputedStyle(img).objectFit),'contain');
 assert.equal(await page.getByRole('button',{name:'Feedback pin'}).count(),0);
 const box=(await slider.boundingBox())!;
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
 await page.mouse.down();
 await page.mouse.move(box.x+box.width*.75,box.y+box.height/2);
 await page.mouse.up();
 assert.equal(await slider.inputValue(),'75');
 await slider.press('ArrowRight');
 assert.equal(await slider.inputValue(),'76');
 await page.getByRole('button',{name:'Expand',exact:true}).click();
 const large=expanded.getByRole('slider');
 assert.equal(await large.inputValue(),'76');
 await large.press('Home');
 assert.equal(await large.inputValue(),'0');
 await page.keyboard.press('Escape');
 assert.equal(await slider.inputValue(),'0');
 await page.getByRole('button',{name:'Done',exact:true}).click();
 await page.getByRole('button',{name:'Older screenshot'}).click();
 await page.getByRole('button',{name:'Feedback pin'}).waitFor();
 assert.match(await history.innerText(),/Version 1.*Original/);
 assert.match(await screenshot.getAttribute('src'),/version=1$/);
 await page.getByRole('button',{name:'View version 2'}).click();
 await expanded.getByRole('button',{name:'Older screenshot'}).click();
 await marker.waitFor();
 await expanded.getByRole('combobox',{name:'Screenshot history'}).click();
 await page.getByRole('option',{name:/Version 2/}).click();
 await marker.waitFor();
 await page.keyboard.press('Escape');
 assert.match(await screenshot.getAttribute('src'),/version=2$/);
 await store.updateScreenshot(auth.user,String(issue._id),{
  screenshot:await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=480;canvas.height=270;return canvas.toDataURL();}),
  viewport:issue.viewport,screenshotPin:{x:.52,y:.5}
 },'extension');
 await page.reload({waitUntil:'networkidle'});
 await page.setViewportSize({width:390,height:800});
 await page.getByRole('button',{name:'Compare',exact:true}).click();
 const before=page.getByRole('combobox',{name:'Before screenshot'});
 const after=page.getByRole('combobox',{name:'After screenshot'});
 assert.equal(await before.innerText(),'V1');
 assert.equal(await after.innerText(),'V3');
 await before.click();
 await page.getByRole('option',{name:'V2',exact:true}).click();
 await slider.waitFor();
 assert.match(await page.getByAltText('Before',{exact:true}).first().getAttribute('src'),/version=2$/);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
 await page.getByRole('button',{name:'Done',exact:true}).click();
 await page.setViewportSize(viewport);
 console.log('PASS: widget recapture, review, comparison slider, mobile version selection, history, and activity links');
 await page.route('**/api/reports/'+issue._id,(route:{fulfill(options:object):Promise<void>})=>route.fulfill({status:503,json:{error:'Status unavailable'}}),{times:1});
 const status=page.locator('.detail-sidebar .fn-select').first();
 await status.click();
 await page.getByRole('option',{name:'Done',exact:true}).click();
 await page.getByText('Status unavailable').waitFor();
 assert.equal(await status.innerText(),'Open');
 await page.locator('.assignee-clear').waitFor();
 await page.locator('.assignee-trigger').click();
 const combo=page.getByRole('combobox',{name:'Search assignees'});
 await combo.press('ArrowUp');
 const lastOptionId=await page.locator('.assignee-options [role="option"]').last().getAttribute('id');
 assert.ok(lastOptionId);
 assert.equal(await combo.getAttribute('aria-activedescendant'),lastOptionId);
 await page.waitForFunction(()=>{
  const menu=document.querySelector('.assignee-options')!;
  const last=menu.querySelector('.active')!;
  return menu.scrollTop>0&&last.getBoundingClientRect().bottom<=menu.getBoundingClientRect().bottom+1;
 },null,{timeout:4000});
 await combo.press('Tab');
 await page.locator('.assignee-menu').waitFor({state:'detached',timeout:4000});
 await page.locator('.assignee-trigger').click();
 await combo.fill('admin@example.test');
 await page.locator('.assignee-option').first().click();
 await page.locator('.assignee-chip').waitFor();
 assert.deepEqual((await store.report(String(issue._id))).assigneeIds,[String(auth.user._id)]);
 const composer=page.getByLabel('Add a comment',{exact:true});
 await composer.fill('Hello \nnext line');
 await composer.evaluate((el:HTMLTextAreaElement)=>el.setSelectionRange(6,6));
 await page.keyboard.type('@al');
 await page.getByRole('button',{name:'@alex'}).click({timeout:4000});
 assert.equal(await composer.inputValue(),'Hello @alex\nnext line');
 await composer.fill('');
 console.log('PASS: keyboard assignee selection and mentions in the middle of comments');
 await page.getByRole('button',{name:'Edit comment',exact:true}).click();
 await page.getByRole('textbox',{name:'Edit comment'}).fill('Stale browser draft');
 await store.editComment(auth.user,String(issue._id),String(comment._id),'Newer revision');
 await page.getByRole('button',{name:'Save changes'}).click();
 await page.getByText(/Comment changed/).waitFor();
 assert.equal((await store.reportComments(String(issue._id))).comments[0].body,'Newer revision');
 console.log('PASS: former assignee replacement and stale comment rejection');
 const notes=Array.from({length:51},()=>({...store.scope,recipientId:String(auth.user._id),kind:'assignment',
  actorId:String(auth.user._id),reportId:String(issue._id),reportTitle:issue.title,projectId:String(project._id),readAt:null,createdAt:new Date()}));
 await store.db.collection('notifications').insertMany(notes);
 await page.goto(origin+'/notifications?filter=unread&page=2',{waitUntil:'networkidle'});
 await page.getByRole('button',{name:'Mark read',exact:true}).click();
 await page.waitForURL(origin+'/notifications?filter=unread');
 await page.waitForFunction(()=>document.querySelectorAll('.notification-row').length===50);
 console.log('PASS: last unread item returns to populated page');
 await page.goto(origin+'/settings/mcp-access',{waitUntil:'networkidle'});
 await page.getByRole('button',{name:'Use a personal key with Claude Desktop'}).click();
 await page.getByRole('combobox',{name:'Project',exact:true}).click();
 await page.getByRole('option',{name:'Alpha',exact:true}).click();
 // Simulate an older list reaching the client before the new key is visible.
 let reads=0;
 await page.route('**/api/mcp-keys',(route:{request():{method():string};continue():Promise<void>;fulfill(options:object):Promise<void>})=>{
  if(route.request().method()!=='GET')return route.continue();
  reads++;
  return route.fulfill({json:[]});
 });
 await page.getByRole('button',{name:'Create MCP key'}).click();
 await page.waitForLoadState('networkidle');
 const done=page.getByRole('button',{name:'Done',exact:true});
 await done.waitFor();
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 await page.waitForLoadState('networkidle');
 assert.ok(await done.isVisible());assert.equal(reads,1);
 await done.click();
 console.log('PASS: one-time key survives a stale list and focus changes');
 const site=await browser.newPage();
 await site.goto(siteUrl+'/first');
 await site.addScriptTag({url:origin+'/widget/'+other._id});
 const launcher=site.getByRole('button',{name:'Leave feedback'});
 await launcher.waitFor();
 await site.evaluate(()=>document.dispatchEvent(new Event('fieldnotes-extension-ready')));
 assert.equal(await launcher.isVisible(),false);
 await site.evaluate(()=>document.dispatchEvent(new Event('fieldnotes-extension-dismissed')));
 await launcher.click();
 const form=site.frameLocator('iframe');
 await form.getByLabel('Summary').fill('SPA test');
 await form.getByLabel('Email').fill('user@example.test');
 await site.evaluate(()=>history.pushState({},'', '/second'));
 await form.locator('button[type=submit]').first().click();
 await form.getByRole('alert').filter({hasText:'website changed'}).waitFor({timeout:6000});
 assert.equal(await store.db.collection('reports').countDocuments({title:'SPA test'}),0);
 await site.evaluate(()=>history.back());
 await site.waitForURL(siteUrl+'/first');
 await site.evaluate(()=>location.hash='details');
 await form.locator('button[type=submit]').first().click();
 await form.getByText('Thanks for your feedback!').waitFor({timeout:6000});
 console.log('PASS: widget blocks wrong page and preserves feedback draft');
 // Verify Show/Hide pins, clickable pins opening the issue thread, and threaded replies in the widget.
 const pinnedHeading=await store.createReport(auth.user,{
  projectId:String(other._id),page:siteUrl+'/first',title:'Pinned heading',description:'Heading text is clipped.',environment:'production',
  pin:{selector:'h1',x:0.5,y:0.5}
 });
 await store.addComment(auth.user,String(pinnedHeading._id),'Initial team note on the pin.');
 await store.createReport(auth.user,{
  projectId:String(other._id),page:siteUrl+'/second',title:'Second page pin',description:'Second page details.',environment:'production',
  pin:{selector:'h1',x:0.5,y:0.5}
 });
 await site.goto(siteUrl+'/first');
 await site.addScriptTag({url:origin+'/widget/'+other._id});
 await launcher.waitFor();
 await launcher.click();
 const togglePins=form.getByRole('button',{name:/Show pins/});
 await togglePins.waitFor({timeout:6000});
 await togglePins.click();
 await form.getByRole('button',{name:/Hide pins/}).waitFor();
 const pagePin=site.locator('.page-pin').first();
 await pagePin.waitFor({timeout:6000});
 // Close the drawer, then click the pin on the page to open the issue thread directly.
 await form.getByRole('button',{name:'Close feedback'}).click();
 assert.equal(await launcher.getAttribute('aria-expanded'),'false');
 await pagePin.click();
 assert.equal(await launcher.getAttribute('aria-expanded'),'true');
 await form.getByRole('heading',{name:/Pinned heading/}).waitFor({timeout:6000});
 await form.getByText('Heading text is clipped.').waitFor();
 await form.getByText('Initial team note on the pin.').waitFor();
 // Reply to the pin (top-level comment).
 await form.getByLabel('Add a comment').fill('Visitor note on pin');
 await form.getByRole('button',{name:'Comment'}).click();
 await form.getByText('Visitor note on pin').waitFor({timeout:6000});
 // Reply to a specific comment.
 await form.getByRole('button',{name:/^Reply to /}).first().click();
 await form.getByLabel('Your reply').fill('Nested reply to team note');
 await form.getByRole('button',{name:'Post reply'}).click();
 await form.getByText('Nested reply to team note').waitFor({timeout:6000});
 await form.getByRole('button',{name:'All issues'}).click();
 await form.getByRole('button',{name:/Hide pins/}).click();
 await pagePin.waitFor({state:'detached',timeout:6000});
 // Clicking a pinned issue on the current page focuses the pin and opens its thread.
 await form.getByRole('button',{name:'Open',exact:true}).click();
 await form.getByRole('link',{name:/Pinned heading/}).click();
 await site.locator('.issue-pin').waitFor({state:'visible',timeout:6000});
 await form.getByRole('heading',{name:/Pinned heading/}).waitFor({timeout:6000});
 await form.getByRole('button',{name:'All issues'}).click();
 // Clicking a pinned issue on another page navigates to that page with the pin hash, and clicking that pin opens the issue.
 await form.locator('summary').filter({hasText:'/second'}).click();
 await form.getByRole('link',{name:/Second page pin/}).click();
 await site.waitForURL((url:URL)=>url.pathname==='/second'&&url.hash.startsWith('#fieldnotes-pin='));
 await site.addScriptTag({url:origin+'/widget/'+other._id});
 const secondIssuePin=site.locator('.issue-pin');
 await secondIssuePin.waitFor({state:'visible',timeout:6000});
 await secondIssuePin.click();
 await form.getByRole('heading',{name:/Second page pin/}).waitFor({timeout:6000});
 await form.getByText('Second page details.').waitFor();
 console.log('PASS: widget show/hide pins, clickable pins opening issue threads, and threaded replies');
 console.log('PASS: dashboard filters, dialogs, review settings and theme preferences');
}finally{fixture.close();await browser?.close();if(app&&app.exitCode===null&&app.signalCode===null){
  const done=once(app,'exit');app.kill('SIGTERM');await done;
 }
 await client?.close();await mongo?.stop();}
