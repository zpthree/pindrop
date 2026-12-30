import {pinBounds,scrollToPin,selectArea,positionMarker,viewportPin,type PinPosition} from '../pin-selection';
import {findPinAnchor,pinForPosition,selectorForPin,type PagePin} from '../pin-anchor';
import {feedbackPng} from '../feedback-image';
import {captureViewport,type CaptureMode} from '../visitor-capture';
import {readIssueLocation} from '../issue-location';
import workspaceCSS from '../app/workspace.css?raw';

type WidgetConfig={projectId:string;portal:string;environment?:string;accentColor?:string;accentContrast?:string;borderColor?:string};
type CaptureDevices=MediaDevices&{setCaptureHandleConfig(config:{handle?:string;permittedOrigins?:string[]}):void};

function mountVisitorWidget(config:WidgetConfig&{workspaceCSS:string},selectElement:typeof selectorForPin,makePin:typeof pinForPosition,findAnchor:typeof findPinAnchor,capture:typeof captureViewport,encode:typeof feedbackPng,readLocation:typeof readIssueLocation,select:typeof selectArea,position:typeof positionMarker,project:typeof viewportPin,scroll:typeof scrollToPin,measure:typeof pinBounds){
 if(document.getElementById('fieldnotes-visitor-'+config.projectId))return;
 const host=document.createElement('div');host.id='fieldnotes-visitor-'+config.projectId;
 const shadow=host.attachShadow({mode:'open'});
 const accent=config.accentColor||'#ed020a';
 const accentContrast=config.accentContrast||'#ffffff';
 const border=config.borderColor||'#e7dede';
 const style=document.createElement('style');style.textContent=config.workspaceCSS+`
 :host{all:initial;position:fixed;inset:0;overflow:clip;pointer-events:none;z-index:2147483646}
 *{box-sizing:border-box}
 .launcher,.picker-panel>button{display:flex;align-items:center;gap:9px;border:2px solid white;border-radius:28px;background:${accent};color:${accentContrast};padding:12px 18px;box-shadow:0 4px 24px #2b121433;cursor:pointer;font:600 14px system-ui}
 button svg{width:22px;height:22px;flex:none}button:focus-visible{outline:3px solid ${accent};outline-offset:3px}
 .drawer{position:absolute;z-index:4;inset:0 0 0 auto;width:min(380px,calc(100vw - 48px));background:#fff;transform:translateX(100%);transition:transform 240ms ease}
 .drawer.open{transform:translateX(0)}
 @media(prefers-reduced-motion:reduce){.drawer{transition:none}}
 .launcher{position:absolute;top:35%;right:100%;pointer-events:auto;writing-mode:vertical-rl;text-orientation:sideways;border-right:0;border-radius:12px 0 0 12px;padding:12px 9px}
 iframe{position:absolute;inset:0;width:100%;height:100%;border:0;border-left:1px solid ${border};background:white}
 .drawer.open iframe{pointer-events:auto;box-shadow:0 12px 48px #2b121433}
 .pin{position:fixed;z-index:1;display:grid;place-items:center;width:26px;height:26px;border:2px solid white;border-radius:50%;background:${accent};color:${accentContrast};box-shadow:0 2px 7px #0004;pointer-events:none;font:bold 15px system-ui}
 .draft-pin{transform:translate(-50%,-50%)}
 .issue-pin{z-index:2;padding:0;pointer-events:auto;cursor:pointer;font:600 12px system-ui;transform:translate(-50%,-50%);outline:3px solid ${accent};outline-offset:3px}
 .page-pins{position:fixed;inset:0;pointer-events:none;z-index:1}
 .page-pin{padding:0;pointer-events:auto;cursor:pointer;font:600 12px system-ui;transform:translate(-50%,-50%)}
 .page-pin.selected{z-index:2;outline:3px solid ${accent};outline-offset:3px}
 .picker-panel{position:fixed;z-index:5;pointer-events:auto;bottom:20px;right:48px;width:min(380px,calc(100vw - 64px));padding:20px;border:1px solid ${border};border-radius:16px;background:white;color:#2a2324;box-shadow:0 12px 48px #2b121433;font:14px/1.5 system-ui}
 .picker-panel h2{font-size:19px;margin:0}
 .capture-panel{--fn-accent:${accent};--fn-accent-contrast:${accentContrast};--fn-border:${border};--fn-surface:white;--fn-body:#5e5556;--fn-focus:${accent}}
 .capture-panel p{margin:0;color:inherit}
 .capture-panel .form-actions{flex-wrap:nowrap;align-items:stretch}
 .capture-panel button{border-radius:8px}
 @media(max-width:444px){
  .picker-panel.capture-panel{right:12px;width:min(380px,calc(100vw - 24px));padding:16px}
  .capture-panel .form-actions{gap:8px}
  .capture-panel button{padding-inline:10px}
 }
 :host([hidden]),[hidden]{display:none!important}`;
 const button=document.createElement('button');button.type='button';button.className='launcher';button.setAttribute('aria-expanded','false');button.setAttribute('aria-label','Report an issue');
 button.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 0 1 .865-.501 48.172 48.172 0 0 0 3.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z"/></svg><span>Issues</span>';
 const drawer=document.createElement('div');drawer.className='drawer';
 const frame=document.createElement('iframe');frame.title='Report website issues';frame.inert=true;frame.referrerPolicy='no-referrer';
 drawer.append(frame,button);
 const cursorPin=document.createElement('div');cursorPin.className='pin';cursorPin.textContent='+';cursorPin.hidden=true;cursorPin.setAttribute('aria-hidden','true');
 const draftPin=document.createElement('div');draftPin.className='pin draft-pin';draftPin.textContent='+';draftPin.hidden=true;draftPin.setAttribute('aria-hidden','true');
 const issuePin=document.createElement('button');issuePin.type='button';issuePin.className='pin issue-pin';issuePin.hidden=true;issuePin.setAttribute('aria-label','Open reported issue');
 const pagePinsLayer=document.createElement('div');pagePinsLayer.className='page-pins';pagePinsLayer.hidden=true;
 const pickerPanel=document.createElement('section');pickerPanel.className='picker-panel';pickerPanel.hidden=true;
 const heading=document.createElement('h2');heading.textContent='Place a pin';
 const prompt='Click to drop a pin or drag to select an area. Press Esc to cancel.';
 const instructions=document.createElement('p');instructions.textContent=prompt;
 instructions.setAttribute('role','status');
 const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';
 pickerPanel.append(heading,instructions,cancel);
 let loadedPage='',loadedEmail='',loadedReview='',frameReady=false,frameLoadId=0,currentLoadToken='';
 let pendingOpenIssue:{issueId?:string;feedbackNumber?:number}|null=null;
 const currentPage=()=>location.href.split('#')[0];
 let draft:PagePin|undefined,positionFrame=0;
 type WidgetPinItem={id?:string;selector:string;signature?:string;x:number;y:number;width?:number;height?:number;scrollContent?:true;feedbackNumber?:number;title:string};
 let pagePinsVisible=false,pagePinsUrl='',pagePins:Array<{item:WidgetPinItem;marker:HTMLButtonElement}>=[],selectedPinIndex=-1,pagePinsFrame=0;
 function parsePin(raw:any){
  if(!raw||typeof raw.selector!=='string'||!raw.selector||raw.selector.length>1000||typeof raw.x!=='number'||!Number.isFinite(raw.x)||raw.x<0||raw.x>1||typeof raw.y!=='number'||!Number.isFinite(raw.y)||raw.y<0||raw.y>1)return null;
  const parsed:{selector:string;signature?:string;x:number;y:number;width?:number;height?:number;scrollContent?:true}={selector:raw.selector,x:raw.x,y:raw.y};
  if(typeof raw.signature==='string'&&raw.signature&&raw.signature.length<=150)parsed.signature=raw.signature;
  if(typeof raw.width==='number'&&typeof raw.height==='number'&&Number.isFinite(raw.width)&&Number.isFinite(raw.height)&&raw.width>0&&raw.height>0&&raw.x+raw.width<=1&&raw.y+raw.height<=1){
   parsed.width=raw.width;parsed.height=raw.height;
   if(raw.scrollContent===true)parsed.scrollContent=true;
  }
  return parsed;
 }
 function clearSelectedPin(){
  selectedPinIndex=-1;
  for(const entry of pagePins){
   entry.marker.classList.remove('selected');
   entry.marker.setAttribute('aria-pressed','false');
  }
 }
 function selectPagePin(index:number,focus=false){
  const entry=pagePins[index];
  if(!entry)return;
  if(!inbox){issue=null;issueTarget=null;issuePin.hidden=true;findIssue.disconnect();window.clearTimeout(locateTimer);}
  const target=findAnchor(document,entry.item,host);
  if(!target){clearSelectedPin();return;}
  if(focus)scroll(target,entry.item);
  const rect=measure(target,entry.item);
  if(rect.width<=0||rect.height<=0){clearSelectedPin();return;}
  entry.marker.hidden=false;
  position(entry.marker,rect,entry.item,accent);
  selectedPinIndex=index;
  for(let i=0;i<pagePins.length;i++){
   const active=i===index;
   pagePins[i].marker.classList.toggle('selected',active);
   pagePins[i].marker.setAttribute('aria-pressed',String(active));
  }
 }
 function clearPagePins(){
  if(pagePinsFrame){cancelAnimationFrame(pagePinsFrame);pagePinsFrame=0;}
  clearSelectedPin();
  pagePins=[];
  pagePinsLayer.replaceChildren();
  pagePinsLayer.hidden=true;
  pagePinsObserver.disconnect();
 }
 function positionPagePins(){
  if(!pagePinsVisible||host.hidden||!pickerPanel.hidden){
   pagePinsLayer.hidden=true;
   return;
  }
  if(currentPage()!==pagePinsUrl){
   pagePinsVisible=false;clearPagePins();
   frame.contentWindow?.postMessage({type:'fieldnotes-pins-hidden'},config.portal);
   return;
  }
  pagePinsLayer.hidden=false;
  for(let i=0;i<pagePins.length;i++){
   const {item,marker}=pagePins[i];
   const target=findAnchor(document,item,host);
   if(!target){marker.hidden=true;continue;}
   const rect=measure(target,item);
   marker.hidden=rect.width<=0||rect.height<=0;
   if(marker.hidden)continue;
   position(marker,rect,item,accent);
  }
 }
 function schedulePagePins(){
  if(!pagePinsVisible||pagePinsFrame)return;
  pagePinsFrame=requestAnimationFrame(()=>{pagePinsFrame=0;positionPagePins();});
 }
 const pagePinsObserver=new MutationObserver(schedulePagePins);
 let activeCapture:{id:number|null;cancelled:boolean;cancel:()=>void}|undefined;
 let reviewerEmail='',reviewToken='',reviewInvalid=false;
 const currentReviewState=()=>reviewInvalid?'invalid':reviewToken;
 const reviewStorageKey='fieldnotes-review:'+config.projectId;
 const isReviewToken=(value:string)=>/^(?:p\.[a-f0-9]{24}\.\d{1,12}\.[A-Za-z0-9_-]{43}|r\.[a-f0-9]{24}\.[a-f0-9]{24}\.[A-Za-z0-9_-]{43})$/.test(value);
 try{
  const stored=sessionStorage.getItem(reviewStorageKey)||'';
  if(isReviewToken(stored))reviewToken=stored;
 }catch{}
 function saveReviewToken(token:string){
  reviewToken=token;
  try{
   if(token)sessionStorage.setItem(reviewStorageKey,token);
   else sessionStorage.removeItem(reviewStorageKey);
  }catch{}
 }
 function readReviewHints(){
  const startsEmail=location.hash.startsWith('#fieldnotes-email=');
  const startsReview=location.hash.startsWith('#fieldnotes-review=');
  if(!startsEmail&&!startsReview)return;
  if(location.hash.length>1000){
   if(startsReview||location.hash.includes('&review=')||location.hash.includes('&fieldnotes-review=')){
    saveReviewToken('');
    reviewInvalid=true;
    try{history.replaceState(history.state,'',currentPage());}catch{}
   }
   return;
  }
  let matched=false;
  let sawReview=false;
  let validReview=false;
  for(const part of location.hash.slice(1).split('&')){
   if(!part)continue;
   const eq=part.indexOf('=');
   const key=eq===-1?part:part.slice(0,eq);
   const raw=eq===-1?'':part.slice(eq+1);
   try{
    const value=decodeURIComponent(raw).trim();
    if(key==='fieldnotes-email'||key==='email'){
     const email=value.toLowerCase();
     if(email.length<=254&&/^[^\s@<> ,;:]+@[^\s@<> ,;:]+\.[^\s@<> ,;:]+$/.test(email)){
      reviewerEmail=email;matched=true;
     }
    }else if(key==='fieldnotes-review'||key==='review'){
     sawReview=true;
     if(isReviewToken(value)){reviewInvalid=false;saveReviewToken(value);validReview=true;matched=true;}
    }
   }catch{
    if(key==='fieldnotes-review'||key==='review')sawReview=true;
   }
  }
  if(sawReview&&!validReview){
   // Preserve explicit invalid review intent and clear any previous credential so it cannot submit to the old proof or silently go public.
   saveReviewToken('');
   reviewInvalid=true;
   matched=true;
  }else if(startsEmail&&matched&&!sawReview){
   // An email-only link (e.g. from an issue detail page) leaves any previous proof review context.
   reviewInvalid=false;
   if(reviewToken)saveReviewToken('');
  }
  if(matched){
   try{history.replaceState(history.state,'',currentPage());}catch{}
  }
 }
 function scrubIssueEmail(item:NonNullable<typeof issue>){
  if(!item.email||host.hidden)return;
  const {email:_email,...clean}=item;
  try{history.replaceState(history.state,'',currentPage()+'#fieldnotes-pin='+encodeURIComponent(JSON.stringify(clean)));}catch{}
 }
 readReviewHints();
 let issue=readLocation(location.hash),issueTarget:Element|null=null,locateTimer=0;
 if(issue?.email){reviewerEmail=issue.email;scrubIssueEmail(issue);}
 // Only a matching request from the inbox can start a review. The widget has
 // no account credentials or write access to the issue.
 const panel=document.createElement('section');panel.className='dashboard picker-panel capture-panel';panel.hidden=true;
 const status=document.createElement('p');status.setAttribute('role','status');
 const take=document.createElement('button');take.type='button';take.textContent='Capture screenshot';
 const dismiss=document.createElement('button');dismiss.type='button';dismiss.textContent='Cancel';
 dismiss.className='secondary';
 const actions=document.createElement('div');actions.className='form-actions';
 actions.append(take,dismiss);
 panel.append(status,actions);
 let inbox:Window|null=null;
 function endUpdate(){
  if(activeCapture?.id===null)activeCapture.cancel();
  inbox=null;panel.hidden=true;button.hidden=false;
 }
 dismiss.onclick=endUpdate;
 window.addEventListener('message',event=>{
  const data=event.data;
  if(event.origin!==config.portal||!event.source||!issue?.reportId||issue.reportId!==data?.reportId)return;
  if(data.type==='fieldnotes-stop-update'&&event.source===inbox){endUpdate();return;}
  if(data.type!=='fieldnotes-start-update'||host.hidden||inbox||activeCapture||!frame.inert||!pickerPanel.hidden||
   issue.projectId!==config.projectId||data.projectId!==config.projectId||data.page!==currentPage())return;
  const pin=issue,source=event.source as Window;
  inbox=source;
  const reply=(type:string,details={})=>source.postMessage({type,reportId:pin.reportId,projectId:config.projectId,page:data.page,...details},config.portal);
  reply('fieldnotes-update-ready');
  panel.hidden=false;button.hidden=true;
  status.textContent='Share this tab to update '+(pin.feedbackNumber?'issue #'+pin.feedbackNumber:'this issue')+'. Review the screenshot on the issue page before saving.';
  take.onclick=async()=>{
   if(activeCapture)return;
   const controller=typeof AbortController==='function'?new AbortController():undefined;
   const request={id:null,cancelled:false,cancel(){this.cancelled=true;controller?.abort();}};
   activeCapture=request;
   const current=()=>source===inbox&&!source.closed&&!host.hidden&&!request.cancelled&&issue===pin&&currentPage()===data.page;
   take.disabled=true;
   try{
    const target=current()?findAnchor(document,pin,host):null;
    if(!target)throw new Error('The pinned element is no longer available. Reopen the issue from Issues.');
    const image=await capture(target,pin,host,current,encode,project,scroll,measure,'pin',controller?.signal);
    if(!current())return;
    reply('fieldnotes-update-result',image);
    endUpdate();
    source.focus();
   }catch(error){if(current())status.textContent=(error as Error).message;}
   finally{activeCapture=undefined;take.disabled=false;}
  };
 });
 function positionIssue(){
  issuePin.hidden=!issue||!issueTarget?.isConnected;
  if(issuePin.hidden||!issue||!issueTarget)return;
  const rect=measure(issueTarget,issue);
  issuePin.hidden=rect.width<=0||rect.height<=0;
  position(issuePin,rect,issue,accent);
 }
 const findIssue=new MutationObserver(locateIssue);
 function locateIssue(){
  if(!issue)return;
  issueTarget=findAnchor(document,issue,host);
  if(!issueTarget)return;
  findIssue.disconnect();window.clearTimeout(locateTimer);
  scroll(issueTarget,issue);
  positionIssue();
 }
 function readIssue(){
  if(host.hidden)return;
  if(inbox)endUpdate();
  findIssue.disconnect();window.clearTimeout(locateTimer);
  issue=readLocation(location.hash);issueTarget=null;issuePin.hidden=true;
  if(!issue)return;
  if(issue.email){reviewerEmail=issue.email;scrubIssueEmail(issue);}
  issuePin.textContent=String(issue.feedbackNumber??'–');
  issuePin.setAttribute('aria-label',issue.feedbackNumber?'Open reported issue #'+issue.feedbackNumber:'Open reported issue');
  locateIssue();
  if(!issueTarget&&document.body){
   findIssue.observe(document.body,{subtree:true,childList:true,attributes:true});
   locateTimer=window.setTimeout(()=>findIssue.disconnect(),8000);
  }
 }
 function positionDraft(){
  if(!draft||frame.inert||positionFrame)return;
  positionFrame=requestAnimationFrame(()=>{
   positionFrame=0;
   const target=draft&&!frame.inert&&currentPage()===loadedPage?findAnchor(document,draft,host):null;
   draftPin.hidden=!target;
   if(!target||!draft)return;
   const rect=measure(target,draft);
   position(draftPin,rect,draft,accent);
  });
 }
 const pageChanges=new MutationObserver(positionDraft);
 function openForm(){
  frame.inert=false;drawer.classList.add('open');button.setAttribute('aria-expanded','true');frame.focus();
  if(draft&&document.body)pageChanges.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});
  positionDraft();
 }
 function hideForm(){pendingOpenIssue=null;pageChanges.disconnect();frame.inert=draftPin.hidden=true;drawer.classList.remove('open');}
 function close(){hideForm();button.setAttribute('aria-expanded','false');button.focus();}
 function ensureFrameLoaded(){
  const reviewState=currentReviewState();
  if(loadedPage!==currentPage()||loadedEmail!==reviewerEmail||loadedReview!==reviewState){
   draft=undefined;pagePinsVisible=false;clearPagePins();frameReady=false;
   const loadToken=String(++frameLoadId);currentLoadToken=loadToken;
   const url=new URL('/feedback/'+config.projectId,config.portal);
   url.searchParams.set('page',currentPage());url.searchParams.set('embed','1');url.searchParams.set('load',loadToken);
   if(config.environment)url.searchParams.set('environment',config.environment);
   if(reviewerEmail)url.searchParams.set('email',reviewerEmail);
   if(reviewState)url.searchParams.set('proof',reviewState);
   const devices=navigator.mediaDevices as CaptureDevices|undefined;
   if(window===window.top&&typeof devices?.getDisplayMedia==='function'&&typeof devices.setCaptureHandleConfig==='function')url.searchParams.set('capture','1');
   frame.src=url.href;loadedPage=currentPage();loadedEmail=reviewerEmail;loadedReview=reviewState;
  }
 }
 function openWidgetIssue(target:{issueId?:string;feedbackNumber?:number}){
  if((activeCapture&&!activeCapture.cancelled)||!pickerPanel.hidden||inbox)return;
  ensureFrameLoaded();
  openForm();
  if(frameReady){
   pendingOpenIssue=null;
   frame.contentWindow?.postMessage({type:'fieldnotes-open-issue',issueId:target.issueId,feedbackNumber:target.feedbackNumber},config.portal);
  }else{
   pendingOpenIssue=target;
  }
 }
 issuePin.onclick=e=>{
  e.stopPropagation();
  if(!issue)return;
  if(issue.projectId&&issue.projectId!==config.projectId)return;
  if(!issue.reportId&&!issue.feedbackNumber)return;
  openWidgetIssue({issueId:issue.reportId,feedbackNumber:issue.feedbackNumber});
 };
 button.onclick=()=>{
  if(activeCapture&&!activeCapture.cancelled)return;
  if(!frame.inert){close();return;}
  pendingOpenIssue=null;
  ensureFrameLoaded();
  openForm();
 };
 const selection=select(document,shadow,()=>!pickerPanel.hidden,place,accent);
 function finishPicking(pin?:PagePin){
  selection.cancel();
  pickerPanel.hidden=cursorPin.hidden=true;
  button.hidden=false;
  positionPagePins();
  if(currentPage()!==loadedPage){loadedPage='';close();return;}
  if(pin)draft=pin;
  openForm();
  frame.contentWindow?.postMessage({type:'fieldnotes-pin-result',pin},config.portal);
 }
 document.addEventListener('pointermove',event=>{
  if(pickerPanel.hidden)return;
  cursorPin.hidden=event.pointerType==='touch'||event.composedPath().includes(host);
  if(cursorPin.hidden)return;
  cursorPin.style.left=Math.max(0,Math.min(innerWidth-28,event.clientX+14))+'px';
  cursorPin.style.top=Math.max(0,Math.min(innerHeight-28,event.clientY+14))+'px';
 },{capture:true});
 document.addEventListener('pointerleave',()=>{cursorPin.hidden=true;});
 window.addEventListener('blur',()=>{cursorPin.hidden=true;});
 window.addEventListener('scroll',positionDraft,{capture:true,passive:true});
 window.addEventListener('resize',positionDraft);
 window.addEventListener('hashchange',()=>{
  readReviewHints();
  readIssue();
  if(loadedPage&&(currentReviewState()!==loadedReview||reviewerEmail!==loadedEmail)){
   if(!frame.inert&&!(activeCapture&&!activeCapture.cancelled)){
    draft=undefined;draftPin.hidden=true;pageChanges.disconnect();
    ensureFrameLoaded();
   }else{
    loadedPage='';
   }
  }
 });
 window.addEventListener('scroll',positionIssue,{capture:true,passive:true});
 window.addEventListener('resize',positionIssue);
 window.addEventListener('scroll',schedulePagePins,{capture:true,passive:true});
 window.addEventListener('resize',schedulePagePins);
 document.addEventListener('click',event=>{
  if(pickerPanel.hidden||event.composedPath().includes(host))return;
  event.preventDefault();event.stopImmediatePropagation();
  if(event.target instanceof Element)place(event.target,event);
 },{capture:true});
 function place(target:Element,input:PinPosition|MouseEvent){
  const rect=target.getBoundingClientRect();
  if(rect.width<=0||rect.height<=0)return;
  const selector=selectElement(target);
  if(selector.length>1000||document.querySelectorAll(selector).length!==1){instructions.textContent='That element could not be pinned. Try a nearby spot.';return;}
  finishPicking(makePin(target,selector,rect,input));
 }
 cancel.onclick=()=>finishPicking();
 window.addEventListener('message',async event=>{
  if(event.origin!==config.portal||event.source!==frame.contentWindow)return;
  if(event.data?.type==='fieldnotes-ready'){
   if(currentLoadToken&&event.data.load!==currentLoadToken)return;
   frameReady=true;
   if(!frame.inert&&pendingOpenIssue){
    const target=pendingOpenIssue;pendingOpenIssue=null;
    frame.contentWindow?.postMessage({type:'fieldnotes-open-issue',issueId:target.issueId,feedbackNumber:target.feedbackNumber},config.portal);
   }
   return;
  }
  if(frame.inert)return;
  if(event.data?.type==='fieldnotes-check-page'){
   const loadMatches=!currentLoadToken||event.data.load===currentLoadToken;
   frame.contentWindow?.postMessage({type:'fieldnotes-page-result',id:event.data.id,current:loadMatches&&currentPage()===loadedPage&&currentReviewState()===loadedReview},config.portal);
   return;
  }
  if(event.data?.type==='fieldnotes-cancel-capture'){
   if(activeCapture&&activeCapture.id!==null&&event.data.id===activeCapture.id)activeCapture.cancel();
   return;
  }
  if(event.data?.type==='fieldnotes-capture'){
   const id=event.data.id;
   if(!Number.isSafeInteger(id))return;
   const mode:CaptureMode=event.data.mode==='visible'||event.data.mode==='full'?event.data.mode:'pin';
   const reply=(data:Record<string,unknown>)=>frame.contentWindow?.postMessage({id,...data},config.portal);
   if(activeCapture){
    reply({type:'fieldnotes-capture-result',error:'Close the previous tab sharing prompt and try again.'});
    return;
   }
   const controller=typeof AbortController==='function'?new AbortController():undefined;
   const request={id,cancelled:false,cancel(){if(!this.cancelled){this.cancelled=true;controller?.abort();}}};
   activeCapture=request;
   const page=loadedPage;
   const isCurrentPage=()=>!request.cancelled&&currentPage()===page;
   try{
    let target:Element|null=null;
    if(mode==='pin'){
     target=draft&&isCurrentPage()?findAnchor(document,draft,host):null;
     if(!target||!draft)throw new Error('The pinned element is no longer available. Place a new pin.');
    }
    if(navigator.userActivation?.isActive===false){
     throw new Error(mode==='pin'
      ?'Chrome could not open tab sharing. Click Capture & submit again, or submit the issue without a screenshot.'
      :'Chrome could not open tab sharing. Try taking the screenshot again.');
    }
    reply({type:'fieldnotes-capture-started'});
    const image=await capture(target,mode==='pin'?draft??null:null,host,isCurrentPage,encode,project,scroll,measure,mode,controller?.signal);
    if(isCurrentPage())reply({type:'fieldnotes-capture-result',image});
   }catch(error){
    const message=(error as Error).name==='NotAllowedError'
     ?(mode==='pin'?'Tab sharing was declined or blocked. Try again or submit the issue without a screenshot.':'Tab sharing was declined or blocked. Try again.')
     :(error as Error).message;
    if(!request.cancelled)reply({type:'fieldnotes-capture-result',error:message});
   }finally{
    activeCapture=undefined;
    if(!frame.inert&&(loadedPage!==currentPage()||loadedReview!==currentReviewState()||loadedEmail!==reviewerEmail)){
     draft=undefined;draftPin.hidden=true;pageChanges.disconnect();
     ensureFrameLoaded();
    }
   }
   return;
  }
  if(activeCapture&&!activeCapture.cancelled)return;
  if(event.data?.type==='fieldnotes-close')close();
  if(event.data?.type==='fieldnotes-clear-review'){
   if((currentLoadToken&&event.data.load!==currentLoadToken)||loadedReview!==currentReviewState())return;
   reviewInvalid=false;
   saveReviewToken('');
   draft=undefined;draftPin.hidden=true;pageChanges.disconnect();
   loadedReview='__cleared__';
   ensureFrameLoaded();
   return;
  }
  if(event.data?.type==='fieldnotes-clear-pin'){draft=undefined;draftPin.hidden=true;pageChanges.disconnect();}
  if(event.data?.type==='fieldnotes-clear-selected-pin'){
   clearSelectedPin();
   if(!inbox){issue=null;issueTarget=null;issuePin.hidden=true;findIssue.disconnect();window.clearTimeout(locateTimer);}
   return;
  }
  if(event.data?.type==='fieldnotes-set-pins'){
   if(currentPage()!==loadedPage){pagePinsVisible=false;clearPagePins();return;}
   pagePinsVisible=event.data.visible===true;
   clearPagePins();
   if(!pagePinsVisible){
    if(!inbox){issue=null;issueTarget=null;issuePin.hidden=true;findIssue.disconnect();window.clearTimeout(locateTimer);}
    return;
   }
   pagePinsUrl=loadedPage;
   const rawPins=Array.isArray(event.data.pins)?event.data.pins.slice(0,200):[];
   for(const raw of rawPins){
    const parsed=parsePin(raw?.pin);
    if(!parsed)continue;
    const id=typeof raw.id==='string'&&/^[a-f0-9]{24}$/.test(raw.id)?raw.id:undefined;
    const feedbackNumber=Number.isSafeInteger(raw.feedbackNumber)&&raw.feedbackNumber>0?raw.feedbackNumber:undefined;
    const title=typeof raw.title==='string'?raw.title:'';
    const item:WidgetPinItem={...parsed,id,feedbackNumber,title};
    const marker=document.createElement('button');
    marker.type='button';
    marker.className='pin page-pin';
    marker.textContent=String(feedbackNumber??'•');
    const label=(feedbackNumber?'#'+feedbackNumber+' · ':'')+title;
    marker.title=label;
    marker.setAttribute('aria-label',label||'Reported issue pin');
    marker.setAttribute('aria-pressed','false');
    const index=pagePins.length;
    marker.onclick=e=>{
     e.stopPropagation();
     if((activeCapture&&!activeCapture.cancelled)||!pickerPanel.hidden||inbox)return;
     if(currentPage()!==pagePinsUrl){positionPagePins();return;}
     openWidgetIssue({issueId:item.id,feedbackNumber:item.feedbackNumber});
     if(pagePinsVisible&&pagePins[index]?.item===item)selectPagePin(index);
    };
    pagePins.push({item,marker});
    pagePinsLayer.append(marker);
   }
   if(pagePins.length&&document.body)pagePinsObserver.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});
   positionPagePins();
   return;
  }
  if(event.data?.type==='fieldnotes-focus-issue'){
   if(currentPage()!==loadedPage){loadedPage='';close();return;}
   const parsed=parsePin(event.data.pin);
   const keepOpen=event.data.keepOpen===true;
   if(parsed){
    const issueId=typeof event.data.issueId==='string'&&/^[a-f0-9]{24}$/.test(event.data.issueId)?event.data.issueId:undefined;
    const feedbackNumber=Number.isSafeInteger(event.data.feedbackNumber)&&event.data.feedbackNumber>0?event.data.feedbackNumber:undefined;
    if(inbox)endUpdate();
    if(pagePinsVisible){
     const samePin=(item:WidgetPinItem)=>item.selector===parsed.selector&&item.x===parsed.x&&item.y===parsed.y&&
      item.width===parsed.width&&item.height===parsed.height&&item.scrollContent===parsed.scrollContent&&item.signature===parsed.signature;
     let index=issueId?pagePins.findIndex(({item})=>item.id===issueId):-1;
     if(index===-1)index=pagePins.findIndex(({item})=>samePin(item)&&(feedbackNumber===undefined||item.feedbackNumber===feedbackNumber));
     if(index===-1&&feedbackNumber!==undefined)index=pagePins.findIndex(({item})=>item.feedbackNumber===feedbackNumber);
     if(index!==-1){
      if(!keepOpen)close();
      selectPagePin(index,true);
      return;
     }
    }
    findIssue.disconnect();window.clearTimeout(locateTimer);
    issue={...parsed,...(feedbackNumber?{feedbackNumber}:{}),...(issueId?{reportId:issueId,projectId:config.projectId}:{})};
    issueTarget=null;issuePin.hidden=true;
    issuePin.textContent=String(feedbackNumber??'–');
    issuePin.setAttribute('aria-label',feedbackNumber?'Open reported issue #'+feedbackNumber:'Open reported issue');
    locateIssue();
    if(!issueTarget&&document.body){
     findIssue.observe(document.body,{subtree:true,childList:true,attributes:true});
     locateTimer=window.setTimeout(()=>findIssue.disconnect(),8000);
    }
   }
   if(!keepOpen)close();
   return;
  }
  if(event.data?.type==='fieldnotes-start-pin'){
   if(currentPage()!==loadedPage){loadedPage='';close();return;}
   instructions.textContent=prompt;
   hideForm();button.hidden=true;
   pickerPanel.hidden=false;
   pagePinsLayer.hidden=true;
   cancel.focus();
  }
 });
 window.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!pickerPanel.hidden){event.preventDefault();event.stopPropagation();finishPicking();}
 },{capture:true});
 shadow.addEventListener('keydown',event=>{if((event as KeyboardEvent).key==='Escape'&&!frame.inert&&(!activeCapture||activeCapture.cancelled))close();});
 shadow.append(style,pagePinsLayer,drawer,cursorPin,draftPin,issuePin,pickerPanel,panel);document.documentElement.append(host);
 function suppress(){
  endUpdate();
  pendingOpenIssue=null;
  host.hidden=true;
  pagePinsVisible=false;clearPagePins();
  frame.contentWindow?.postMessage({type:'fieldnotes-pins-hidden'},config.portal);
  selection.cancel();pickerPanel.hidden=cursorPin.hidden=true;
  button.hidden=false;button.setAttribute('aria-expanded','false');
  if(activeCapture)activeCapture.cancel();
  hideForm();findIssue.disconnect();window.clearTimeout(locateTimer);
 }
 document.addEventListener('fieldnotes-extension-ready',suppress);
 document.addEventListener('fieldnotes-extension-dismissed',()=>{host.hidden=false;readIssue();});
 if(document.querySelector('#fieldnote-extension[data-pins-active]'))suppress();
 else readIssue();
}

export function visitorWidget(config:WidgetConfig){
 // Some TypeScript transforms add a function-name helper outside serialized functions.
 const widgetArguments=[JSON.stringify({...config,workspaceCSS}),selectorForPin.toString(),pinForPosition.toString(),findPinAnchor.toString(),captureViewport.toString(),feedbackPng.toString(),readIssueLocation.toString(),selectArea.toString(),positionMarker.toString(),viewportPin.toString(),scrollToPin.toString(),pinBounds.toString()];
 return '(()=>{const __name=value=>value;('+mountVisitorWidget.toString()+')('+widgetArguments.join(',')+');})();';
}
