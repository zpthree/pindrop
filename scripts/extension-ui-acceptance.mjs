// Synthetic browser coverage for the built content script; no live accounts.
import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(process.env.PLAYWRIGHT_PATH?pathToFileURL(process.env.PLAYWRIGHT_PATH).href:'playwright');
const browser=await chromium.launch({headless:true,ignoreDefaultArgs:['--hide-scrollbars'],args:['--no-sandbox']});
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
   window.fixtureReport={_id:'r1',page:location.href,title:'Pinned issue',description:'Original feedback',status:'open',hasScreenshot:true,pin:{selector:'#target',x:0.5,y:0.5}};
   window.chrome={runtime:{onMessage:{addListener:fn=>window.messageHandlers.push(fn)},sendMessage:async(message)=>{
    window.sent.push(message);
    if(message.type==='prepare-pins'){
     window.messageHandlers.forEach(fn=>fn({type:'show',page:location.href,reports:[window.fixtureReport],projects:[{_id:'p1',name:'Fixture'},{_id:'p2',name:'Other'}],projectId:'p1',pinsVisible:true}));
     return {ok:true};
    }
    if(message.type==='status')return {error:'Status unavailable'};
    if(message.type==='update-screenshot'){
     const controls=window.feedbackShadow.querySelectorAll('.popover,.pin,.pindrop-toolbar');
     window.hiddenDuringCapture=Array.from(controls).every(node=>getComputedStyle(node).visibility==='hidden');
     window.messageHandlers.forEach(fn=>fn({...message,type:'check-capture'},null,stable=>window.captureStable=stable));
     if(window.failCapture)return {error:'Capture unavailable'};
     return {ok:true};
    }
    if(message.type==='mentions'){
     if(window.failSearch){window.failSearch=false;return {error:'Temporary failure'};}
     if(window.searchGate)await window.searchGate;
     const guests=Array.from({length:43},(_,i)=>({email:'guest'+String(i).padStart(2,'0')+'@example.test',guest:true}))
      .filter(p=>p.email>message.after&&p.email.startsWith(message.query));
     return {guests:guests.slice(0,40),next:guests.length>40?guests[39].email:undefined};
    }
    if(message.type==='detail'){
     const mentionable=[{_id:'u1',username:'alex',email:'alex@example.test'}];
     if(mode==='plain')for(let i=0;i<40;i++)mentionable.push({_id:'z'+i,username:'zed'+i,email:'zed'+i+'@example.test'});
     return {report:window.fixtureReport,comments:[],mentionable};
    }
    if(message.type==='refresh'&&window.failRefresh)throw Error('Refresh unavailable');
    if(message.type==='refresh')return {page:location.href,reports:[window.fixtureReport],projectName:'Fixture',projects:[{_id:'p1',name:'Fixture'},{_id:'p2',name:'Other'}],projectId:'p1',environment:'test'};
    return {ok:true};
   }}};
  },mode);
  await page.addScriptTag({content:script});
  const toggle=()=>page.evaluate(()=>window.messageHandlers.forEach(fn=>fn({type:'toggle-toolbar'})));
  await toggle();
  assert.deepEqual(await page.evaluate(()=>Array.from(window.feedbackShadow.querySelectorAll('button:not([hidden])'),b=>b.ariaLabel||b.textContent)),['Settings','Close','Drop pin','Show pins']);
  assert.equal(await page.evaluate(()=>window.sent.length),0);
  await toggle();
  assert.equal(await page.locator('#fieldnote-extension').count(),0);
  await toggle();
  await page.evaluate(()=>window.feedbackShadow.querySelector('.pindrop-toolbar button[aria-label="Close"]').click());
  assert.equal(await page.locator('#fieldnote-extension').count(),0);
  if(mode==='native-later')await page.evaluate(()=>{const modal=document.querySelector('#modal');modal.close();modal.showModal();});
  await toggle();
  const clickControl=label=>page.evaluate(label=>Array.from(window.feedbackShadow.querySelectorAll('.pindrop-toolbar button')).find(b=>(b.ariaLabel||b.textContent)===label).click(),label);
  const pinCount=()=>page.evaluate(()=>window.feedbackShadow.querySelectorAll('button.pin').length);
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.launcher,.drawer,details,.feedback-panel')),null);
  if(mode==='plain'){
   await clickControl('Show pins');
   assert.equal(await pinCount(),1);
   await page.evaluate(()=>window.feedbackShadow.querySelector('.pindrop-toolbar .fn-select').click());
   await page.keyboard.type('oth');
   assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('[role=option]')?.textContent),'Other');
   await page.keyboard.press('Escape');
  }
  await clickControl('Drop pin');
  assert.equal(await page.evaluate(()=>window.sent[0].type),'prepare-pins');
  await page.keyboard.press('Escape');
  assert.equal(await pinCount(),1);
  await clickControl('Hide pins');
  assert.equal(await pinCount(),0);
  await page.evaluate(()=>{window.failRefresh=true;});
  await clickControl('Show pins');
  assert.equal(await pinCount(),0);
  await page.evaluate(()=>{window.failRefresh=false;window.fixtureReport.title='Updated by teammate';});
  await clickControl('Show pins');
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('button.pin')?.title),'Updated by teammate');
  assert.equal(await page.evaluate(async()=>{
   const pin=window.feedbackShadow.querySelector('button.pin');
   pin.focus();
   document.body.append(document.createTextNode('Layout changed'));
   window.dispatchEvent(new Event('scroll'));
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   return pin.isConnected&&window.feedbackShadow.activeElement===pin;
  }),true,'layout changes preserve the focused pin');
  assert.equal(await pinCount(),1);
  await clickControl('Drop pin');
  await clickControl('Cancel');
  assert.equal(await pinCount(),1);
  await clickControl('Hide pins');
  await clickControl('Drop pin');
  await clickControl('Cancel');
  assert.equal(await pinCount(),0);
  await clickControl('Drop pin');
  if(mode==='plain'){
   const {x,y}=await page.locator('#target').boundingBox();
   await page.evaluate(()=>{window.targetClicks=0;document.querySelector('#target').onclick=()=>window.targetClicks++;});
   const drag=async()=>{
    await page.mouse.move(x+85,y+45);
    await page.mouse.down();
    await page.mouse.move(x+15,y+10,{steps:5});
    assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.pin-selection').offsetWidth),70);
   };
   await drag();
   await page.keyboard.press('Escape');
   await page.mouse.up();
   assert.equal(await page.evaluate(()=>!!window.feedbackShadow.querySelector('.pin-selection,.composer')),false);
   await clickControl('Drop pin');
   await drag();
   await page.mouse.up();
   assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelectorAll('.draft-pin .pin-selection').length),1);
   await page.keyboard.type('Area feedback');
   await page.evaluate(()=>window.failRefresh=true);
   await page.evaluate(()=>Array.from(window.feedbackShadow.querySelectorAll('button')).find(b=>b.textContent==='Capture & submit').click());
   await page.waitForFunction(()=>window.feedbackShadow.querySelector('.error')?.textContent.includes('Feedback saved'));
   assert.equal(await page.evaluate(()=>window.sent.filter(m=>m.type==='create').length),1);
   assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.composer input')),null);
   await page.evaluate(()=>{window.failRefresh=false;window.feedbackShadow.querySelector('.composer button').click();});
   const area=await page.evaluate(()=>window.sent.splice(window.sent.findIndex(m=>m.type==='create'),1)[0]);
   assert.equal(area.pin.selector,'#target');
   assert.equal(area.screenshotPin.width,70/1280);
   assert.equal(area.screenshotPin.height,35/900);
   assert.equal(await page.evaluate(()=>window.targetClicks),0);
   await clickControl('Drop pin');
  }
  await page.locator('#target').click();
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.pin-selection')),null);
  await page.keyboard.type('Feedback title');
  assert.ok(await page.evaluate(()=>{
   const root=window.feedbackShadow;
   return root.querySelector('.composer').getBoundingClientRect().top>=root.querySelector('.pindrop-toolbar').getBoundingClientRect().bottom;
  }),'composer clears the multi-project toolbar');
  await page.evaluate(()=>window.feedbackShadow.querySelector('.composer .fn-select').click());
  await page.keyboard.type('oth');
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelectorAll('.fn-select-menu:not([hidden]) [role=option]').length),1);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('input[placeholder="What needs attention?"]').value),'Feedback title',mode+' title focus');
  await page.evaluate(()=>window.feedbackShadow.querySelector('textarea').focus());
  await page.keyboard.type('Description while website modal is open');
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('textarea').value),'Description while website modal is open',mode+' description focus');
  if(mode==='plain'){
   await page.evaluate(()=>{
    const visit=path=>{
     history.pushState(null,'',path);
     window.messageHandlers.forEach(fn=>fn({type:'show',page:location.href,reports:[window.fixtureReport],projects:[{_id:'p1',name:'Fixture'},{_id:'p2',name:'Other'}],projectId:'p1',pinsVisible:true}));
    };
    visit('/another');
    if(window.feedbackShadow.querySelector('.composer'))throw Error('Draft leaked across pages');
    visit('/');
   });
   assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.composer textarea').value),'Description while website modal is open');
  }
  await page.evaluate(()=>Array.from(window.feedbackShadow.querySelectorAll('button')).find(button=>button.textContent==='Capture & submit').click());
  await page.waitForFunction(()=>window.sent.some(message=>message.type==='create'));
  assert.deepEqual(await page.evaluate(()=>{const message=window.sent.find(message=>message.type==='create');return {title:message.title,description:message.description,selector:message.pin.selector,page:message.expectedPage};}),{title:'Feedback title',description:'Description while website modal is open',selector:'#target',page:'http://fixture.test/'},mode+' pin submission');
  assert.equal(await page.evaluate(()=>window.sent.find(m=>m.type==='create').projectId),'p2');
  await page.waitForFunction(()=>!window.feedbackShadow.querySelector('.composer'));
  // Existing pin comments also accept typing while the modal remains open.
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('.pin:not(.draft-pin):not(.cursor-pin)'));
  await page.evaluate(()=>window.feedbackShadow.querySelector('.pin:not(.draft-pin):not(.cursor-pin)').click());
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('.popover textarea'));
  assert.equal(await page.evaluate(()=>window.sent.some(message=>message.type==='update-screenshot')),false);
  const recapture=fail=>page.evaluate(fail=>{
   window.failCapture=fail;
   const button=window.feedbackShadow.querySelector('.screenshot-action button');
   if(button.textContent!=='Update screenshot')throw Error('Missing screenshot update action');
   button.click();
  },fail);
  await recapture(true);
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('.screenshot-action .error')?.textContent==='Capture unavailable');
  assert.equal(await page.evaluate(()=>getComputedStyle(window.feedbackShadow.querySelector('.popover')).visibility),'visible');
  await recapture(false);
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('.screenshot-action .notice'));
  const capture=await page.evaluate(()=>({
   hidden:window.hiddenDuringCapture,stable:window.captureStable,
   message:window.sent.filter(message=>message.type==='update-screenshot').at(-1)
  }));
  assert.ok(capture.hidden&&capture.stable);
  assert.equal(capture.message.id,'r1');
  assert.deepEqual(capture.message.viewport,await page.evaluate(()=>({width:innerWidth,height:innerHeight,scrollX,scrollY})));
  await page.evaluate(()=>{
   const status=window.feedbackShadow.querySelector('select[aria-label="Feedback status"]');
   status.value='resolved';status.dispatchEvent(new Event('change'));
  });
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('.popover .error')?.textContent==='Status unavailable');
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.popover .fn-select-label').textContent),'Open');
  await page.evaluate(()=>window.feedbackShadow.querySelector('.popover textarea').focus());
  await page.keyboard.type('Reply inside the modal');
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.popover textarea').value),'Reply inside the modal',mode+' reply focus');
  await page.keyboard.type(' @al');
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('[aria-label="Mention suggestions"] button'));
  const position=await page.evaluate(async()=>{
   const root=window.feedbackShadow,input=root.querySelector('.popover textarea');
   const menu=root.querySelector('[aria-label="Mention suggestions"]');
   const original=input.value,first=menu.getBoundingClientRect();
   input.value='Line one\n@al';input.dispatchEvent(new Event('input'));
   const second=menu.getBoundingClientRect();
   input.value='wrapped text '.repeat(50)+'@al';input.dispatchEvent(new Event('input'));
   input.scrollTop=input.scrollHeight;input.dispatchEvent(new Event('scroll'));
   if(!menu.matches(':popover-open'))throw Error('Missing picker at wrapped trigger');
   input.scrollTop=0;input.dispatchEvent(new Event('scroll'));
   if(menu.matches(':popover-open'))throw Error('Picker stayed open for scrolled-out trigger');
   input.value=original;input.dispatchEvent(new Event('input'));
   input.blur();window.dispatchEvent(new Event('resize'));
   if(menu.matches(':popover-open'))throw Error('Picker reopened after blur');
   input.focus();
   // The resize also moves the pinned card on the next frame.
   await new Promise(requestAnimationFrame);
   const moved=menu.getBoundingClientRect(),box=input.getBoundingClientRect();
   if(moved.top<box.top||moved.top>box.bottom)throw Error('Picker did not follow the moved card');
   const button=menu.querySelector('button').getBoundingClientRect();
   return {dx:first.left-second.left,dy:second.top-first.top,x:button.left+button.width/2,y:button.top+button.height/2};
  });
  assert.ok(position.dx>50&&position.dy>10,mode+' picker follows the @ across lines '+JSON.stringify(position));
  await page.mouse.click(position.x,position.y);
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.popover textarea').value),'Reply inside the modal @alex ',mode+' mention insertion');
  assert.equal(await page.evaluate(()=>{
   const root=window.feedbackShadow,input=root.querySelector('.popover textarea');
   input.value='Hello @al world';
   input.setSelectionRange(9,9);
   input.dispatchEvent(new Event('input'));
   input.setSelectionRange(1,1);
   input.dispatchEvent(new KeyboardEvent('keyup',{key:'Home'}));
   if(root.querySelector('[aria-label="Mention suggestions"] button'))throw Error('Stale suggestion');
   input.setSelectionRange(9,9);input.click();
   root.querySelector('[aria-label="Mention suggestions"] button').click();
   input.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter'}));
   if(root.querySelector('.mention-menu:popover-open'))throw Error('Picker reopened before whitespace');
   return input.value;
  }),'Hello @alex world');
  if(mode==='native'){
   const press=await page.evaluate(()=>{
    const root=window.feedbackShadow,input=root.querySelector('.popover textarea');
    window.searchGate=new Promise(resolve=>window.resumeSearch=resolve);
    input.value='Held @';input.dispatchEvent(new Event('input'));
    const box=root.querySelector('.mention-menu button').getBoundingClientRect();
    return {x:box.left+10,y:box.top+10};
   });
   await page.mouse.move(press.x,press.y);
   await page.mouse.down();
   await page.evaluate(()=>{window.resumeSearch();window.searchGate=null;});
   await page.waitForFunction(()=>window.feedbackShadow.querySelector('.mention-menu:popover-open')?.lastElementChild?.textContent==='More');
   await page.mouse.up();
   assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.popover textarea').value),'Held @alex ');
   // A context menu or a lost pointerup must not hold back results. An
   // eventual cancel/release must leave focus wherever the user moved it.
   for(const button of [2,0]){
    await page.evaluate(button=>{
     const root=window.feedbackShadow,input=root.querySelector('.popover textarea');
     input.value='Lost '+button+' @';input.dispatchEvent(new Event('input'));
     const target=root.querySelector('.mention-menu button');
     target.dispatchEvent(new PointerEvent('pointerdown',{button,bubbles:true,isPrimary:true}));
     if(button===2)target.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}));
    },button);
    await page.waitForFunction(()=>window.feedbackShadow.querySelector('.mention-menu:popover-open')?.lastElementChild?.textContent==='More');
    await page.evaluate(button=>{
     const root=window.feedbackShadow,close=root.querySelector('.popover-close');
     close.focus();
     if(root.querySelector('.mention-menu:popover-open'))throw Error('Menu stuck open after blur');
     window.dispatchEvent(new PointerEvent(button?'pointerup':'pointercancel',{button}));
     if(root.activeElement!==close)throw Error('Release stole focus');
     root.querySelector('.popover textarea').focus();
    },button);
   }
   await page.evaluate(()=>{
    const root=window.feedbackShadow,input=root.querySelector('.popover textarea');
    input.value='Hello @alex world';input.dispatchEvent(new Event('input'));
    window.failSearch=true;
   });
  }
  await page.keyboard.press('End');
  await page.keyboard.type(' @');
  if(mode==='native'){
   await page.waitForFunction(()=>window.feedbackShadow.querySelector('.mention-menu')?.lastElementChild?.textContent==='Retry guest search');
   await page.evaluate(()=>window.feedbackShadow.querySelector('.mention-menu').lastElementChild.click());
  }
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('.mention-menu')?.lastElementChild?.textContent==='More');
  if(mode==='plain'){
   await page.evaluate(()=>{
    const menu=window.feedbackShadow.querySelector('.mention-menu');
    if(menu.children.length!==41||menu.children[39].textContent!=='@zed38')throw Error('Expected 40 accounts before More');
    menu.lastElementChild.click();
   });
   await page.waitForFunction(()=>window.feedbackShadow.querySelector('.mention-menu')?.lastElementChild?.textContent==='More');
  }
  const padding=await page.evaluate(()=>{
   const root=window.feedbackShadow,menu=root.querySelector('.mention-menu');
   const offset=menu.firstElementChild.textContent==='Previous'?1:0;
   if(menu.children[offset].textContent!==(offset?'@zed39':'@alex')||menu.children[offset+1].textContent!=='@guest00@example.test')throw Error('Expected accounts before guests');
   const bounds=menu.getBoundingClientRect();
   if(bounds.height>221||menu.scrollHeight<=menu.clientHeight)throw Error('Picker should scroll');
   const gutter=menu.offsetWidth-menu.clientWidth-2;
   return {x:bounds.left+3,y:bounds.top+20,thumb:gutter?bounds.right-1-gutter/2:null};
  });
  if(padding.thumb!==null){
   await page.mouse.move(padding.thumb,padding.y);
   await page.mouse.down();
   await page.mouse.move(padding.thumb,padding.y+70,{steps:10});
   await page.mouse.up();
   await page.waitForFunction(()=>window.feedbackShadow.querySelector('.mention-menu:popover-open')?.scrollTop>0);
   await page.evaluate(()=>window.feedbackShadow.querySelector('.mention-menu').scrollTop=0);
  }
  await page.mouse.click(padding.x,padding.y);
  await page.mouse.wheel(0,200);
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('.mention-menu:popover-open')?.scrollTop>0);
  await page.evaluate(()=>{
   const root=window.feedbackShadow,menu=root.querySelector('.mention-menu'),input=root.querySelector('.popover textarea');
   if(root.activeElement!==input)throw Error('Padding click lost the caret');
   const scroller=root.querySelector('.popover-content');
   scroller.style.maxHeight='160px';scroller.scrollTop=0;scroller.dispatchEvent(new Event('scroll'));
   if(menu.matches(':popover-open'))throw Error('Clipped picker still visible');
   scroller.style.maxHeight='';scroller.dispatchEvent(new Event('scroll'));
   if(!menu.matches(':popover-open'))throw Error('Picker did not return');
   menu.lastElementChild.click();
  });
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('.mention-menu')?.lastElementChild?.textContent==='@guest42@example.test');
  if(mode==='plain'){
   await page.evaluate(()=>window.feedbackShadow.querySelector('.mention-menu button').click());
   await page.waitForFunction(()=>window.feedbackShadow.querySelector('.mention-menu')?.lastElementChild?.textContent==='More');
   await page.evaluate(()=>{
    const menu=window.feedbackShadow.querySelector('.mention-menu');
    if(menu.children[1].textContent!=='@zed39')throw Error('Previous skipped last account page');
    menu.firstElementChild.click();
    if(menu.firstElementChild.textContent!=='@alex')throw Error('Previous skipped first account page');
   });
  }
  await page.keyboard.press('Escape');
  await page.keyboard.press('Shift');
  assert.equal(await page.evaluate(()=>{
   const root=window.feedbackShadow;
   window.dispatchEvent(new Event('resize'));
   if(root.querySelector('.mention-menu:popover-open'))throw Error('Escape did not persist');
   return root.querySelector('.popover textarea')?.value;
  }),'Hello @alex world @');
  // A guest-only query has a short debounce with no visible rows.
  await page.keyboard.type('G');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.popover textarea')?.value),'Hello @alex world @G');
  await page.keyboard.type('UEST42');
  await page.waitForFunction(()=>window.feedbackShadow.querySelector('.mention-menu:popover-open button')?.textContent==='@guest42@example.test');
  await page.evaluate(()=>window.feedbackShadow.querySelector('.mention-menu button').click());
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.popover textarea').value),'Hello @alex world @guest42@example.test ');
  await clickControl('Hide pins');
  assert.equal(await pinCount(),0);
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelector('.popover')),null);
  await clickControl('Show pins');
  await clickControl('Close');
  await page.evaluate(()=>{
   const other={...window.fixtureReport,_id:'r2',page:'http://fixture.test/other'};
   const resolved={...window.fixtureReport,_id:'r3',status:'resolved'};
   window.messageHandlers.forEach(fn=>fn({type:'show',page:location.href,reports:[window.fixtureReport,other,resolved]}));
  });
  assert.equal(await page.evaluate(()=>window.feedbackShadow.querySelectorAll('button').length),1);
  if(mode==='native'||mode==='native-later'){
   await page.evaluate(()=>document.querySelector('#modal').close());
   await page.waitForFunction(()=>document.querySelector('#fieldnote-extension').parentElement===document.documentElement);
   assert.equal(await page.evaluate(()=>document.querySelector('#fieldnote-extension').matches(':popover-open')),true);
  }
  if(mode==='plain'){
   await page.evaluate(()=>{
    const list=document.createElement('div');
    list.id='rows';
    list.style.cssText='position:absolute;left:30px;top:400px;width:250px;height:200px;overflow:auto;border:2px solid';
    list.innerHTML=Array.from({length:40},(_,i)=>'<div style="height:50px">Row '+i+'</div>').join('');
    document.body.append(list);
    list.scrollTop=500;
    window.messageHandlers.forEach(fn=>fn({type:'begin-pin'}));
   });
   // A rectangle inside one row can be inside the viewport but clipped by the list.
   await page.mouse.move(60,465);
   await page.mouse.down();
   await page.mouse.move(150,485,{steps:6});
   await page.mouse.up();
   await page.locator('#rows').evaluate(list=>list.scrollTop=650);
   await page.waitForFunction(()=>window.feedbackShadow.querySelector('.draft-pin')?.style.visibility==='hidden',null,{timeout:3000});
   await page.evaluate(()=>{
    const root=window.feedbackShadow;
    root.querySelector('input[placeholder="What needs attention?"]').value='Clipped row';
    Array.from(root.querySelectorAll('button')).find(b=>b.textContent==='Capture & submit').click();
   });
   await page.waitForFunction(()=>window.sent.some(m=>m.title==='Clipped row'),null,{timeout:3000});
   assert.ok(await page.locator('#rows').evaluate(list=>list.scrollTop<550));
   await page.evaluate(()=>{
    document.querySelector('#rows').scrollTop=500;
    window.messageHandlers.forEach(fn=>fn({type:'begin-pin'}));
   });
   await page.mouse.move(60,482);
   await page.mouse.down();
   await page.mouse.move(150,542,{steps:6});
   await page.mouse.up();
   const markerTop=()=>page.evaluate(()=>parseFloat(window.feedbackShadow.querySelector('.draft-pin').style.top));
   assert.equal(await markerTop(),482);
   await page.locator('#rows').evaluate(list=>list.scrollTop+=50);
   await page.waitForFunction(()=>parseFloat(window.feedbackShadow.querySelector('.draft-pin').style.top)===432,null,{timeout:3000});
   await page.locator('#rows').evaluate(list=>list.scrollTop+=150);
   await page.waitForFunction(()=>window.feedbackShadow.querySelector('.draft-pin').style.visibility==='hidden',null,{timeout:3000});
   await page.keyboard.press('Escape');
   await page.evaluate(()=>{
    const list=document.querySelector('#rows');
    list.scrollTop=0;
    const area={...window.fixtureReport,pin:{selector:'#rows',scrollContent:true,x:.1,y:580/2000,width:.2,height:60/2000}};
    window.messageHandlers.forEach(fn=>fn({type:'show',page:location.href,reports:[area],focusReport:area._id}));
   });
   await page.waitForFunction(()=>document.querySelector('#rows').scrollTop===510,null,{timeout:3000});
   await page.evaluate(()=>{
    document.querySelector('#rows').remove();
    const nested=document.createElement('section');
    nested.style.cssText='margin-top:1800px;height:300px;overflow:auto';
    nested.innerHTML='<div id="tall" style="height:6000px"></div>';
    document.body.append(nested);
    const area={...window.fixtureReport,pin:{selector:'#tall',x:.1,y:.03,width:.1,height:.01}};
    window.messageHandlers.forEach(fn=>fn({type:'show',page:location.href,reports:[area],focusReport:area._id}));
   });
   await page.waitForFunction(()=>{
    const rect=document.querySelector('#tall').getBoundingClientRect();
    const container=document.querySelector('#tall').parentElement.getBoundingClientRect();
    const y=rect.top+rect.height*.035;
    return y>0&&y<innerHeight&&y>container.top&&y<container.bottom;
   },null,{timeout:4000});
  }
  if(mode==='plain'){
   await page.evaluate(()=>{
    const target=document.querySelector('#tall');
    target.parentElement.scrollTop=5000;
    location.hash='fieldnotes-pin='+encodeURIComponent(JSON.stringify({selector:'#tall',x:.2,y:.03}));
   });
   await page.waitForFunction(()=>document.querySelector('#tall').parentElement.scrollTop<100,null,{timeout:4000});
  }
  if(mode==='plain'){
   await page.evaluate(()=>{
    const first='1'.repeat(24),second='2'.repeat(24);
    const projects=[{_id:first,name:'First'},{_id:second,name:'Second'}];
    const report={...window.fixtureReport,_id:'a'.repeat(24),projectId:first,feedbackNumber:1};
    const linked={...report,projectId:second,_id:'b'.repeat(24),title:'Second project feedback'};
    const previous=chrome.runtime.sendMessage;
    chrome.runtime.sendMessage=async msg=>{
     if(msg.type==='view-project'&&msg.projectId===first){
      if(window.rejectProject)return {error:'Project unavailable'};
      return {page:'http://fixture.test/stale',projects,projectId:first,reports:[report]};
     }
     if(msg.type==='view-project')return {page:location.href,projects,projectId:second,reports:[linked]};
     if(msg.type==='detail'){window.opened=msg.id;return {report:linked,comments:[]};}
     return previous(msg);
    };
    window.messageHandlers.forEach(fn=>fn({type:'show',page:location.href,reports:[report],projects,projectId:first}));
    location.hash='fieldnotes-pin='+encodeURIComponent(JSON.stringify({...report.pin,feedbackNumber:1,projectId:second,reportId:linked._id}));
   });
   await page.waitForFunction(()=>window.opened,null,{timeout:4000});
   assert.equal(await page.evaluate(()=>window.opened),'b'.repeat(24));
   await toggle();
   await clickControl('Hide pins');
   for(const reject of [false,true]){
    const state=await page.evaluate(async reject=>{
     window.rejectProject=reject;
     const select=window.feedbackShadow.querySelector('select[aria-label="View pins for project"]');
     select.value='1'.repeat(24);
     await select.onchange(new Event('change'));
     return [select.value,select.nextElementSibling.querySelector('.fn-select-label').textContent];
    },reject);
    assert.deepEqual(state,['2'.repeat(24),'Second']);
    if(reject)await page.keyboard.press('Escape');
   }
   await page.evaluate(()=>{
    window.sent=[];window.opened=null;
    const link=JSON.parse(decodeURIComponent(location.hash.split('=')[1]));
    location.hash='fieldnotes-pin='+encodeURIComponent(JSON.stringify({...link,feedbackNumber:2}));
   });
   await page.waitForFunction(()=>window.opened,null,{timeout:4000});
   assert.ok(await page.evaluate(()=>window.sent.some(m=>m.type==='visibility'&&m.visible)));
   await clickControl('Hide pins');
   assert.equal(await pinCount(),0);
   await clickControl('Drop pin');
   await page.evaluate(()=>{
    const target=document.createElement('button');target.id='x'.repeat(1001);
    document.body.append(target);target.click();
   });
   assert.ok(await page.evaluate(()=>!!window.feedbackShadow.querySelector('.composer input')),'long ID falls back to a short structural selector');
   await page.keyboard.press('Escape');
   await clickControl('Drop pin');
   await page.evaluate(()=>{
    let node=document.body;
    for(let i=0;i<70;i++)node=node.appendChild(document.createElement('div'));
    const target=node.appendChild(document.createElement('button'));
    target.textContent='Deeply nested';target.click();
   });
   assert.match(await page.evaluate(()=>window.feedbackShadow.querySelector('.error')?.textContent),/Cannot anchor/);
  }
  assert.deepEqual(errors,[]);console.log('PASS '+mode+': pin capture, cancellation, comments and page filtering');
  await page.close();
 }
} finally {await browser.close();}

