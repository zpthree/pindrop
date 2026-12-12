// Synthetic browser coverage for the built content script; no live accounts.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH?pathToFileURL(process.env.PLAYWRIGHT_PATH).href:'playwright');
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const script=await readFile('extension/dist/content.js','utf8');
try {
 for(const mode of ['plain','native','custom','native-later']){
  const page=await browser.newPage({viewport:{width:1280,height:900}});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('http://fixture.test/**',route=>route.fulfill({contentType:'text/html',body:`<html><body><input id="outside"><${mode==='custom'?'div role="dialog" aria-modal="true"':'dialog'} id="modal" style="padding:40px;${mode==='custom'?'position:fixed;left:80px;top:80px;background:white;border:1px solid;':''}"><input id="website-input"><button id="target" style="display:block;margin:40px;padding:25px">Website button</button></${mode==='custom'?'div':'dialog'}></body></html>`}));
  await page.goto('http://fixture.test/');
  await page.evaluate(mode=>{
   const modal=document.querySelector('#modal');
   if(mode==='native')modal.showModal();
   if(mode==='plain'||mode==='native-later')modal.show();
   if(mode==='custom'){
    document.querySelector('#website-input').focus();
    document.addEventListener('focusin',event=>{if(!modal.contains(event.target))document.querySelector('#website-input').focus();},true);
   }
   const attach=Element.prototype.attachShadow;Element.prototype.attachShadow=function(init){const root=attach.call(this,init);if(this.id==='fieldnote-extension')window.feedbackShadow=root;return root;};
   window.messageHandlers=[];window.sent=[];
   window.fixtureReport={_id:'r1',page:location.href,title:'Pinned issue',description:'Original feedback',status:'open',pin:{selector:'#target',x:0.5,y:0.5}};
   window.chrome={runtime:{onMessage:{addListener:fn=>window.messageHandlers.push(fn)},sendMessage:async(message)=>{
    window.sent.push(message);
    if(message.type==='detail')return {report:window.fixtureReport,comments:[],mentionable:[{_id:'u1',username:'alex',email:'alex@example.test'}]};
    if(message.type==='refresh')return {page:location.href,reports:[window.fixtureReport],projectName:'Fixture',environment:'test'};
    return {ok:true};
   }}};
  },mode);
  await page.addScriptTag({content:script});
  if(mode==='native-later')await page.evaluate(()=>{const modal=document.querySelector('#modal');modal.close();modal.showModal();});
  await page.evaluate(()=>window.messageHandlers.forEach(fn=>fn({type:'show',page:location.href,reports:[window.fixtureReport],projectName:'Fixture',environment:'test',pinsVisible:true})));
  // The drawer slides offscreen and becomes inert when closed.
  const sidebarState = () => page.evaluate(() => {
   const root = window.feedbackShadow;
   return {
    inert: root.querySelector('.feedback-panel').inert,
    open: root.querySelector('.drawer').classList.contains('open'),
    pins: root.querySelectorAll('.pin:not(.draft-pin):not(.cursor-pin)').length
   };
  });
  if(mode==='plain'){
   const branding=await page.evaluate(async()=>{
    const root=window.feedbackShadow;
    await document.fonts.ready;
    return {
     wordmark:root.querySelector('.extension-brand').textContent.trim(),
     heading:getComputedStyle(root.querySelector('h2')).fontFamily,
     radius:getComputedStyle(root.querySelector('.capture')).borderRadius,
     status:root.querySelector('.status-tag').textContent
    };
   });
   assert.equal(branding.wordmark,'pindrop');
   assert.match(branding.heading,/Rubik/);
   assert.equal(branding.radius,'8px');
   assert.equal(branding.status,'Open');
   for (const [theme, surface] of [['dark','rgb(34, 35, 38)'], ['light','rgb(255, 255, 255)']]) {
    const background = await page.evaluate(theme => {
     window.messageHandlers.forEach(fn => fn({type:'theme', theme}));
     return getComputedStyle(window.feedbackShadow.querySelector('.feedback-panel')).backgroundColor;
    }, theme);
    assert.equal(background, surface, theme + ' sidebar surface');
   }
  }
  // Closing and reopening the chat panel must never change pin visibility.
  await page.evaluate(()=>window.feedbackShadow.querySelector('.launcher').click());
  assert.deepEqual(await sidebarState(), {inert:true, open:false, pins:1});
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.launcher path').getAttribute('d')),await page.evaluate(()=>window.feedbackShadow.querySelector('.extension-brand path').getAttribute('d')));
  await page.evaluate(()=>window.feedbackShadow.querySelector('.launcher').click());
  await page.evaluate(()=>window.feedbackShadow.querySelector('.pins-toggle').click());
  await page.evaluate(()=>{window.feedbackShadow.querySelector('.launcher').click();window.feedbackShadow.querySelector('.launcher').click();});
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelectorAll('.pin:not(.draft-pin):not(.cursor-pin)').length),0);
  await page.evaluate(()=>window.feedbackShadow.querySelector('.pins-toggle').click());
  // Start pinning, select an actual website element, then type using Chromium.
  await page.evaluate(()=>Array.from(window.feedbackShadow.querySelectorAll('button')).find(button=>button.textContent==='Pin feedback').click());
  await page.locator('#target').click();
  await page.keyboard.type('Feedback title');
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('input[placeholder="What needs attention?"]').value),'Feedback title',mode+' title focus');
  await page.evaluate(()=>window.feedbackShadow.querySelector('textarea').focus());
  await page.keyboard.type('Description while website modal is open');
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('textarea').value),'Description while website modal is open',mode+' description focus');
  await page.evaluate(()=>Array.from(window.feedbackShadow.querySelectorAll('button')).find(button=>button.textContent==='Capture & submit').click());
  await page.waitForFunction(()=>window.sent.some(message=>message.type==='create'));
  assert.deepEqual(await page.evaluate(()=>{const message=window.sent.find(message=>message.type==='create');return {title:message.title,description:message.description,selector:message.pin.selector,page:message.expectedPage};}),{title:'Feedback title',description:'Description while website modal is open',selector:'#target',page:'http://fixture.test/'},mode+' pin submission');
  await page.waitForFunction(()=>Array.from(window.feedbackShadow.querySelectorAll('button')).some(button=>button.textContent==='Pin feedback'));
  // Existing pin comments also accept typing while the modal remains open.
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('.pin:not(.draft-pin):not(.cursor-pin)'));
  await page.evaluate(()=>window.feedbackShadow.querySelector('.pin:not(.draft-pin):not(.cursor-pin)').click());
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('.popover textarea'));
  await page.evaluate(()=>window.feedbackShadow.querySelector('.popover textarea').focus());
  await page.keyboard.type('Reply inside the modal');
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.popover textarea').value),'Reply inside the modal',mode+' reply focus');
  await page.keyboard.type(' @al');
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('[aria-label="Mention suggestions"] button'));
  await page.evaluate(()=>window.feedbackShadow.querySelector('[aria-label="Mention suggestions"] button').click());
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.popover textarea').value),'Reply inside the modal @alex ',mode+' mention insertion');
  if(mode==='native'||mode==='native-later'){
   await page.evaluate(()=>document.querySelector('#modal').close());
   await page.waitForFunction(()=>document.querySelector('#fieldnote-extension').parentElement===document.documentElement);
   assert.equal(await page.evaluate(()=>document.querySelector('#fieldnote-extension').matches(':popover-open')),true);
  }
  if(mode==='plain'){
   await page.evaluate(()=>{
    window.otherReport={...window.fixtureReport,_id:'r2',title:'Other page issue',page:'http://fixture.test/other'};
    window.messageHandlers.forEach(fn=>fn({type:'show',page:location.href,reports:[window.fixtureReport,window.otherReport],projectName:'Fixture',environment:'test',pinsVisible:true,panelOpen:true}));
   });
   assert.deepEqual(await page.evaluate(()=>Array.from(window.feedbackShadow.querySelectorAll('details')).map(d=>({page:d.dataset.page,open:d.open}))),[{page:'http://fixture.test/',open:true},{page:'http://fixture.test/other',open:false}]);
   assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelectorAll('.pin:not(.draft-pin):not(.cursor-pin)').length),1,'other-page pin must not match same selector on current page');
   await page.evaluate(()=>window.feedbackShadow.querySelectorAll('details .row')[1].click());
   assert.equal(await page.evaluate(()=>window.sent.at(-1).type),'navigate');
   await page.evaluate(()=>{
    history.pushState(null,'','/other');
    window.messageHandlers.forEach(fn=>fn({type:'show',page:location.href,reports:[window.fixtureReport,window.otherReport],projectName:'Fixture',environment:'test',pinsVisible:false,panelOpen:true}));
   });
   assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('details[open]').dataset.page),'http://fixture.test/other');
   assert.deepEqual(await sidebarState(), {inert:false, open:true, pins:0});
   await page.evaluate(()=>window.messageHandlers.forEach(fn=>fn({type:'show',page:location.href,reports:[window.fixtureReport,window.otherReport],projectName:'Fixture',environment:'test',pinsVisible:true,panelOpen:false})));
   assert.deepEqual(await sidebarState(), {inert:true, open:false, pins:1});
   await page.evaluate(()=>{
    window.resolvedReport={...window.otherReport,_id:'r3',title:'Resolved issue',status:'resolved'};
    window.messageHandlers.forEach(fn=>fn({type:'show',page:location.href,reports:[window.fixtureReport,window.otherReport,window.resolvedReport],projectName:'Fixture',environment:'test',pinsVisible:true,panelOpen:true}));
   });
   assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelectorAll('.pin:not(.draft-pin):not(.cursor-pin)').length),1,'resolved pin is hidden by default');
   assert.ok(await page.evaluate(()=>!Array.from(window.feedbackShadow.querySelectorAll('details .row')).some(b=>b.textContent.includes('Resolved issue'))),'resolved row is hidden by default');
   await page.evaluate(()=>window.feedbackShadow.querySelector('.resolved-toggle input').click());
   assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelectorAll('.pin:not(.draft-pin):not(.cursor-pin)').length),2,'toggling show resolved reveals resolved pin');
   assert.ok(await page.evaluate(()=>Array.from(window.feedbackShadow.querySelectorAll('details .row')).some(b=>b.textContent.includes('Resolved issue'))),'toggling show resolved reveals resolved row');
   console.log('PASS website accordion: current page expanded, other-page navigation, restored sidebar, hidden resolved by default, and independent pins');
  }
  assert.deepEqual(errors,[]);console.log('PASS '+mode+': independent pins and sidebar; title, description, and comment typing');
  await page.close();
 }
} finally {await browser.close();}
