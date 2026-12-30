<script lang="ts">
 import CommentMarkdown from '#lib/CommentMarkdown.svelte';
 import {formatDate} from '#lib/app/feedback.ts';
 import {issueLocationUrl,widgetIssuePage} from '#lib/issue-location.ts';
 import SiteFooter from '#lib/SiteFooter.svelte';
 import {invalidate} from '$app/navigation';
 import {onMount,tick} from 'svelte';
 import type {PagePin} from '#lib/pin-anchor.ts';
 export let data;
 let showingIssues=false;
 let pinsVisible=false;
 let ready=false,canPin=false,canCapture=false,loadToken='';
 type WidgetComment={id:string;parentId:string|null;replyToId:string|null;authorName:string;body:string;deleted:boolean;createdAt:string;editedAt?:string;linkImages:boolean};
 type WidgetIssueDetail={id:string;title:string;description:string;feedbackNumber?:number;createdAt:string;authorName:string;linkImages:boolean;pin?:PagePin;comments:WidgetComment[]};
 let activeIssueId='';
 let activeIssue:WidgetIssueDetail|null=null;
 let loadingIssue=false,issueError='',issueLoadRequest=0;
 let commentBody='',commentBusy=false,commentError='',commentRequest=0;
 let replyingTo:WidgetComment|null=null;
 let commentTextarea:HTMLTextAreaElement|null=null;
 let issueHeading:HTMLHeadingElement|null=null;
 let issuesListHeading:HTMLHeadingElement|null=null;
 let detailsTextarea:HTMLTextAreaElement|null=null;
 let detailsToggleBtn:HTMLButtonElement|null=null;
 let emailInput:HTMLInputElement|null=null;
 let commentEmailInput:HTMLInputElement|null=null;
 let emailChangeBtn:HTMLButtonElement|null=null;
 let commentEmailChangeBtn:HTMLButtonElement|null=null;
 let shotMenuOpen=false;
 let shotMenuAlign:'left'|'right'='left';
 let shotSplit:HTMLDivElement|null=null;
 let shotToggle:HTMLButtonElement|null=null;
 $: currentPagePins=(data.issueGroups?.find(g=>g.current)?.issues??[])
  .filter((issue):issue is typeof issue & {pin:NonNullable<typeof issue.pin>}=>Boolean(issue.pin))
  .map(issue=>({
   id:issue.id,
   title:issue.title,
   feedbackNumber:issue.feedbackNumber,
   pin:issue.pin
  }));
 $: issueThreads=groupComments(activeIssue?.comments??[]);
 $: commentAuthors=new Map((activeIssue?.comments??[]).map(c=>[c.id,c.authorName]));
 function groupComments(items:WidgetComment[]){
  const replies=new Map<string,WidgetComment[]>();
  for(const item of items){
   if(!item.parentId)continue;
   const list=replies.get(item.parentId)??[];
   list.push(item);
   replies.set(item.parentId,list);
  }
  return items.filter(item=>!item.parentId).map(root=>({root,replies:replies.get(root.id)??[]}));
 }
 type CaptureMode='pin'|'visible'|'full';
 type Capture={screenshot:string;screenshotPin?:{x:number;y:number;width?:number;height?:number};viewport:{width:number;height:number;scrollX?:number;scrollY?:number}};
 let attachment:Capture|undefined;
 let attachmentMode:CaptureMode|null=null;
 let pin:PagePin|null=null;
 let picking=false,capturing=false,captureId=0,captureTimer:number|undefined;
 let captureIntent:'submit'|'attach'='submit';
 let captureMode:CaptureMode='pin';
 function isValidVisitorEmail(value:string):boolean{
  const cleaned=value.trim().toLowerCase();
  if(!cleaned||cleaned.length>254)return false;
  if(cleaned.endsWith('@guest.invalid'))return false;
  if(!/^[^\s@<> ,;:]+@[^\s@<> ,;:]+\.[^\s@<> ,;:]+$/.test(cleaned))return false;
  const parts=cleaned.split('@');
  if(parts.length!==2)return false;
  const [local,domain]=parts;
  if(!local||!domain||!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local))return false;
  const labels=domain.split('.');
  if(labels.length<2)return false;
  return labels.every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
 }
 let email:string=data.reviewerEmail;
 let emailCollapsed=isValidVisitorEmail(data.reviewerEmail);
 let showDetails=false;
 let title='',description='',busy=false,message='',sent=false,sentWithScreenshot=false,sentAsProofComment=false;
 let separateIssue=false,requireChanges=false,allowPublicFallback=false;
 $: isProofCommentMode=Boolean(data.activeProof)&&!separateIssue&&!pin&&!attachment;
 $: proofUnavailable=data.proofState==='unavailable'&&!allowPublicFallback;
 $: emailHidden=emailCollapsed&&isValidVisitorEmail(email);
 onMount(()=>{
  ready=true;canPin=data.embedded&&window.parent!==window;
  canCapture=canPin&&data.captureSupported;
  try{
   const contact=JSON.parse(localStorage.getItem(contactKey())||'null');
   if(!email&&typeof contact?.email==='string'&&isValidVisitorEmail(contact.email)){
    email=contact.email.trim();
    emailCollapsed=true;
   }
  }catch{/* Feedback works even when browser storage is unavailable. */}
  if(isValidVisitorEmail(data.reviewerEmail))rememberContact(email);
  loadToken=new URLSearchParams(location.search).get('load')||'';
  if(canPin)window.parent.postMessage({type:'fieldnotes-ready',load:loadToken},data.parentOrigin);
  return ()=>window.clearTimeout(captureTimer);
 });
 function contactKey(){return 'fieldnotes-visitor:'+data.projectId+':'+data.parentOrigin;}
 function rememberContact(nextEmail:string){
  try{
   const cleaned=nextEmail.trim();
   if(!cleaned)localStorage.removeItem(contactKey());
   else if(isValidVisitorEmail(cleaned))localStorage.setItem(contactKey(),JSON.stringify({email:cleaned}));
  }catch{/* Browser storage may be disabled in an embedded form. */}
 }
 function clearEmailValidity(){
  emailInput?.setCustomValidity('');
  commentEmailInput?.setCustomValidity('');
 }
 async function editEmail(target:'feedback'|'comment'='feedback'){
  emailCollapsed=false;
  await tick();
  (target==='comment'?commentEmailInput:emailInput)?.focus();
 }
 async function doneEditingEmail(inputEl:HTMLInputElement|null,target:'feedback'|'comment'='feedback'){
  const trimmed=email.trim();
  if(!trimmed){
   clearEmailValidity();
   rememberContact('');
   emailCollapsed=false;
   return;
  }
  if(!isValidVisitorEmail(trimmed)){
   if(inputEl){
    inputEl.setCustomValidity('Enter a valid email address.');
    inputEl.reportValidity();
   }
   return;
  }
  clearEmailValidity();
  if(inputEl&&!inputEl.checkValidity()){
   inputEl.reportValidity();
   return;
  }
  email=trimmed;
  rememberContact(trimmed);
  emailCollapsed=true;
  await tick();
  (target==='comment'?commentEmailChangeBtn:emailChangeBtn)?.focus();
 }
 async function openDetails(){
  showDetails=true;
  await tick();
  detailsTextarea?.focus();
 }
 async function hideDetails(){
  showDetails=false;
  await tick();
  detailsToggleBtn?.focus();
 }
 function updateShotMenuAlign(){
  if(!shotSplit)return;
  const rect=shotSplit.getBoundingClientRect();
  const needed=Math.min(220,Math.max(0,window.innerWidth-32));
  shotMenuAlign=window.innerWidth-rect.left<needed&&rect.right>window.innerWidth-rect.left?'right':'left';
 }
 function closeShotMenuOutside(event:Event){
  if(shotMenuOpen&&(!shotSplit||!(event.target instanceof Node)||!shotSplit.contains(event.target)))shotMenuOpen=false;
 }
 async function focusShotItem(target:1|-1|'first'|'last'){
  if(!shotSplit)return;
  if(!shotMenuOpen)updateShotMenuAlign();
  shotMenuOpen=true;
  await tick();
  if(!shotSplit||!shotMenuOpen)return;
  const items=Array.from(shotSplit.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled'));
  if(!items.length)return;
  if(target==='first'){items[0]?.focus();return;}
  if(target==='last'){items[items.length-1]?.focus();return;}
  const index=items.findIndex(item=>item===document.activeElement);
  const next=index<0?(target>0?0:items.length-1):(index+target+items.length)%items.length;
  items[next]?.focus();
 }
 function shotMenuKey(event:KeyboardEvent){
  if(!shotMenuOpen&&event.target!==shotToggle)return;
  if(event.key==='Escape'&&shotMenuOpen){
   event.preventDefault();
   event.stopPropagation();
   shotMenuOpen=false;
   shotToggle?.focus();
  }else if(event.key==='ArrowDown'||event.key==='ArrowUp'){
   event.preventDefault();
   void focusShotItem(event.key==='ArrowDown'?1:-1);
  }else if(event.key==='Home'&&shotMenuOpen){
   event.preventDefault();
   void focusShotItem('first');
  }else if(event.key==='End'&&shotMenuOpen){
   event.preventDefault();
   void focusShotItem('last');
  }else if(event.key==='Tab'){
   shotMenuOpen=false;
  }
 }
 function close(){
  if(busy||commentBusy||!canPin)return;
  shotMenuOpen=false;
  cancelCapture();
  window.parent.postMessage({type:'fieldnotes-close'},data.parentOrigin);
 }
 function syncPins(visible=pinsVisible){
  if(!canPin||!data.issueGroups)return;
  window.parent.postMessage({type:'fieldnotes-set-pins',visible,pins:visible?currentPagePins:[]},data.parentOrigin);
 }
 function togglePins(){
  if(!canPin||!data.issueGroups||busy||commentBusy||picking||capturing)return;
  pinsVisible=!pinsVisible;
  syncPins(pinsVisible);
 }
 function issueHref(page:string,issue:{id:string;pin?:{selector:string;x:number;y:number;width?:number;height?:number;scrollContent?:true;signature?:string};feedbackNumber?:number}){
  return issue.pin?issueLocationUrl(page,issue.pin,issue.feedbackNumber,{projectId:data.projectId,reportId:issue.id}):page;
 }
 async function openIssueDetail(id:string){
  if(!data.issueGroups||commentBusy)return;
  const switching=activeIssueId!==id;
  showingIssues=true;
  activeIssueId=id;
  issueError='';
  if(switching){
   commentError='';
   replyingTo=null;
   commentBody='';
   activeIssue=null;
  }
  loadingIssue=true;
  const request=++issueLoadRequest;
  try{
   const response=await fetch('/api/visitor-feedback/'+data.projectId+'/issues/'+id+'?origin='+encodeURIComponent(data.parentOrigin),{credentials:'omit'});
   const result=await response.json().catch(()=>null);
   if(request!==issueLoadRequest)return;
   if(!response.ok)throw new Error(result?.error||'Could not load this issue.');
   activeIssue=result;
   if(replyingTo&&!result.comments.some((c:WidgetComment)=>c.id===replyingTo?.id&&!c.deleted)){
    replyingTo=null;
   }
   await tick();
   if(switching)issueHeading?.focus({preventScroll:true});
  }catch(cause){
   if(request===issueLoadRequest)issueError=(cause as Error).message;
  }finally{
   if(request===issueLoadRequest)loadingIssue=false;
  }
 }
 async function closeIssueDetail(moveFocus=false){
  if(commentBusy)return;
  issueLoadRequest++;
  activeIssueId='';
  activeIssue=null;
  loadingIssue=false;
  issueError='';
  commentBody='';
  commentError='';
  replyingTo=null;
  if(canPin)window.parent.postMessage({type:'fieldnotes-clear-selected-pin'},data.parentOrigin);
  if(moveFocus){
   await tick();
   issuesListHeading?.focus({preventScroll:true});
  }
 }
 async function startReply(comment:WidgetComment){
  if(commentBusy)return;
  replyingTo=replyingTo?.id===comment.id?null:comment;
  commentError='';
  await tick();
  if(replyingTo)commentTextarea?.focus();
 }
 async function submitComment(event:SubmitEvent){
  event.preventDefault();
  if(!activeIssue||commentBusy||!commentBody.trim())return;
  rememberContact(email);
  commentBusy=true;
  commentError='';
  const targetIssueId=activeIssue.id;
  const req=++commentRequest;
  try{
   const response=await fetch('/api/visitor-feedback/'+data.projectId+'/issues/'+targetIssueId+'/comments?origin='+encodeURIComponent(data.parentOrigin),{
    method:'POST',
    credentials:'omit',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({
     body:commentBody,
     email,
     ...(replyingTo?{replyToId:replyingTo.id}:{})
    })
   });
   const result=await response.json().catch(()=>null);
   if(!response.ok)throw new Error(result?.error||'Could not post comment. Try again.');
   if(activeIssue&&activeIssue.id===targetIssueId){
    if(result?.comment)activeIssue={...activeIssue,comments:[...activeIssue.comments,result.comment]};
    commentBody='';
    replyingTo=null;
    if(isValidVisitorEmail(email))emailCollapsed=true;
   }
  }catch(cause){
   if(activeIssue?.id===targetIssueId)commentError=(cause as Error).message;
  }finally{
   if(req===commentRequest)commentBusy=false;
  }
 }
 function openIssue(event:MouseEvent,group:{page:string;current:boolean},issue:{id:string;feedbackNumber?:number;pin?:{selector:string;x:number;y:number;width?:number;height?:number;scrollContent?:true;signature?:string}}){
  if(!group.current)return;
  if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return;
  event.preventDefault();
  if(commentBusy)return;
  if(canPin&&issue.pin){
   window.parent.postMessage({
    type:'fieldnotes-focus-issue',
    issueId:issue.id,
    pin:issue.pin,
    feedbackNumber:issue.feedbackNumber,
    keepOpen:true
   },data.parentOrigin);
  }
  void openIssueDetail(issue.id);
 }
 function startPin(){
  shotMenuOpen=false;
  picking=true;
  window.parent.postMessage({type:'fieldnotes-start-pin'},data.parentOrigin);
 }
 function clearPin(){
  pin=null;
  if(attachmentMode==='pin'){
   attachment=undefined;
   attachmentMode=null;
  }
  if(canPin)window.parent.postMessage({type:'fieldnotes-clear-pin'},data.parentOrigin);
 }
 function clearAttachment(){
  attachment=undefined;
  attachmentMode=null;
 }
 function startStandaloneCapture(mode:'visible'|'full'){
  shotMenuOpen=false;
  if(!canCapture||busy||picking||capturing)return;
  capturing=true;
  captureIntent='attach';
  captureMode=mode;
  message='';
  captureId++;
  waitForCapture(3000,'The page widget did not respond. Refresh the website to retry.');
  window.parent.postMessage({type:'fieldnotes-capture',id:captureId,mode},data.parentOrigin);
 }
 function receiveWidgetMessage(event:MessageEvent){
  if(event.source!==window.parent||event.origin!==data.parentOrigin)return;
  if(event.data?.type==='fieldnotes-pins-hidden'){pinsVisible=false;return;}
  if(event.data?.type==='fieldnotes-open-issue'){
   if(!data.issueGroups||busy||commentBusy||picking||capturing)return;
   shotMenuOpen=false;
   let targetId=typeof event.data.issueId==='string'&&/^[a-f0-9]{24}$/.test(event.data.issueId)?event.data.issueId:'';
   if(!targetId&&Number.isSafeInteger(event.data.feedbackNumber)){
    const match=(data.issueGroups.find(g=>g.current)?.issues??[]).find(i=>i.feedbackNumber===event.data.feedbackNumber);
    if(match)targetId=match.id;
   }
   if(targetId){
    void openIssueDetail(targetId);
   }else{
    issueLoadRequest++;
    showingIssues=true;
    activeIssueId='missing';
    activeIssue=null;
    loadingIssue=false;
    issueError='This issue is no longer available on this page.';
    commentBody='';
    commentError='';
    replyingTo=null;
   }
   return;
  }
  if(picking&&event.data?.type==='fieldnotes-pin-result'){
   if(event.data.pin){
    pin=event.data.pin;
    attachment=undefined;
    attachmentMode=null;
   }
   picking=false;
  }
  if(!capturing||event.data?.id!==captureId)return;
  if(event.data.type==='fieldnotes-capture-started'){
   waitForCapture(60000,captureIntent==='attach'?'Capture timed out. Try again.':'Capture timed out. Try again or submit the issue without a screenshot.');
  }
  if(event.data.type==='fieldnotes-capture-result'){
   window.clearTimeout(captureTimer);
   const intent=captureIntent;
   const mode=captureMode;
   capturing=false;
   captureIntent='submit';
   captureMode='pin';
   if(event.data.image?.screenshot){
    if(mode!=='pin'&&pin){
     pin=null;
     if(canPin)window.parent.postMessage({type:'fieldnotes-clear-pin'},data.parentOrigin);
    }
    attachment=event.data.image;
    attachmentMode=mode;
    if(intent==='submit')void submit(attachment);
   }else{
    message=event.data.error||'Could not capture a screenshot.';
   }
  }
 }
 function cancelCapture(){
  if(!capturing)return;
  window.clearTimeout(captureTimer);
  capturing=false;
  captureIntent='submit';
  captureMode='pin';
  window.parent.postMessage({type:'fieldnotes-cancel-capture',id:captureId},data.parentOrigin);
 }
 function waitForCapture(ms:number,error:string){
  window.clearTimeout(captureTimer);
  captureTimer=window.setTimeout(()=>{cancelCapture();message=error;},ms);
 }
 function exitReviewMode(){
  if(busy||commentBusy||picking||capturing)return;
  if(canPin){
   window.parent.postMessage({type:'fieldnotes-clear-review',load:loadToken},data.parentOrigin);
   return;
  }
  const next=new URL(location.href);
  next.searchParams.delete('proof');
  location.replace(next.href);
 }
 function requestCapture(event:SubmitEvent){
  event.preventDefault();
  if(busy||picking||proofUnavailable)return;
  shotMenuOpen=false;
  rememberContact(email);
  if(event.submitter?.getAttribute('value')==='without-screenshot'){
   cancelCapture();
   void submit();
  }else if(attachment||!pin||!canCapture){
   void submit(attachment);
  }else if(!capturing){
   capturing=true;captureIntent='submit';captureMode='pin';message='';captureId++;
   waitForCapture(3000,'The page widget did not respond. You can send without a screenshot or refresh the website to retry.');
   window.parent.postMessage({type:'fieldnotes-capture',id:captureId,mode:'pin'},data.parentOrigin);
  }
 }
 function verifyHostPage(){
  const id=++captureId;
  return new Promise<void>((resolve,reject)=>{
   function finish(current:boolean){
    window.clearTimeout(timeout);
    window.removeEventListener('message',receive);
    if(current)resolve();
    else reject(new Error('The website changed or stopped responding. Reopen the issue form on the current page.'));
   }
   function receive(event:MessageEvent){
    if(event.source===window.parent&&event.origin===data.parentOrigin&&event.data?.type==='fieldnotes-page-result'&&event.data.id===id)
     finish(event.data.current===true);
   }
   const timeout=window.setTimeout(()=>finish(false),3000);
   window.addEventListener('message',receive);
   window.parent.postMessage({type:'fieldnotes-check-page',id,load:loadToken},data.parentOrigin);
  });
 }
 async function submit(image?:Capture){
  if(proofUnavailable)return;
  busy=true;message='';
  try{
   if(canPin)await verifyHostPage();
   const useProofChannel=!data.review&&Boolean(data.proofToken)&&!separateIssue;
   const endpoint=data.review?'/api/review-feedback/':useProofChannel?'/api/proof-feedback/':'/api/visitor-feedback/';
   const response=await fetch(endpoint+data.projectId,{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({widgetPublic:!!data.issueGroups&&!useProofChannel,review:data.review,...(useProofChannel?{proofToken:data.proofToken}:{}),page:data.page,environment:data.environment,email,title,description,pin,separateIssue,requireChanges:isProofCommentMode&&requireChanges,...image})});
   const result=await response.json().catch(()=>null);
   if(!response.ok){
    throw new Error(result?.error||(response.status===413?'The server rejected the screenshot size. Remove the screenshot, then try capturing with a smaller browser window.':'Could not report an issue. Try again.'));
   }
   sentAsProofComment=result?.kind==='proof_comment';
   sentWithScreenshot=!!image;sent=true;title='';description='';showDetails=false;separateIssue=false;requireChanges=false;attachment=undefined;attachmentMode=null;clearPin();
   if(isValidVisitorEmail(email))emailCollapsed=true;
   if(data.issueGroups){
    await invalidate('widget:issues');
    await tick();
    if(pinsVisible)syncPins(true);
   }
  }catch(error){message=(error as Error).message;}finally{busy=false;}
 }
</script>
<svelte:head><title>Issues · {data.projectName}</title><meta name="robots" content="noindex,nofollow"/><meta name="referrer" content="no-referrer"/></svelte:head>
<svelte:window onkeydown={(event)=>{if(event.key==='Escape'){if(shotMenuOpen){event.preventDefault();shotMenuOpen=false;shotToggle?.focus();}else if(replyingTo){event.preventDefault();replyingTo=null;}else close();}}} onblur={()=>{shotMenuOpen=false;}} onpointerdown={closeShotMenuOutside} onfocusin={closeShotMenuOutside} onmessage={receiveWidgetMessage}/>
<div class="standalone" class:visitor-sidebar={data.embedded}>
<main>
 {#if data.issueGroups || canPin}
  <div class="widget-topbar">
   {#if data.issueGroups}
    <div class="views" role="group" aria-label="Widget view">
     <button type="button" aria-pressed={!showingIssues} disabled={busy||commentBusy||picking||capturing} onclick={()=>{shotMenuOpen=false;void closeIssueDetail();showingIssues=false;}}>New</button>
     <button type="button" aria-pressed={showingIssues} disabled={busy||commentBusy||picking||capturing} onclick={()=>{shotMenuOpen=false;void closeIssueDetail();showingIssues=true;}}>Open</button>
    </div>
    {#if canPin}
     <button type="button" class="icon-btn eye-btn" aria-pressed={pinsVisible}
      aria-label={(pinsVisible?'Hide pins':'Show pins')+(currentPagePins.length?` (${currentPagePins.length})`:'')}
      title={(pinsVisible?'Hide pins':'Show pins')+(currentPagePins.length?` (${currentPagePins.length})`:'')}
      disabled={busy||commentBusy||picking||capturing} onclick={togglePins}>
      {#if pinsVisible}
       <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.75" stroke="currentColor" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" d="M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178Z"/>
        <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"/>
       </svg>
      {:else}
       <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.75" stroke="currentColor" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" d="M3.98 8.223A10.477 10.477 0 0 0 1.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.451 10.451 0 0 1 12 4.5c4.756 0 8.773 3.162 10.065 7.498a10.522 10.522 0 0 1-4.293 5.774M6.228 6.228 3 3m3.228 3.228 3.65 3.65m7.894 7.894L21 21m-3.228-3.228-3.65-3.65m0 0a3 3 0 1 0-4.243-4.243m4.242 4.242L9.88 9.88"/>
       </svg>
      {/if}
     </button>
    {/if}
   {/if}
   {#if canPin}
    <button type="button" class="icon-btn close-btn" aria-label="Close issues" disabled={busy||commentBusy} onclick={close}>
     <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>
    </button>
   {/if}
  </div>
 {/if}
 {#if data.issueGroups}
  <section hidden={!showingIssues} aria-label={activeIssueId?'Issue thread':'Project issues'}>
   {#if activeIssueId}
    <div class="issue-detail">
     <button type="button" class="back-link" disabled={commentBusy} onclick={()=>void closeIssueDetail(true)}>
      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.75" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18"/></svg>
      <span>All issues</span>
     </button>
     {#if loadingIssue && !activeIssue}
      <p role="status">Loading issue…</p>
     {:else if issueError && !activeIssue}
      <p class="error" role="alert">{issueError}</p>
     {:else if activeIssue}
      <header class="issue-detail-head">
       <h1 bind:this={issueHeading} tabindex="-1">{#if activeIssue.feedbackNumber}<span class="issue-number">#{activeIssue.feedbackNumber}</span> {/if}{activeIssue.title}</h1>
       <small class="issue-meta">Reported by {activeIssue.authorName} · <time datetime={activeIssue.createdAt}>{formatDate(activeIssue.createdAt)}</time></small>
      </header>
      {#if activeIssue.description}
       <div class="issue-description">
        <CommentMarkdown docId={'widget-report-'+activeIssue.id} body={activeIssue.description} linkImages={true} />
       </div>
      {/if}
      {#snippet commentCard(c:WidgetComment)}
       <article class="comment-card" class:reply-target={replyingTo?.id===c.id}>
        <div class="comment-head">
         <div class="comment-author-line">
          <strong>{c.authorName}</strong>
          {#if c.replyToId && c.replyToId!==c.parentId && commentAuthors.has(c.replyToId)}
           <span class="reply-ref">to {commentAuthors.get(c.replyToId)}</span>
          {/if}
          <small><time datetime={c.createdAt}>{formatDate(c.createdAt)}</time>{#if c.editedAt} · edited{/if}</small>
         </div>
         <button type="button" class="reply-btn" aria-label={'Reply to '+c.authorName} aria-pressed={replyingTo?.id===c.id} disabled={commentBusy} onclick={()=>void startReply(c)}>Reply</button>
        </div>
        <div class="comment-body">
         <CommentMarkdown docId={'widget-comment-'+c.id} body={c.body} linkImages={true} />
        </div>
       </article>
      {/snippet}
      <section class="thread-section" aria-label="Comments">
       <h2>Comments ({activeIssue.comments.filter(c=>!c.deleted).length})</h2>
       {#if issueThreads.length}
        <div class="thread-list">
         {#each issueThreads as thread (thread.root.id)}
          <div class="thread-group">
           {#if thread.root.deleted}
            <p class="deleted-comment">Comment deleted</p>
           {:else}
            {@render commentCard(thread.root)}
           {/if}
           {#if thread.replies.length}
            <div class="thread-replies">
             {#each thread.replies as reply (reply.id)}
              {@render commentCard(reply)}
             {/each}
            </div>
           {/if}
          </div>
         {/each}
        </div>
       {:else}
        <p class="empty-thread">No comments yet. Add a reply below.</p>
       {/if}
      </section>
      <form class="comment-form" onsubmit={submitComment}>
       {#if replyingTo}
        <div class="replying-banner">
         <span>Replying to <strong>{replyingTo.authorName}</strong></span>
         <button type="button" class="cancel-reply" disabled={commentBusy} onclick={()=>replyingTo=null}>Cancel</button>
        </div>
       {/if}
       <small>Your comment will be public while the issue is open. Keep personal information out of comments.</small>
       <label>
        {replyingTo?'Your reply':'Add a comment'}
        <textarea bind:this={commentTextarea} bind:value={commentBody} required maxlength="5000" rows="3" placeholder={replyingTo?'Write a reply…':activeIssue.pin?'Reply to this pin…':'Add a comment…'} disabled={commentBusy}></textarea>
       </label>
       {#if emailHidden}
        <div class="identity-bar">
         <div class="identity-copy">
          <span class="identity-label">Commenting as</span>
          <span class="identity-email">{email}</span>
         </div>
         <button type="button" class="identity-change" bind:this={commentEmailChangeBtn} disabled={commentBusy} onclick={()=>void editEmail('comment')}>Change</button>
        </div>
       {/if}
       <div class="email-field-wrap" hidden={emailHidden}>
        <div class="field-head-row">
         <label class="field-label-inline" for="comment-email">Email{#if !data.requireEmail} <span>(optional)</span>{/if}</label>
         {#if email.trim()}<button type="button" class="identity-done" disabled={commentBusy} onclick={()=>void doneEditingEmail(commentEmailInput,'comment')}>Done</button>{/if}
        </div>
        <input id="comment-email" bind:this={commentEmailInput} type="email" bind:value={email} required={data.requireEmail} maxlength="254" autocomplete="email" placeholder="you@example.com" disabled={commentBusy} oninvalid={()=>{emailCollapsed=false;}} oninput={(event)=>{clearEmailValidity();rememberContact(event.currentTarget.value);}}/>
       </div>
       {#if commentError}<p class="error" role="alert">{commentError}</p>{/if}
       <button type="submit" disabled={commentBusy||!commentBody.trim()}>{commentBusy?'Posting…':replyingTo?'Post reply':'Comment'}</button>
      </form>
     {/if}
    </div>
   {:else}
    <h1 bind:this={issuesListHeading} tabindex="-1">Issues by page</h1>
    {#each data.issueGroups as group (group.page)}
     {@const destination=widgetIssuePage(group.page,data.parentOrigin)}
     <details open={group.current}>
      <summary>
       <strong>{destination.label}</strong>
       {#if group.current}<span>Current page</span>{/if}
       <span>({group.issues.length})</span>
      </summary>
      {#if group.issues.length}
       <ul>
        {#each group.issues as issue}
         <li>
          <a class="issue-link" href={destination.href&&issueHref(destination.href,issue)} target={destination.target} rel="noopener noreferrer" onclick={(event)=>openIssue(event,group,issue)}>
           <span class="issue-title">{#if issue.feedbackNumber}<span class="issue-number">#{issue.feedbackNumber}</span> {/if}{issue.title}</span>
           {#if issue.pin}<small>Pinned</small>{/if}
          </a>
         </li>
        {/each}
       </ul>
      {:else}
       <p>No open issues on this page.</p>
      {/if}
     </details>
    {/each}
   {/if}
  </section>
 {/if}
 <div hidden={showingIssues}>
 {#if sent}
  <h1>Thank you!</h1><p role="status">{sentAsProofComment?'Your comment has been added to the proof.':sentWithScreenshot?'Your issue and screenshot have been sent to the team.':'Your issue has been sent to the team.'}</p>
  <button type="button" onclick={()=>sent=false}>Submit another</button>
 {:else}
  {#if data.review}
   <h1>What stood out?</h1>
   <p>Tell us what you liked or what you’d change.</p>
   <p class="review-page">{data.page}</p>
  {:else}
   <h1>What could be better?</h1>
   {#if !data.page.startsWith('file:') && !proofUnavailable && (!data.activeProof || separateIssue)}
    <p class="public-notice">Your summary, details, and page path {data.issueGroups?'will':'may'} be public while the issue is open. Keep personal information out of them.</p>
   {/if}
  {/if}
  <form onsubmit={requestCapture}>
   {#if canPin}
    <div class="capture-row">
     <button type="button" class="outline-btn" aria-pressed={Boolean(pin)} onclick={startPin} disabled={busy||picking||capturing}>{pin?'Move pin':'Pin issue'}</button>
     {#if canCapture}
      <span class="capture-or">or</span>
      <div class="split" bind:this={shotSplit}>
       <button type="button" class="split-primary" onclick={()=>startStandaloneCapture('visible')} disabled={busy||picking||capturing}>Take screenshot</button>
       <button type="button" class="split-toggle" bind:this={shotToggle} disabled={busy||picking||capturing}
        aria-label="Screenshot options" aria-haspopup="menu" aria-expanded={shotMenuOpen}
        onkeydown={shotMenuKey}
        onclick={()=>{ if(shotMenuOpen)shotMenuOpen=false; else void focusShotItem(1); }}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
         <path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
       </button>
       {#if shotMenuOpen}
        <div class="split-menu" class:align-right={shotMenuAlign==='right'} role="menu" aria-label="Screenshot options" tabindex="-1" onkeydown={shotMenuKey}>
         <button type="button" role="menuitem" tabindex="-1" disabled={busy||picking||capturing} onclick={()=>startStandaloneCapture('visible')}>Screenshot visible area</button>
         <button type="button" role="menuitem" tabindex="-1" disabled={busy||picking||capturing} onclick={()=>startStandaloneCapture('full')}>Screenshot full page</button>
        </div>
       {/if}
      </div>
     {/if}
    </div>
    {#if capturing && captureIntent==='attach'}
     <div class="capture-chip-row" role="status">
      <span>{captureMode==='full'?'Capturing full page…':'Waiting for tab capture…'}</span>
      <button type="button" class="capture-chip-clear" onclick={cancelCapture}>Cancel</button>
     </div>
     <small class="capture-chip-help">Choose this tab when Chrome asks what to share.</small>
    {:else if pin && !attachment}
     <div class="capture-chip-row" role="status">
      <span>Pin selected</span>
      <button type="button" class="capture-chip-clear" onclick={clearPin} disabled={busy||picking||capturing}>Remove</button>
     </div>
    {:else if attachment}
     <div class="capture-chip-row" role="status">
      <span>{attachmentMode==='full'?'Full page screenshot attached':attachmentMode==='visible'?'Visible area screenshot attached':'Screenshot attached'}</span>
      <button type="button" class="capture-chip-clear" onclick={clearAttachment} disabled={busy||picking||capturing}>Remove</button>
     </div>
    {/if}
   {/if}
   {#if proofUnavailable}
    <div class="proof-banner proof-unavailable" role="status">
     <p><strong>Proof review unavailable</strong> — This proof is no longer open for review, or this page isn’t included in it. Feedback submitted now won’t be attached to the proof.</p>
     <div class="proof-banner-actions">
      <button type="button" class="proof-action-btn" disabled={busy||picking||capturing} onclick={()=>{allowPublicFallback=true;}}>Submit as public issue instead</button>
      <button type="button" class="proof-exit-btn" disabled={busy||picking||capturing} onclick={exitReviewMode}>Exit review mode</button>
     </div>
    </div>
   {:else if data.activeProof}
    <div class="proof-banner">
     <p>
      <strong>Proof: {data.activeProof.title}</strong>
      {#if separateIssue}
       — This will be created as a separate issue outside this proof.
      {:else if pin || attachment}
       — This {pin?'pin':'screenshot'} will create a linked issue on the proof.
      {:else}
       — Without a pin or screenshot, this will add a comment to the proof.
      {/if}
     </p>
     {#if isProofCommentMode}
      <label class="proof-check"><input type="checkbox" bind:checked={requireChanges}/><span>Require changes on this proof</span></label>
     {/if}
     <label class="proof-check"><input type="checkbox" bind:checked={separateIssue}/><span>Add as a separate issue</span></label>
     {#if !data.review}
      <div class="proof-banner-actions">
       <button type="button" class="proof-exit-btn" disabled={busy||picking||capturing} onclick={exitReviewMode}>Exit review mode</button>
      </div>
     {/if}
    </div>
   {/if}
   <label class="summary-field">Summary<input bind:value={title} required maxlength="200" placeholder="What would you like us to know?"/></label>
   {#if showDetails}
    <div class="details-expanded">
     <div class="field-head-row">
      <label class="field-label-inline" for="visitor-details">Details <span>(optional)</span></label>
      <button type="button" class="details-hide-btn" onclick={()=>void hideDetails()}>Hide</button>
     </div>
     <textarea id="visitor-details" bind:this={detailsTextarea} bind:value={description} maxlength={isProofCommentMode ? 4500 : 10000} rows="4" placeholder="A little context helps."></textarea>
    </div>
   {:else}
    <div class="details-toggle-row">
     <button type="button" class="details-toggle-btn" bind:this={detailsToggleBtn} aria-expanded="false" onclick={()=>void openDetails()}>
      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15"/></svg>
      <span>{description.trim()?'Edit details':'Add more details'}</span>
     </button>
    </div>
   {/if}
   {#if emailHidden}
    <div class="identity-bar">
     <div class="identity-copy">
      <span class="identity-label">Commenting as</span>
      <span class="identity-email">{email}</span>
     </div>
     <button type="button" class="identity-change" bind:this={emailChangeBtn} disabled={busy||picking||capturing} onclick={()=>void editEmail('feedback')}>Change</button>
    </div>
   {/if}
   <div class="email-field-wrap" hidden={emailHidden}>
    <div class="field-head-row">
     <label class="field-label-inline" for="visitor-email">Email{#if !data.requireEmail} <span>(optional)</span>{/if}</label>
     {#if email.trim()}<button type="button" class="identity-done" disabled={busy||picking||capturing} onclick={()=>void doneEditingEmail(emailInput,'feedback')}>Done</button>{/if}
    </div>
    <input id="visitor-email" bind:this={emailInput} type="email" bind:value={email} required={data.requireEmail} maxlength="254" autocomplete="email" placeholder="you@example.com" aria-describedby={!data.requireEmail?'visitor-email-hint':undefined} oninvalid={()=>{emailCollapsed=false;}} oninput={(event)=>{clearEmailValidity();rememberContact(event.currentTarget.value);}}/>
    {#if !data.requireEmail}<small id="visitor-email-hint" class="field-hint">Add your email if you’d like us to follow up with you.</small>{/if}
   </div>
   {#if !data.review}<small class="page-path">Issue for {new URL(data.page).pathname}</small>{/if}
   {#if message}<p class="error" role="alert">{message}</p>{/if}
   <button type="submit" disabled={busy||picking||capturing||!ready||proofUnavailable}>{capturing&&captureIntent==='submit'?'Waiting for tab capture…':busy?'Sending…':attachment?'Send with screenshot':pin&&canCapture?'Capture & submit':isProofCommentMode?'Add comment':'Submit issue'}</button>
   {#if pin&&canCapture&&!attachment}{#if !(capturing&&captureIntent==='attach')}<small class="capture-help">Choose this tab when Chrome asks what to share.</small>{/if}<button class="without-screenshot" type="submit" value="without-screenshot" disabled={busy||picking||proofUnavailable||(capturing&&captureIntent==='attach')}>Send without screenshot</button>{/if}
  </form>
 {/if}
 </div>
</main>
<SiteFooter embedded={data.embedded} />
</div>
<style>
 :global(html:has(.visitor-sidebar)){background:#fff}
 .visitor-sidebar{min-height:100dvh;background:#fff}
 .visitor-sidebar main{padding-block:16px 20px}
 .widget-topbar{display:flex;align-items:center;gap:8px}
 .views{flex:0 0 auto;height:36px;display:inline-flex;gap:3px;padding:3px;background:var(--fn-soft);border-radius:9px}
 .views button{min-width:64px;height:100%;background:transparent;color:var(--fn-body);border-radius:6px;padding:0 14px;font-size:13px;line-height:1}
 .views button[aria-pressed=true]{background:var(--fn-surface);color:var(--fn-accent-ink);box-shadow:0 1px 3px #0002}
 .icon-btn{flex:none;width:36px;height:36px;padding:0;border-radius:9px;display:grid;place-items:center}
 .icon-btn svg{width:18px;height:18px;display:block}
 .eye-btn{background:var(--fn-soft);color:var(--fn-body)}
 .eye-btn:hover:not(:disabled){background:color-mix(in srgb,var(--fn-accent) 10%,var(--fn-soft));color:var(--fn-ink)}
 .eye-btn[aria-pressed=true]{background:var(--fn-accent);color:var(--fn-accent-contrast,white)}
 .eye-btn[aria-pressed=true]:hover:not(:disabled){filter:brightness(.95)}
 .close-btn{margin-left:auto;width:32px;background:transparent;color:var(--fn-body);border-radius:7px}
 .close-btn:hover:not(:disabled){background:var(--fn-soft);color:var(--fn-ink)}
 .close-btn svg{width:20px;height:20px}
 .public-notice{margin:0 0 14px;font-size:12px;line-height:1.45;color:var(--fn-muted)}
 .capture-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:0 0 16px}
 .capture-or{font-size:12.5px;color:var(--fn-muted);flex:none}
 .outline-btn{flex:0 0 auto;height:36px;padding:0 12px;border:1px solid color-mix(in srgb,var(--fn-ink) 16%,var(--fn-border));border-radius:8px;background:var(--fn-surface);color:var(--fn-ink);font-size:13px;line-height:1;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center}
 .outline-btn:hover:not(:disabled){background:var(--fn-canvas)}
 .outline-btn[aria-pressed=true]{background:var(--fn-soft);border-color:color-mix(in srgb,var(--fn-accent) 30%,var(--fn-border));color:var(--fn-accent-ink)}
 .split{position:relative;display:inline-flex;flex:0 0 auto}
 .split-primary{height:36px;padding:0 12px;border:1px solid color-mix(in srgb,var(--fn-ink) 16%,var(--fn-border));border-right:0;border-radius:8px 0 0 8px;background:var(--fn-surface);color:var(--fn-ink);font-size:13px;line-height:1;white-space:nowrap;display:inline-flex;align-items:center;justify-content:center}
 .split-toggle{flex:none;width:30px;height:36px;padding:0;border:1px solid color-mix(in srgb,var(--fn-ink) 16%,var(--fn-border));border-radius:0 8px 8px 0;background:var(--fn-surface);color:var(--fn-body);display:grid;place-items:center}
 .split-primary:hover:not(:disabled),.split-toggle:hover:not(:disabled),.split-toggle[aria-expanded=true]{background:var(--fn-canvas);color:var(--fn-ink)}
 .split-primary:focus-visible,.split-toggle:focus-visible{position:relative;z-index:1}
 .split-menu{position:absolute;top:calc(100% + 6px);left:0;right:auto;z-index:10;width:max-content;max-width:calc(100vw - 40px);padding:4px;border:1px solid var(--fn-border);border-radius:10px;background:var(--fn-surface);box-shadow:0 8px 24px #0002}
 .split-menu.align-right{left:auto;right:0}
 .split-menu [role=menuitem]{display:block;width:100%;text-align:left;background:transparent;color:var(--fn-ink);border-radius:6px;padding:8px 10px;font-size:13px;line-height:1.3}
 .split-menu [role=menuitem]:is(:hover,:focus){background:var(--fn-canvas)}
 .capture-chip-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;margin:-8px 0 14px;border-radius:7px;background:var(--fn-soft);font-size:12px;font-weight:500;color:var(--fn-accent-ink)}
 .capture-chip-clear{padding:0;background:transparent;color:var(--fn-muted);font-size:12px;font-weight:500;text-decoration:underline;text-underline-offset:2px}
 .capture-chip-clear:hover:not(:disabled){color:var(--fn-ink)}
 .capture-chip-help{margin:-10px 0 14px}
 .summary-field{margin:0 0 8px}
 .details-toggle-row{margin:0 0 14px}
 .details-toggle-btn{display:inline-flex;align-items:center;gap:5px;padding:3px 2px;border-radius:5px;background:transparent;color:var(--fn-body);font-size:12.5px;line-height:1.3}
 .details-toggle-btn:hover{color:var(--fn-accent-ink)}
 .details-toggle-btn svg{width:14px;height:14px;flex:none}
 .details-expanded{margin:6px 0 14px}
 .field-head-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
 .field-label-inline{margin:0;font-weight:600;font-size:13px;color:var(--fn-ink)}
 .details-hide-btn,.identity-done{padding:0;background:transparent;font-size:12px;line-height:1.2}
 .details-hide-btn{color:var(--fn-muted);font-weight:500}
 .details-hide-btn:hover{color:var(--fn-ink);text-decoration:underline;text-underline-offset:2px}
 .identity-done{color:var(--fn-accent-ink)}
 .identity-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 11px;margin:0 0 14px;border:1px solid var(--fn-border);border-radius:8px;background:var(--fn-canvas)}
 .identity-copy{min-width:0;display:flex;flex-direction:column;gap:1px}
 .identity-label{font-size:11px;line-height:1.3;color:var(--fn-muted)}
 .identity-email{font-size:13px;font-weight:600;line-height:1.3;color:var(--fn-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .identity-change{flex:none;padding:4px 6px;border-radius:5px;background:transparent;color:var(--fn-accent-ink);font-size:12.5px;line-height:1.2}
 .identity-change:hover:not(:disabled){background:var(--fn-soft)}
 .email-field-wrap{margin:0 0 14px}
 .email-field-wrap[hidden]{display:none}
 .field-hint{margin:6px 0 0;font-weight:400}
 .page-path{margin:0 0 12px}
 details{border-bottom:1px solid var(--fn-border);overflow-wrap:anywhere}
 summary{cursor:pointer;padding:14px 0}
 summary:focus-visible{outline:2px solid var(--fn-focus)}
 summary span{font-size:12px;color:var(--fn-muted);white-space:nowrap}
 summary strong{margin-right:4px}
 ul{list-style:none;margin:0;padding:0 0 8px}
 li{margin-bottom:6px;border-radius:7px;background:var(--fn-soft)}
 .issue-link{display:block;padding:10px 12px;border-radius:7px;color:inherit;text-decoration:none}
 .issue-link:hover{background:color-mix(in srgb,var(--fn-accent) 10%,var(--fn-soft))}
 .issue-link:focus-visible{outline:2px solid var(--fn-focus);outline-offset:2px}
 .issue-title{display:block}
 .issue-number{font-weight:700;color:var(--fn-accent-ink);margin-right:4px}
 li small{margin-top:3px;color:var(--fn-accent-ink)}
 .issue-detail{margin-top:14px}
 .back-link{display:inline-flex;align-items:center;gap:6px;padding:6px 0;background:transparent;color:var(--fn-accent-ink);font-size:13px}
 .back-link svg{width:15px;height:15px}
 .issue-detail-head h1{font-size:19px;margin:8px 0 4px;overflow-wrap:anywhere}
 .issue-meta{margin-bottom:12px}
 .issue-description{margin:10px 0 16px;padding:12px;border:1px solid var(--fn-border);border-radius:8px;background:var(--fn-soft);color:var(--fn-ink);overflow-wrap:anywhere}
 .thread-section{margin-top:16px}
 .thread-section h2{font-size:14px;margin:0 0 10px;color:var(--fn-ink)}
 .thread-list{display:flex;flex-direction:column;gap:10px}
 .thread-group{display:flex;flex-direction:column;gap:8px}
 .thread-replies{display:flex;flex-direction:column;gap:8px;margin-left:14px;padding-left:12px;border-left:2px solid var(--fn-border)}
 .comment-card{padding:10px 12px;border:1px solid var(--fn-border);border-radius:8px;background:var(--fn-surface)}
 .comment-card.reply-target{border-color:var(--fn-accent);box-shadow:0 0 0 1px var(--fn-accent)}
 .comment-head{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-bottom:6px}
 .comment-author-line{min-width:0;display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 6px}
 .comment-author-line strong{font-size:13px;color:var(--fn-ink);overflow-wrap:anywhere}
 .reply-ref{font-size:12px;color:var(--fn-muted)}
 .reply-btn{padding:3px 8px;border-radius:6px;background:var(--fn-soft);color:var(--fn-accent-ink);font-size:12px;flex:none}
 .reply-btn[aria-pressed=true]{background:var(--fn-accent);color:var(--fn-accent-contrast,white)}
 .comment-body{color:var(--fn-ink);font-size:13.5px;overflow-wrap:anywhere}
@supports (color: contrast-color(red)){.comment-body{color:contrast-color(var(--fn-surface))}}
 .deleted-comment{margin:0;font-size:12px;color:var(--fn-muted);font-style:italic}
 .empty-thread{margin:6px 0 0;font-size:13px}
 .comment-form{margin-top:16px;padding-top:14px;border-top:1px solid var(--fn-border)}
 .comment-form label:not(.field-label-inline){margin:12px 0}
 .comment-form textarea{transition:border-color .15s ease,box-shadow .15s ease}
 .comment-form textarea:focus {outline:2px solid var(--fn-ink);outline-offset:2px}
@media (forced-colors: active) { .comment-form textarea:focus {outline-color:Highlight} }
 @media(prefers-reduced-motion:reduce){.comment-form textarea{transition:none}}
 .replying-banner{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:7px;background:var(--fn-soft);font-size:12.5px;color:var(--fn-ink)}
 .cancel-reply{padding:4px 8px;border-radius:6px;background:transparent;color:var(--fn-accent-ink);font-size:12px}
 .proof-banner{margin:0 0 14px;padding:12px;border:1px solid var(--fn-border);border-radius:8px;background:var(--fn-soft)}
 .proof-banner.proof-unavailable{border-color:color-mix(in srgb,var(--fn-error-ink) 35%,var(--fn-border));background:var(--fn-error-bg)}
 .proof-banner p{margin:0 0 8px;color:var(--fn-body);font-size:12.5px}
 .proof-banner strong{color:var(--fn-ink)}
 .proof-banner-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
 .proof-action-btn{padding:6px 10px;border-radius:6px;background:var(--fn-surface);border:1px solid var(--fn-border);color:var(--fn-ink);font-size:12px;font-weight:600}
 .proof-exit-btn{padding:4px 0;background:transparent;color:var(--fn-accent-ink);font-size:12px;font-weight:600;text-decoration:underline;text-underline-offset:2px}
 .proof-check{display:flex;align-items:center;gap:8px;margin:6px 0 0;font-weight:500;font-size:12.5px;color:var(--fn-ink);cursor:pointer}
 .proof-check input{width:16px;height:16px;margin:0;flex:none;accent-color:var(--fn-accent)}
 .proof-check span{color:var(--fn-ink)}
 .review-page{overflow-wrap:anywhere}
 .capture-help{margin-top:8px}
 form>button.without-screenshot{margin-top:8px;background:var(--fn-soft);color:var(--fn-accent-ink)}

 :global(*){box-sizing:border-box;scrollbar-width:thin;scrollbar-color:var(--fn-scroll) transparent}:global(body){margin:0;background:var(--fn-surface);color:var(--fn-ink);font:14px/1.5 system-ui}main{position:relative;padding-block:24px}h1{font-size:21px;line-height:1.25;margin:18px 0 6px}h1+form{margin-top:14px}p{color:var(--fn-muted)}label{display:block;margin:16px 0;font-weight:600;font-size:13px}label span{font-weight:400;color:var(--fn-muted)}input,textarea{display:block;width:100%;margin-top:5px;padding:9px 10px;border:1px solid var(--fn-border);border-radius:7px;font:400 13.5px/1.45 system-ui}textarea{resize:vertical}button{border:0;background:var(--fn-accent);color:var(--fn-accent-contrast,white);padding:11px 16px;cursor:pointer;font:600 14px system-ui}button:disabled{opacity:.5}form>button{width:100%;margin-top:4px}input:focus,textarea:focus,button:focus-visible{outline:2px solid var(--fn-focus);outline-offset:2px}small{display:block;overflow-wrap:anywhere;color:var(--fn-muted);font-size:12px}.error{color:var(--fn-error-ink);background:var(--fn-error-bg);padding:10px;border-radius:6px}
</style>
