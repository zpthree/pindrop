<script lang="ts">
 import CommentMarkdown from '#lib/CommentMarkdown.svelte';
 import {formatDate} from '#lib/app/feedback.ts';
 import {issueLocationUrl} from '#lib/issue-location.ts';
 import SiteFooter from '#lib/SiteFooter.svelte';
 import {invalidate} from '$app/navigation';
 import {onMount,tick} from 'svelte';
 import type {PagePin} from '#lib/pin-anchor.ts';
 export let data;
 let showingIssues=false;
 let pinsVisible=false;
 let ready=false,canPin=false,canCapture=false;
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
 onMount(()=>{
  ready=true;canPin=data.embedded&&window.parent!==window;
  canCapture=canPin&&data.captureSupported;
  try{
   const contact=JSON.parse(localStorage.getItem(contactKey())||'null');
   if(!email&&typeof contact?.email==='string')email=contact.email;
   if(typeof contact?.name==='string'&&(!data.reviewerEmail||contact.email===data.reviewerEmail))name=contact.name;
  }catch{/* Feedback works even when browser storage is unavailable. */}
  if(data.reviewerEmail)rememberContact(email,name);
  if(canPin)window.parent.postMessage({type:'fieldnotes-ready',load:new URLSearchParams(location.search).get('load')},data.parentOrigin);
  return ()=>window.clearTimeout(captureTimer);
 });
 type Capture={screenshot:string;screenshotPin:{x:number;y:number};viewport:{width:number;height:number}};
 let attachment:Capture|undefined;
 let pin:PagePin|null=null;
 let picking=false,capturing=false,captureId=0,captureTimer:number|undefined;
 let email:string=data.reviewerEmail,name='',title='',description='',busy=false,message='',sent=false,sentWithScreenshot=false,sentAsProofComment=false;
 let separateIssue=false,requireChanges=false;
 $: isProofCommentMode=Boolean(data.activeProof)&&!separateIssue&&!pin&&!attachment;
 function contactKey(){return 'fieldnotes-visitor:'+data.projectId+':'+data.parentOrigin;}
 function rememberContact(email:string,name:string){
  try{
   if(email||name)localStorage.setItem(contactKey(),JSON.stringify({email,name}));
   else localStorage.removeItem(contactKey());
  }catch{/* Browser storage may be disabled in an embedded form. */}
 }
 function close(){
  if(busy||commentBusy||!canPin)return;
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
   const response=await fetch('/api/visitor-feedback/'+data.projectId+'/issues/'+id,{credentials:'omit'});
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
  rememberContact(email,name);
  commentBusy=true;
  commentError='';
  const targetIssueId=activeIssue.id;
  const req=++commentRequest;
  try{
   const response=await fetch('/api/visitor-feedback/'+data.projectId+'/issues/'+targetIssueId+'/comments',{
    method:'POST',
    credentials:'omit',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({
     body:commentBody,
     email,
     name,
     ...(replyingTo?{replyToId:replyingTo.id}:{})
    })
   });
   const result=await response.json().catch(()=>null);
   if(!response.ok)throw new Error(result?.error||'Could not post comment. Try again.');
   if(activeIssue&&activeIssue.id===targetIssueId){
    if(result?.comment)activeIssue={...activeIssue,comments:[...activeIssue.comments,result.comment]};
    commentBody='';
    replyingTo=null;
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
  picking=true;
  window.parent.postMessage({type:'fieldnotes-start-pin'},data.parentOrigin);
 }
 function clearPin(){
  pin=null;
  attachment=undefined;
  if(canPin)window.parent.postMessage({type:'fieldnotes-clear-pin'},data.parentOrigin);
 }
 function receiveWidgetMessage(event:MessageEvent){
  if(event.source!==window.parent||event.origin!==data.parentOrigin)return;
  if(event.data?.type==='fieldnotes-pins-hidden'){pinsVisible=false;return;}
  if(event.data?.type==='fieldnotes-open-issue'){
   if(!data.issueGroups||busy||commentBusy||picking||capturing)return;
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
   }
   picking=false;
  }
  if(!capturing||event.data?.id!==captureId)return;
  if(event.data.type==='fieldnotes-capture-started'){
   waitForCapture(60000,'Capture timed out. Try again or send feedback without a screenshot.');
  }
  if(event.data.type==='fieldnotes-capture-result'){
   window.clearTimeout(captureTimer);capturing=false;
   if(event.data.image?.screenshot){
    attachment=event.data.image;
    void submit(attachment);
   }
   else message=event.data.error||'Could not capture a screenshot.';
  }
 }
 function cancelCapture(){
  if(!capturing)return;
  window.clearTimeout(captureTimer);capturing=false;
  window.parent.postMessage({type:'fieldnotes-cancel-capture',id:captureId},data.parentOrigin);
 }
 function waitForCapture(ms:number,error:string){
  window.clearTimeout(captureTimer);
  captureTimer=window.setTimeout(()=>{cancelCapture();message=error;},ms);
 }
 function requestCapture(event:SubmitEvent){
  event.preventDefault();
  if(busy||picking)return;
  rememberContact(email,name);
  if(event.submitter?.getAttribute('value')==='without-screenshot'){
   cancelCapture();
   void submit();
  }else if(attachment||!pin||!canCapture){
   void submit(attachment);
  }else if(!capturing){
   capturing=true;message='';captureId++;
   waitForCapture(3000,'The page widget did not respond. You can send without a screenshot or refresh the website to retry.');
   window.parent.postMessage({type:'fieldnotes-capture',id:captureId},data.parentOrigin);
  }
 }
 function verifyHostPage(){
  const id=++captureId;
  return new Promise<void>((resolve,reject)=>{
   function finish(current:boolean){
    window.clearTimeout(timeout);
    window.removeEventListener('message',receive);
    if(current)resolve();
    else reject(new Error('The website changed or stopped responding. Reopen feedback on the current page.'));
   }
   function receive(event:MessageEvent){
    if(event.source===window.parent&&event.origin===data.parentOrigin&&event.data?.type==='fieldnotes-page-result'&&event.data.id===id)
     finish(event.data.current===true);
   }
   const timeout=window.setTimeout(()=>finish(false),3000);
   window.addEventListener('message',receive);
   window.parent.postMessage({type:'fieldnotes-check-page',id},data.parentOrigin);
  });
 }
 async function submit(image?:Capture){
  busy=true;message='';
  try{
   if(canPin)await verifyHostPage();
   const response=await fetch((data.review?'/api/review-feedback/':'/api/visitor-feedback/')+data.projectId,{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify({widgetPublic:!!data.issueGroups,review:data.review,page:data.page,environment:data.environment,email,name,title,description,pin,separateIssue,requireChanges:isProofCommentMode&&requireChanges,...image})});
   const result=await response.json().catch(()=>null);
   if(!response.ok){
    throw new Error(result?.error||(response.status===413?'The server rejected the screenshot size. Remove the screenshot, then try capturing with a smaller browser window.':'Could not send feedback. Try again.'));
   }
   sentAsProofComment=result?.kind==='proof_comment';
   sentWithScreenshot=!!image;sent=true;title='';description='';separateIssue=false;requireChanges=false;attachment=undefined;clearPin();
   if(data.issueGroups){
    await invalidate('widget:issues');
    await tick();
    if(pinsVisible)syncPins(true);
   }
  }catch(error){message=(error as Error).message;}finally{busy=false;}
 }
</script>
<svelte:head><title>Feedback · {data.projectName}</title><meta name="robots" content="noindex,nofollow"/><meta name="referrer" content="no-referrer"/></svelte:head>
<svelte:window onkeydown={(event)=>{if(event.key==='Escape'){if(replyingTo)replyingTo=null;else close();}}} onmessage={receiveWidgetMessage}/>
<div class="standalone" class:visitor-sidebar={data.embedded}>
<main>
 {#if canPin}<button class="close" aria-label="Close feedback" disabled={busy||commentBusy} onclick={close}><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg></button>{/if}
 <p class="brand"><span>{data.projectName}</span></p>
 {#if data.issueGroups}
  <div class="views" role="group" aria-label="Widget view">
   <button aria-pressed={!showingIssues} disabled={commentBusy} onclick={()=>{void closeIssueDetail();showingIssues=false;}}>Feedback</button>
   <button aria-pressed={showingIssues} disabled={busy||commentBusy||picking||capturing} onclick={()=>{void closeIssueDetail();showingIssues=true;}}>Issues</button>
  </div>
  {#if canPin}
   <div class="pin-visibility">
    <button type="button" class="toggle-pins" aria-pressed={pinsVisible} disabled={busy||commentBusy||picking||capturing} onclick={togglePins}>
     <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.75" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M15 10.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"/><path stroke-linecap="round" stroke-linejoin="round" d="M19.5 10.5c0 7.142-7.5 11.25-7.5 11.25S4.5 17.642 4.5 10.5a7.5 7.5 0 1 1 15 0Z"/></svg>
     <span>{pinsVisible?'Hide pins':'Show pins'}{#if currentPagePins.length} ({currentPagePins.length}){/if}</span>
    </button>
   </div>
  {/if}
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
       <small>Your comment and name will be public while the issue is open. Keep personal information out of comments.</small>
       <label>
        {replyingTo?'Your reply':'Add a comment'}
        <textarea bind:this={commentTextarea} bind:value={commentBody} required maxlength="5000" rows="3" placeholder={replyingTo?'Write a reply…':activeIssue.pin?'Reply to this pin…':'Add a comment…'} disabled={commentBusy}></textarea>
       </label>
       <label>Email{#if !data.requireEmail} <span>(optional)</span>{/if}<input type="email" bind:value={email} required={data.requireEmail} maxlength="254" autocomplete="email" disabled={commentBusy} oninput={(event)=>rememberContact(event.currentTarget.value,name)}/></label>
       <label>Your name <span>(optional)</span><input bind:value={name} maxlength="80" autocomplete="name" disabled={commentBusy} oninput={(event)=>rememberContact(email,event.currentTarget.value)}/></label>
       {#if commentError}<p class="error" role="alert">{commentError}</p>{/if}
       <button type="submit" disabled={commentBusy||!commentBody.trim()}>{commentBusy?'Posting…':replyingTo?'Post reply':'Post comment'}</button>
      </form>
     {/if}
    </div>
   {:else}
    <h1 bind:this={issuesListHeading} tabindex="-1">Issues by page</h1>
    {#each data.issueGroups as group (group.page)}
     <details open={group.current}>
      <summary>
       <strong>{new URL(group.page).origin===data.parentOrigin?new URL(group.page).pathname:group.page}</strong>
       {#if group.current}<span>Current page</span>{/if}
       <span>({group.issues.length})</span>
      </summary>
      {#if group.issues.length}
       <ul>
        {#each group.issues as issue}
         <li>
          <a class="issue-link" href={issueHref(group.page,issue)} target="_top" rel="noreferrer" onclick={(event)=>openIssue(event,group,issue)}>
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
  <h1>Thanks for your feedback!</h1><p role="status">{sentAsProofComment?'Your comment has been added to the proof.':sentWithScreenshot?'Your feedback and screenshot have been sent to the team.':'Your feedback has been sent to the team.'}</p>
  <button onclick={()=>sent=false}>Leave more feedback</button>
 {:else}
  {#if data.review}
   <h1>What stood out?</h1>
   <p>Tell us what you liked or what you’d change.</p>
   <p class="review-page">{data.page}</p>
  {:else}
   <h1>What could be better?</h1><p>No account needed. Share an idea or tell us what went wrong.</p>
  {/if}
  <form onsubmit={requestCapture}>
   {#if canPin}
    <div class="pin-controls">
     <button type="button" onclick={startPin} disabled={busy||picking||capturing}>{pin?'Move pin':'Pin feedback'}</button>
     {#if pin}<button type="button" onclick={clearPin} disabled={busy||picking||capturing}>Remove pin</button>{/if}
     <span role="status">{pin?'Pin selected.':''}</span>
    </div>
   {/if}
   {#if data.activeProof}
    <div class="proof-banner">
     <p>
      <strong>Proof: {data.activeProof.title}</strong>
      {#if separateIssue}
       — This will be created as a separate issue outside this proof.
      {:else if pin || attachment}
       — Pinned feedback will be linked as an issue on this proof.
      {:else}
       — Feedback without a pin or screenshot will be added as a comment on this proof.
      {/if}
     </p>
     {#if isProofCommentMode}
      <label class="proof-check"><input type="checkbox" bind:checked={requireChanges}/><span>Require changes on this proof</span></label>
     {/if}
     <label class="proof-check"><input type="checkbox" bind:checked={separateIssue}/><span>Add as a separate issue</span></label>
    </div>
   {/if}
   {#if !data.review&&!data.page.startsWith('file:')}
    <small>Your summary, details, name and page path {data.issueGroups?'will':'may'} be public while the issue is open. Keep personal information out of them.</small>
   {/if}
   <label>Summary<input bind:value={title} required maxlength="200" placeholder="What would you like us to know?"/></label>
   <label>Details <span>(optional)</span><textarea bind:value={description} maxlength={isProofCommentMode ? 4500 : 10000} rows="4" placeholder="A little context helps."></textarea></label>
   <label class:with-hint={!data.requireEmail}>Email{#if !data.requireEmail} <span>(optional)</span>{/if}<input type="email" bind:value={email} required={data.requireEmail} maxlength="254" autocomplete="email" aria-describedby={!data.requireEmail?'visitor-email-hint':undefined} oninput={(event)=>rememberContact(event.currentTarget.value,name)}/></label>
   {#if !data.requireEmail}<small id="visitor-email-hint" class="field-hint">Add your email if you’d like us to follow up with you.</small>{/if}
   <label>Your name <span>(optional)</span><input bind:value={name} maxlength="80" autocomplete="name" oninput={(event)=>rememberContact(email,event.currentTarget.value)}/></label>
   {#if attachment}
    <div class="pin-controls"><span role="status">Screenshot attached</span><button type="button" onclick={()=>attachment=undefined} disabled={busy}>Remove screenshot</button></div>
   {/if}
   {#if !data.review}<small>Feedback for {new URL(data.page).pathname}</small>{/if}
   {#if message}<p class="error" role="alert">{message}</p>{/if}
   <button type="submit" disabled={busy||picking||capturing||!ready}>{capturing?'Waiting for tab capture…':busy?'Sending…':attachment?'Send with screenshot':pin&&canCapture?'Capture & submit':'Send feedback'}</button>
   {#if pin&&canCapture&&!attachment}<small class="capture-help">Choose this tab when Chrome asks what to share.</small><button class="without-screenshot" type="submit" value="without-screenshot" disabled={busy||picking}>Send without screenshot</button>{/if}
  </form>
 {/if}
 </div>
</main>
<SiteFooter embedded={data.embedded} />
</div>
<style>
 :global(html:has(.visitor-sidebar)){background:#fff}
 .visitor-sidebar{min-height:100dvh;background:#fff}
 .views{display:flex;gap:4px;padding:4px;background:var(--fn-soft);border-radius:9px}
 .views button{flex:1;background:transparent;color:var(--fn-body);border-radius:6px;padding:9px}
 .views button[aria-pressed=true]{background:var(--fn-surface);color:var(--fn-accent-ink);box-shadow:0 1px 3px #0002}
 .pin-visibility{margin-top:10px}
 .toggle-pins{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;padding:8px 12px;border-radius:8px;background:var(--fn-soft);color:var(--fn-accent-ink);font-size:13px}
 .toggle-pins[aria-pressed=true]{background:var(--fn-accent);color:var(--fn-accent-contrast,white)}
 .toggle-pins svg{width:16px;height:16px;flex:none}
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
 .deleted-comment{margin:0;font-size:12px;color:var(--fn-muted);font-style:italic}
 .empty-thread{margin:6px 0 0;font-size:13px}
 .comment-form{margin-top:16px;padding-top:14px;border-top:1px solid var(--fn-border)}
 .comment-form label{margin:12px 0}
 .replying-banner{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:7px;background:var(--fn-soft);font-size:12.5px;color:var(--fn-ink)}
 .cancel-reply{padding:4px 8px;border-radius:6px;background:transparent;color:var(--fn-accent-ink);font-size:12px}
 .pin-controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:16px}
 .pin-controls button{background:var(--fn-soft);color:var(--fn-accent-ink)}
 .proof-banner{margin:14px 0;padding:12px;border:1px solid var(--fn-border);border-radius:8px;background:var(--fn-soft)}
 .proof-banner p{margin:0 0 8px;color:var(--fn-body);font-size:12.5px}
 .proof-banner strong{color:var(--fn-ink)}
 .proof-check{display:flex;align-items:center;gap:8px;margin:6px 0 0;font-weight:500;font-size:12.5px;color:var(--fn-ink);cursor:pointer}
 .proof-check input{width:16px;height:16px;margin:0;flex:none;accent-color:var(--fn-accent)}
 .proof-check span{color:var(--fn-ink)}
 .review-page{overflow-wrap:anywhere}
 .with-hint{margin-bottom:6px}
 .field-hint{margin:0 0 16px;font-weight:400}
 .capture-help{margin-top:8px}
 form>button.without-screenshot{margin-top:8px;background:var(--fn-soft);color:var(--fn-accent-ink)}

 :global(*){box-sizing:border-box;scrollbar-width:thin;scrollbar-color:var(--fn-scroll) transparent}:global(body){margin:0;background:var(--fn-surface);color:var(--fn-ink);font:14px/1.5 system-ui}main{position:relative;padding-block:24px}.brand{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--fn-accent-ink);font-weight:700;padding-right:28px}h1{font-size:23px;line-height:1.25;margin:16px 0 8px}p{color:var(--fn-muted)}label{display:block;margin:16px 0;font-weight:600;font-size:13px}label span{font-weight:400;color:var(--fn-muted)}input,textarea{display:block;width:100%;margin-top:6px;padding:10px;border:1px solid var(--fn-border);border-radius:7px;font:inherit}textarea{resize:vertical}button{border:0;background:var(--fn-accent);color:var(--fn-accent-contrast,white);padding:11px 16px;cursor:pointer;font:600 14px system-ui}button:disabled{opacity:.5}form>button{width:100%;margin-top:16px}.close{position:absolute;top:16px;right:0;background:transparent;color:var(--fn-body);padding:4px;display:grid;place-items:center}.close svg{width:22px;height:22px}input:focus,textarea:focus,button:focus-visible{outline:2px solid var(--fn-focus);outline-offset:2px}small{display:block;overflow-wrap:anywhere;color:var(--fn-muted);font-size:12px}.error{color:var(--fn-error-ink);background:var(--fn-error-bg);padding:10px;border-radius:6px}
</style>