// Load the unpacked extension on a synthetic page within its configured host permission.
const extension=process.cwd()+'/extension/dist';
const context=await chromium.launchPersistentContext('',{
 channel:'chromium',headless:true,
 args:['--no-sandbox','--disable-extensions-except='+extension,'--load-extension='+extension]
});
try {
 const manifest=JSON.parse(await readFile(extension+'/manifest.json','utf8'));
 const url=manifest.host_permissions[0].replace('*','toolbar-test');
 const page=await context.newPage();
 await page.route(url,route=>route.fulfill({contentType:'text/html',body:'<body style="height:3000px"><input id="outside"></body>'}));
 await page.goto(url);
 const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
 await worker.evaluate(async url=>{
  const tab=(await chrome.tabs.query({})).find(tab=>tab.url===url);
  await chrome.scripting.executeScript({target:{tabId:tab.id},files:['content.js']});
  await chrome.tabs.sendMessage(tab.id,{type:'toggle-toolbar'},{frameId:0});
 },url);
 const host=page.locator('#fieldnote-extension');
 await host.waitFor({state:'attached',timeout:5000});
 const cdp=await context.newCDPSession(page);
 const {root}=await cdp.send('DOM.getDocument',{depth:-1,pierce:true});
 const find=(node,match)=>match(node)?node:[...node.children||[],...node.shadowRoots||[]].map(child=>find(child,match)).find(Boolean);
 const toolbar=find(root,n=>n.attributes?.includes('pindrop-toolbar'));
 assert.ok(toolbar);
 const box=async node=>(await cdp.send('DOM.getBoxModel',{nodeId:node.nodeId})).model.border;
 const bounds=await box(toolbar);
 assert.equal(bounds[1],16);
 assert.equal(bounds[2],page.viewportSize().width-16);
 await page.locator('#outside').fill('Still interactive');
 await page.evaluate(()=>scrollTo(0,500));
 assert.deepEqual(await box(toolbar),bounds);
 const click=async label=>{
  const button=find(toolbar,n=>n.nodeName==='BUTTON'&&(n.attributes?.includes(label)||n.children?.[0]?.nodeValue===label));
  const [x,y,,,right,bottom]=await box(button);
  await page.mouse.click((x+right)/2,(y+bottom)/2);
 };
 await click('Drop pin');
 const hint=find(toolbar,n=>n.attributes?.includes('toolbar-hint'));
 const {object}=await cdp.send('DOM.resolveNode',{nodeId:hint.nodeId});
 const {result}=await cdp.send('Runtime.callFunctionOn',{
  objectId:object.objectId,awaitPromise:true,returnByValue:true,
  functionDeclaration:`function(){
   if(this.textContent)return this.textContent;
   return new Promise(resolve=>{
    const observer=new MutationObserver(()=>{observer.disconnect();resolve(this.textContent);});
    observer.observe(this,{childList:true});
    setTimeout(()=>{observer.disconnect();resolve(this.textContent);},3000);
   });
  }`
 });
 assert.match(result.value,/Sign in through Settings/);
 const options=context.waitForEvent('page',{timeout:5000});
 await click('Settings');
 const tab=await options;
 await tab.getByRole('button',{name:'Sign in',exact:true}).waitFor({timeout:5000});
 await page.bringToFront();
 await click('Close');
 await host.waitFor({state:'detached',timeout:5000});
 console.log('PASS on-page toolbar: placement, scrolling, settings and close');
 // Use a generated two-page PDF and simulated account responses in the real viewer.
 const file=await context.newPage();
 const blocked=[];
 const watchLocalErrors=page=>page.on('console',entry=>{
  if(entry.text().includes('Not allowed to load local resource'))blocked.push(entry.text());
 });
 watchLocalErrors(file);
 file.setDefaultTimeout(6000);
 await file.setContent('<p>First sheet</p><p style="break-before:page">Second sheet</p>');
 const bytes=await file.pdf();
 const filename='Quarterly review of website and print assets with additional notes for the design team.pdf';
 await file.addInitScript(filename=>{
  const reports=[{_id:'resolved',title:'Earlier file note',feedbackNumber:3,status:'resolved'}];
  chrome.runtime.sendMessage=async message=>{
   if(message.type==='pdf-context'){
    const projects=[{_id:'p1',name:'First'},{_id:'p2',name:'Fixture'}];
    if(window.created)projects.push(window.created);
    const projectId=message.projectId||'p1';
    return {page:'file:///fixture/'+encodeURIComponent(filename),projects,projectId,projectName:projects.find(p=>p._id===projectId).name,canCreateProjects:true,reports};
   }
   if(message.type==='pdf-create-project')return window.created={_id:'p3',name:message.name};
   if(message.type==='pdf-mentions')return {guests:[{guest:true,email:'alice@example.test'}].filter(p=>p.email.startsWith(message.query))};
   if(message.type==='pdf-detail')return {report:reports.find(item=>item._id===message.id),comments:[{body:'Review this section.'}],mentionable:[{username:'alex'}]};
   if(message.type==='pdf-update-screenshot'){window.updatedShot=message;return {ok:true};}
   if(message.type==='pdf-create'){
    reports.push({...message,_id:'2',title:'Second page note',feedbackNumber:2,status:'in_progress',pdfPin:{...message.pdfPin,pageNumber:2,y:.5}});
    reports.push({...message,_id:'1',feedbackNumber:1,status:'open'});
    window.savedPin=message;
    return {ok:true};
   }
   throw new Error('Unexpected viewer message '+message.type);
  };
 },filename);
 await file.goto(new URL('pdf.html',worker.url()).href);

 const picker=file.locator('input[type=file]');
 await picker.setInputFiles({name:'wrong.pdf',mimeType:'application/pdf',buffer:bytes});
 await file.getByText('Choose the same file named in the URL above.').waitFor();
 assert.equal(await picker.inputValue(),'');
 await picker.setInputFiles({name:filename,mimeType:'application/pdf',buffer:bytes});
 await file.locator('#pdf-page-1 canvas').waitFor();
 await file.locator('#pdf-page-1 .loading').waitFor({state:'detached'});
 const control=name=>file.getByRole('button',{name,exact:true});
 assert.equal(await file.getByRole('group',{name:'Appearance'}).count(),0);
 await control('Settings').waitFor();
 for(const [name,theme] of [['Dark','dark'],['Auto','system']]){
  await tab.getByRole('radio',{name,exact:true}).click({timeout:5000});
  await file.waitForFunction(value=>document.documentElement.dataset.theme===value,theme);
 }
 await file.bringToFront();
 const checkHeader=async width=>{
  await file.setViewportSize({width,height:860});
  const layout=await file.evaluate(()=>{
   const controls=document.querySelector('nav').getBoundingClientRect();
   const name=document.querySelector('.file-info b');
   return {center:controls.x+controls.width/2,truncated:name.scrollWidth>name.clientWidth,
    name:name.textContent,overflow:document.documentElement.scrollWidth>innerWidth};
  });
  assert.ok(Math.abs(layout.center-width/2)<1,JSON.stringify({width,layout}));
  assert.equal(layout.truncated,true);assert.equal(layout.name,filename);assert.equal(layout.overflow,false);
  assert.equal(await file.locator('.toolbar-host,.pindrop-toolbar').count(),0);
  assert.equal(await file.locator('aside').getByRole('button',{name:'Drop pin'}).count(),1);
 };
 for(const width of [320,390,768,980,1280])await checkHeader(width);
 await control('Zoom in').click();
 await file.getByText('125%',{exact:true}).waitFor();
 await control('Zoom out').click();
 await file.locator('#pdf-page-1 .loading').waitFor({state:'detached'});
 await control('Drop pin').click();
 await control('Cancel pin').click();
 await control('Drop pin').click();
 await file.locator('#pdf-page-1 canvas').click({position:{x:160,y:205}});
 assert.equal(await file.locator('.pin-selection').count(),0);
 await control('Cancel').click();
 await control('Drop pin').click();
 const sheet=await file.locator('#pdf-page-1 canvas').boundingBox();
 await file.mouse.move(sheet.x+50,sheet.y+60);
 await file.mouse.down();
 await file.mouse.move(sheet.x+170,sheet.y+140,{steps:4});
 await file.mouse.up();
 await file.locator('#pdf-page-1 .pin-selection').waitFor();
 await file.getByLabel('Title',{exact:true}).fill('Proofing note');
 const project=file.getByRole('combobox',{name:'Project',exact:true});
 const search=file.getByRole('combobox',{name:'Search Project',exact:true});
 await project.click();
 await search.fill('Fixt');
 assert.equal(await file.getByRole('option').count(),1);
 await search.press('Enter');
 await project.filter({hasText:'Fixture'}).waitFor();
 await project.click();
 await search.fill('missing');
 await file.getByText('No matching options').waitFor();
 await search.press('Escape');
 assert.equal(await project.textContent(),'Fixture');
 await project.click();
 await search.fill('create');
 await file.getByRole('option',{name:'+ Create a new project'}).click();
 await file.getByLabel('New project name').fill('Proofs');
 await control('Create project').click();
 await project.filter({hasText:'Proofs'}).waitFor();
 await control('Save feedback').click();
 await control('Open feedback: Proofing note').waitFor();
 const saved=await file.evaluate(()=>window.savedPin);
 assert.equal(saved.projectId,'p3');assert.equal(saved.title,'Proofing note');
 assert.equal(saved.pdfPin.pageNumber,1);
 assert.equal(saved.pdfPin.width,120/sheet.width);
 assert.equal(saved.pdfPin.height,80/sheet.height);
 await file.locator('#pdf-page-1 .pin-selection').waitFor();
 assert.match(saved.pdfPin.documentId,/^[a-f0-9]{64}$/);
 assert.match(saved.screenshot,/^data:image\/png;base64,/);
 await control('Hide pins').click();
 assert.equal(await file.locator('button.pin').count(),0);
 await control('Show pins').click();
 await control('Open feedback: Proofing note').waitFor();
 const sidebar=file.getByRole('complementary',{name:'PDF feedback'});
 await sidebar.getByText('Proofing note',{exact:true}).waitFor();
 assert.equal(await sidebar.locator('.report').count(),2);
 await sidebar.getByLabel('Show resolved',{exact:false}).check();
 assert.equal(await sidebar.locator('.report').count(),3);
 await sidebar.getByText('Second page note',{exact:true}).click();
 await file.locator('#pdf-page-2 .pin.active').waitFor();
 await file.waitForFunction(()=>document.querySelector('[aria-label="Page number"]').value==='2');
 await sidebar.getByText('Review this section.').waitFor();
 await control('Update screenshot').click();
 await sidebar.getByText('Screenshot saved. View its history in the inbox.').waitFor();
 const update=await file.evaluate(()=>window.updatedShot);
 assert.equal(update.id,'2');
 assert.equal(update.pageNumber,2);
 assert.equal(update.documentId,saved.pdfPin.documentId);
 assert.match(update.screenshot,/^data:image\/png;base64,/);
 assert.notEqual(update.screenshot,saved.screenshot);
 const reply=sidebar.getByLabel('Reply',{exact:true});
 await reply.fill('See \nexisting text');
 await reply.evaluate(input=>input.setSelectionRange(4,4));
 await file.keyboard.type('@al');
 await control('@alice@example.test').waitFor();
 assert.deepEqual(await sidebar.locator('.mention-menu button').allTextContents(),['@alex','@alice@example.test']);
 await control('@alex').click();
 assert.equal(await reply.inputValue(),'See @alex\nexisting text');
 await reply.press('Shift');
 assert.equal(await sidebar.locator('.mention-menu:popover-open').count(),0);
 await control('Close details').click();
 await checkHeader(980);
 await control('Settings').waitFor();
 console.log('PASS PDF viewer: centered controls, filename truncation, sidebar navigation, resolved items, placement and screenshot');
 await worker.evaluate(async()=>{await chrome.storage.local.set({token:'synthetic-viewer-change'});});
 await file.waitForURL('**/settings.html');
 assert.equal(await file.getByText('Proofing note',{exact:true}).count(),0);
 await worker.evaluate(()=>chrome.storage.local.remove('token'));
 console.log('PASS viewer clears private data on account change');
 // Verify the optional permission against an actual file in this disposable profile.
 const folder=await mkdtemp(join(tmpdir(),'pindrop-review-'));
 try{
  const path=join(folder,'Sample (Desktop).pdf');
  await writeFile(path,bytes);
  const local=await context.newPage();
  local.setDefaultTimeout(6000);
  watchLocalErrors(local);
  await local.addInitScript(source=>{
   chrome.runtime.sendMessage=async()=>({page:source,projects:[{_id:'p1',name:'Proofs'}],projectId:'p1',reports:[]});
   window.fileReads=0;
   const originalFetch=window.fetch;
   window.fetch=(url,...args)=>{
    if(String(url).startsWith('file:'))window.fileReads++;
    return originalFetch(url,...args);
   };
   if(location.hash==='#disabled')chrome.extension.isAllowedFileSchemeAccess=async()=>false;
  },pathToFileURL(path).href);
  const viewer=new URL('pdf.html',worker.url()).href;
  await local.goto(viewer);
  await local.getByRole('button',{name:'Enable file access and open PDF'}).waitFor();
  assert.equal(await local.evaluate(()=>window.fileReads),0);
  await local.getByRole('button',{name:'Enable file access and open PDF'}).click();
  await local.locator('#pdf-page-1 canvas').waitFor();
  assert.equal(await local.evaluate(()=>window.fileReads),1);
  await local.reload();
  await local.locator('#pdf-page-1 canvas').waitFor();
  assert.equal(await local.evaluate(()=>window.fileReads),1);
  await local.goto(viewer+'#disabled');
  await local.reload();
  await local.getByRole('button',{name:'Check file access again'}).click();
  await local.locator('input[type=file]').waitFor();
  assert.equal(await local.evaluate(()=>window.fileReads),0);
  assert.deepEqual(blocked,[]);
  console.log('PASS local PDF access: no blocked reads, permission grant, automatic reopen and disabled file access');
 }finally{await rm(folder,{recursive:true,force:true});}
} finally {await context.close();}
