<script lang="ts">
 import {mentionMenu} from '../../src/lib/mention-menu';
 import type {Participant} from '../../src/lib/mentions';
 import {statusLabels} from '../../src/lib/app/feedback';
 import PinRectangle from '../../src/lib/PinRectangle.svelte';
 import type {PinPosition} from '../../src/lib/pin-selection';
 import BrandMark from '../../src/lib/BrandMark.svelte';
 import StatusBadge from '../../src/lib/app/StatusBadge.svelte';
 import {icons} from './icons';
 import {searchSelect} from '../../src/lib/search-select';
 import {peekPin} from '../../src/lib/peek-pin';
 import PdfPage from './PdfPage.svelte';
 import CommentMarkdown from '../../src/lib/CommentMarkdown.svelte';
 import {onMount,onDestroy,afterUpdate,tick} from 'svelte';
 import type {PDFDocumentProxy} from 'pdfjs-dist/legacy/build/pdf.mjs';
 import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
 let source='',reports:Record<string,any>[]=[],doc:PDFDocumentProxy|undefined,showResolved=false;
 let sidebar:HTMLElement;
 function fileName(url:string){
  const name=new URL(url).pathname.split('/').at(-1)!;
  try{return decodeURIComponent(name);}catch{return name;}
 }
 $: filename=source?fileName(source):'';
 $: resolvedCount=reports.filter(report=>report.status==='resolved').length;
 let projects:{_id:string;name:string}[]=[],projectId='',isPdf=true;
 let canCreateProjects=false,creating=false,newName='',confirmFile=false;
 const filePermission={origins:['file:///*']};
 let fileAccess:'disabled'|'ask'|'granted'='ask';
 let pinsVisible=true;
 let jumpPage:number|undefined=1;
 $: jumpPage=pageNumber;
 let pageNumber=1,zoom=1,loading=true,busy=false,error='',notice='',documentId='';
 let title='',description='',placing=false,draft:(PinPosition & {pageNumber:number})|null=null,selected:Record<string,any>|null=null,comments:Record<string,any>[]=[],comment='';
 let profileBase='',connector='';
 let mentionable:Participant[]=[];
 let replyInput:HTMLTextAreaElement;
 const searchGuests=(query:string,after:string)=>request('pdf-mentions',{id:selected?._id,query,after});
 let frame=0,peekUntil=0;
 function peek(){peekUntil=performance.now()+300;scheduleConnector();}
 function feedbackNumber(report:Record<string,any>){return report.feedbackNumber??'–';}
 function updateConnector(){
  frame=0;if(performance.now()<peekUntil)scheduleConnector();const pin=document.querySelector('.pin.active'),anchor=document.querySelector('.selected-feedback h3'),workspace=document.querySelector<HTMLElement>('.workspace'),aside=sidebar;
  if(!pin||!anchor||!workspace||!aside||aside.offsetTop>workspace.offsetTop){connector='';return;}
  const p=pin.getBoundingClientRect(),a=anchor.getBoundingClientRect(),w=workspace.getBoundingClientRect(),side=aside.getBoundingClientRect();
  const x=p.x+p.width/2,y=p.y+p.height/2,endX=a.left,endY=a.y+a.height/2;
  if(x<w.left||x>w.right||y<Math.max(0,w.top)||y>Math.min(innerHeight,w.bottom)||endY<Math.max(0,side.top)||endY>Math.min(innerHeight,side.bottom)){connector='';return;}
  const bend=Math.max(40,Math.abs(endX-x)*.45);connector=`M ${x} ${y} C ${x+bend} ${y}, ${endX-bend} ${endY}, ${endX} ${endY}`;
 }
 function scheduleConnector(){if(!frame)frame=requestAnimationFrame(updateConnector);}
 afterUpdate(scheduleConnector);
 onMount(()=>{
  // A viewer belongs to one session. Discard its DOM and pending work on sign-out or account change.
  const authChanged=(changes:Record<string,chrome.storage.StorageChange>,area:string)=>{
   if(area==='local'&&changes.token)location.replace(chrome.runtime.getURL('settings.html'));
  };
  chrome.storage.onChanged.addListener(authChanged);
  document.addEventListener('pin-peek',peek);document.addEventListener('scroll',scheduleConnector,true);window.addEventListener('resize',scheduleConnector);
  const observer=new ResizeObserver(scheduleConnector);document.querySelectorAll('main,.workspace,aside').forEach(node=>observer.observe(node));
  return()=>{chrome.storage.onChanged.removeListener(authChanged);document.removeEventListener('pin-peek',peek);document.removeEventListener('scroll',scheduleConnector,true);window.removeEventListener('resize',scheduleConnector);observer.disconnect();cancelAnimationFrame(frame);};
 });
 let loadTask:any,pendingReport='';
 let canvases:Record<number,HTMLCanvasElement>={};
 const visibility=new Map<number,number>();
 function ready(number:number,canvas:HTMLCanvasElement|null){if(canvas)canvases[number]=canvas;else delete canvases[number];canvases={...canvases};}
 function visible(number:number,ratio:number){visibility.set(number,ratio);const best=[...visibility].sort((a,b)=>b[1]-a[1])[0];if(best?.[1]>0)pageNumber=best[0];}
 $: visibleReports=showResolved?reports:reports.filter(report=>report.status!=='resolved');
 $: pins=pinsVisible&&!placing?visibleReports.filter(report=>report.pdfPin?.documentId===documentId):[];
 async function request(type:string,values:Record<string,unknown>={}){const result=await chrome.runtime.sendMessage({type,...values});if(result.error)throw new Error(result.error);return result;}
 async function refresh(next=projectId){
  const context=await request('pdf-context',{projectId:next});
  source=context.page;isPdf=new URL(source).pathname.toLowerCase().endsWith('.pdf');
  projects=context.projects;projectId=context.projectId;
  canCreateProjects=context.canCreateProjects;confirmFile=context.confirmFile===true;
  creating=!projects.length&&canCreateProjects;
  reports=context.reports||[];pendingReport=context.pendingReport||'';
  profileBase=context.profileBase||'';
 }
 async function changeProject(next:string,select?:HTMLSelectElement){
  if(next==='__new__'){creating=true;return;}
  busy=true;error='';notice='';
  try{
   if(next!==projectId){await refresh(next);selected=null;showResolved=false;sidebar?.scrollTo(0,0);}
   creating=false;
  }catch(cause){
   if(select)select.value=creating?'__new__':projectId;
   error=(cause as Error).message;
  }
  finally{busy=false;}
 }
 async function createProject(){
  if(!newName.trim()||busy)return;
  busy=true;error='';
  try{
   const project=await request('pdf-create-project',{name:newName.trim()});
   newName='';await changeProject(project._id);
  }catch(cause){error=(cause as Error).message;}
  finally{busy=false;}
 }
 async function openFile(){
  loading=true;error='';
  try{await refresh();if(isPdf)await loadLocal();}
  catch(cause){error=(cause as Error).message;}
  finally{loading=false;}
 }
 async function saveNote(){
  if(busy||creating||!projectId||!title.trim())return;
  busy=true;error='';notice='';
  try{await request('pdf-note',{projectId,title,description});title='';description='';notice='Feedback saved.';await refresh();}
  catch(cause){error=(cause as Error).message;}
  finally{busy=false;}
 }
 onMount(()=>{void openFile();});
 onDestroy(()=>{void loadTask?.destroy().catch(()=>{});});
 async function openBytes(bytes:ArrayBuffer){
  if(bytes.byteLength>100*1024*1024)throw new Error('Choose a PDF smaller than 100 MB.');
  const {getDocument,GlobalWorkerOptions}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  GlobalWorkerOptions.workerSrc=workerUrl;
  documentId=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(n=>n.toString(16).padStart(2,'0')).join('');
  if(loadTask)await loadTask.destroy();
  doc=undefined;draft=null;selected=null;pageNumber=1;canvases={};visibility.clear();await tick();
  loadTask=getDocument({data:new Uint8Array(bytes),cMapUrl:chrome.runtime.getURL('pdf-assets/cmaps/'),cMapPacked:true,standardFontDataUrl:chrome.runtime.getURL('pdf-assets/standard_fonts/'),wasmUrl:chrome.runtime.getURL('pdf-assets/wasm/')});
  doc=await loadTask.promise;await tick();if(pendingReport){const report=reports.find(item=>item._id===pendingReport);if(report){if(report.status==='resolved')showResolved=true;await select(report,true);}}
 }
 async function loadLocal(){
  // Chrome logs a blocked file fetch even if the rejected promise is caught.
  if(!await chrome.extension.isAllowedFileSchemeAccess()){fileAccess='disabled';return;}
  if(!await chrome.permissions.contains(filePermission)){fileAccess='ask';return;}
  fileAccess='granted';
  if(confirmFile)return;
  let bytes:ArrayBuffer;
  try{
   const response=await fetch(source);
   if(!response.ok)throw new Error();
   if(Number(response.headers.get('content-length'))>100*1024*1024)throw new RangeError('Choose a PDF smaller than 100 MB.');
   bytes=await response.arrayBuffer();
  }catch(cause){
   if(cause instanceof RangeError)throw cause;
   throw new Error('Could not read this PDF. Check that it is still at the saved location or choose it below.');
  }
  await openBytes(bytes);
 }
 async function grantAccess(){
  error='';loading=true;
  try{
   // Request the optional host permission directly from the button click.
   if(fileAccess==='ask'&&!await chrome.permissions.request(filePermission)){
    throw new Error('File access was declined. You can choose the PDF instead.');
   }
   confirmFile=false;
   await loadLocal();
  }catch(cause){error=(cause as Error).message;}
  finally{loading=false;}
 }
 async function choose(event:Event){
  const picker=event.currentTarget as HTMLInputElement;
  const file=picker.files?.[0];if(!file)return;
  picker.value='';error='';loading=true;
  try{if(file.size>100*1024*1024)throw new Error('Choose a PDF smaller than 100 MB.');if(file.name!==filename)throw new Error('Choose the same file named in the URL above.');await openBytes(await file.arrayBuffer());}catch(cause){error=(cause as Error).message;}finally{loading=false;}
 }
 async function navigate(next:number){if(!doc||!Number.isInteger(next)||next<1||next>doc.numPages)return;pageNumber=next;await tick();document.getElementById('pdf-page-'+next)?.scrollIntoView({block:'start',behavior:'instant'});}
 function resize(amount:number){zoom=Math.max(.5,Math.min(2,zoom+amount));}
 function place(position:PinPosition,number:number){
  if(!placing||!canvases[number]||busy)return;
  draft={pageNumber:number,...position};placing=false;selected=null;notice='';sidebar.scrollTop=0;
 }
 function screenshot(number:number){
  const canvas=canvases[number];if(!canvas)throw new Error('Wait for the pinned page to finish rendering.');
  const shot=document.createElement('canvas');
  for(const limit of [1400,1000,700]){const ratio=Math.min(1,limit/Math.max(canvas.width,canvas.height));shot.width=Math.max(1,Math.round(canvas.width*ratio));shot.height=Math.max(1,Math.round(canvas.height*ratio));shot.getContext('2d')!.drawImage(canvas,0,0,shot.width,shot.height);const data=shot.toDataURL('image/png');if(data.length<2700000)return data;}
  throw new Error('This page screenshot is too large.');
 }
 async function save(){if(busy||creating||!projectId||!title.trim()||!draft||!canvases[draft.pageNumber])return;busy=true;error='';try{
  await request('pdf-create',{projectId,title,description,pdfPin:{...draft,documentId},screenshot:screenshot(draft.pageNumber)});
  draft=null;pinsVisible=true;title='';description='';notice='Feedback saved.';await refresh();
 }catch(cause){error=(cause as Error).message;}finally{busy=false;}}
 async function updateScreenshot(){
  if(busy||creating||!selected?.pdfPin||selected.pdfPin.pageNumber!==pageNumber)return;
  const id=selected._id;
  busy=true;error='';notice='';
  try{
   await request('pdf-update-screenshot',{projectId,id,documentId,pageNumber,screenshot:screenshot(pageNumber)});
   if(selected?._id===id)notice='Screenshot saved. View its history in the inbox.';
  }catch(cause){error=(cause as Error).message;}
  finally{busy=false;}
 }
 let selectionRequest=0;
 async function select(report:Record<string,any>,fromList=false){
  if(draft)return;
  const requestId=++selectionRequest;
  error='';notice='';placing=false;
  try{
   const detail=await request('pdf-detail',{id:report._id});
   if(requestId!==selectionRequest||!reports.some(item=>item._id===report._id)||draft||placing)return;
   selected=detail.report;comments=detail.comments;mentionable=detail.mentionable||[];
   profileBase=detail.profileBase||'';comment='';
   const locate=fromList&&report.pdfPin?.documentId===documentId;
   if(locate)pinsVisible=true;
   await tick();
   sidebar.scrollTop=0;
   if(locate)document.querySelector('.pin.active')?.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
   scheduleConnector();
  }catch(cause){error=(cause as Error).message;}
 }
 async function reply(){if(busy||creating||!projectId||!comment.trim()||!selected)return;busy=true;error='';try{await request('pdf-comment',{id:selected._id,body:comment});await select(selected);}catch(cause){error=(cause as Error).message;}finally{busy=false;}}
</script>
<svelte:head><title>{isPdf?'PDF review':'File feedback'} · pindrop</title></svelte:head>
<svelte:window onkeydown={event=>{if(event.key==='Escape'&&placing)placing=false;}}/>
 {#snippet projectPicker()}
  <div class="project-picker">
   <label>Project
    <select aria-label="Project" disabled={busy} value={creating?'__new__':projectId}
     use:searchSelect={creating?'__new__':projectId}
     onchange={event=>void changeProject(event.currentTarget.value,event.currentTarget)}>
     <option disabled hidden value="">Select a project</option>
     {#each projects as project}<option value={project._id}>{project.name}</option>{/each}
     {#if canCreateProjects}<option value="__new__">+ Create a new project</option>{/if}
    </select>
   </label>
   {#if creating}
    <label>New project name<input bind:value={newName} maxlength="100" disabled={busy}
     onkeydown={event=>{if(event.key==='Enter'){event.preventDefault();void createProject();}}}/></label>
    <button type="button" disabled={busy||!newName.trim()} onclick={createProject}>Create project</button>
   {:else if !projects.length}
    <small>Ask an admin to create a project to save feedback.</small>
   {/if}
  </div>
 {/snippet}
<header class="extension-header">
 <div class="file-info">
  <div class="extension-brand"><BrandMark size="sm" /></div>
  <b title={source}>{filename||(isPdf?'PDF review':'File feedback')}</b>
 </div>
 {#if doc}
  <nav aria-label="PDF controls">
   <form class="page-jump" onsubmit={event=>{event.preventDefault();if(jumpPage!==undefined)void navigate(jumpPage);}}>
    <label>Page <input aria-label="Page number" type="number" inputmode="numeric" min="1" max={doc.numPages} step="1" required bind:value={jumpPage}/></label>
    <span>of {doc.numPages}</span>
   </form>
   <button class="secondary" aria-label="Zoom out" disabled={busy||zoom<=.5} onclick={()=>resize(-.25)}>{@html icons.minus}</button>
   <span>{Math.round(zoom*100)}%</span>
   <button class="secondary" aria-label="Zoom in" disabled={busy||zoom>=2} onclick={()=>resize(.25)}>{@html icons.plus}</button>
  </nav>
 {/if}
 <button class="settings" aria-label="Settings" title="Settings" onclick={()=>chrome.runtime.openOptionsPage()}>{@html icons.settings}</button>
</header>
{#if error}<p class="error" role="alert">{error}</p>{/if}
{#if loading}<p role="status">Loading file…</p>{/if}
{#if !loading&&source&&!isPdf}
 <form class="load panel" onsubmit={event=>{event.preventDefault();void saveNote();}}>
  <h1>File feedback</h1>
  {@render projectPicker()}
  <p>Only the file path and your note will be shared.</p>
  <label>Title<input required maxlength="200" bind:value={title}/></label>
  <label>Details<textarea rows="4" maxlength="10000" bind:value={description}></textarea></label>
  <button disabled={busy||creating||!projectId}>Save feedback</button>
  {#if notice}<p role="status">{notice}</p>{/if}
  <section class="reports" aria-label="Existing feedback">
   <h2>Existing feedback</h2>
   {#if resolvedCount}<label><input type="checkbox" bind:checked={showResolved}/> Show resolved ({resolvedCount})</label>{/if}
   {#each visibleReports as report (report._id)}
    <article><h3>{report.title}</h3><small>{statusLabels[report.status as keyof typeof statusLabels]}</small>
     {#if report.description}<div class="description"><CommentMarkdown linkImages={Boolean(report.apiSubmitted||report.visitorSubmitted)} docId={'report-list-'+report._id} body={report.description} {profileBase} /></div>{/if}
    </article>
   {:else}<p>{resolvedCount?'All feedback is resolved.':'No feedback yet.'}</p>{/each}
  </section>
 </form>
{:else if !doc&&!loading&&source}
 <section class="load panel">
  <h1>Open the local PDF</h1>
  <p>{source}</p>
  <p>The PDF stays on this computer. Saving feedback shares a screenshot of the pinned page.</p>
  {#if fileAccess==='disabled'}
   <p>In Chrome, go to Extensions → Manage extensions → pindrop → Details and turn on “Allow access to file URLs”.</p>
   <button onclick={grantAccess}>Check file access again</button>
  {:else if fileAccess==='ask'}
   <p>Allow pindrop to read local files to open PDFs automatically, or choose just this file below.</p>
   <button onclick={grantAccess}>Enable file access and open PDF</button>
  {:else}
   <button onclick={grantAccess}>{confirmFile?'Open this PDF':'Try again'}</button>
  {/if}
  <label>Or choose this PDF<input type="file" accept=".pdf,application/pdf" onchange={choose}/></label>
 </section>
{/if}
<main class:hidden={!doc}>
 <div class="workspace">
  {#if doc}{#each Array(doc.numPages) as _,index}
   <PdfPage {doc} number={index+1} retain={draft?.pageNumber===index+1} {zoom} {placing} {ready} {visible} {place} failed={message=>error=message}>
    {#each pins.filter(report=>report.pdfPin.pageNumber===index+1) as report (report._id)}<PinRectangle position={report.pdfPin}/><button use:peekPin disabled={!!draft} title="Drag aside to peek underneath" class="pin" class:active={selected?._id===report._id} style:left={report.pdfPin.x*100+'%'} style:top={report.pdfPin.y*100+'%'} aria-label={'Open feedback: '+report.title} onclick={(event)=>{event.stopPropagation();void select(report);}}>{feedbackNumber(report)}</button>{/each}
    {#if draft?.pageNumber===index+1}<PinRectangle position={draft}/><span class="pin draft" style:left={draft.x*100+'%'} style:top={draft.y*100+'%'}>+</span>{/if}
   </PdfPage>
  {/each}{/if}
 </div>
 <aside bind:this={sidebar} aria-label="PDF feedback">
  <div class="sidebar-heading">
   <h2>Feedback</h2>
   {#if selected}<button class="secondary" onclick={()=>selected=null}>Close details</button>{/if}
  </div>
  {@render projectPicker()}
  {#if !draft}
   <div class="pin-actions">
    <button disabled={busy} onclick={()=>{placing=!placing;selected=null;notice='';sidebar.scrollTop=0;}}>
     {placing?'Cancel pin':'Drop pin'}
    </button>
    <button class="secondary" disabled={busy||placing} onclick={()=>pinsVisible=!pinsVisible}>
     {pinsVisible?'Hide pins':'Show pins'}
    </button>
   </div>
  {/if}
  {#if notice}<p class="notice" role="status">{notice}</p>{/if}
  {#if placing}<p class="info" role="status">Click to drop a pin or drag to select an area.</p>{/if}
  {#if draft}<small>The PDF stays local. Saved pins include a screenshot of the page.</small>{/if}
  {#if draft}<form onsubmit={(event)=>{event.preventDefault();save();}}><h3>New pin · Page {draft.pageNumber}</h3><label>Title<input bind:value={title} required maxlength="200"/></label><label>Details<textarea bind:value={description} rows="4" maxlength="10000"></textarea></label><div class="form-actions"><button disabled={busy||creating||!projectId||!canvases[draft.pageNumber]}>Save feedback</button><button type="button" class="secondary" disabled={busy} onclick={()=>draft=null}>Cancel</button></div></form>{/if}
  {#if selected}<section class="selected-feedback"><h3><span class="feedback-number">{feedbackNumber(selected)}</span> {selected.title}</h3>{#if selected.description}<div class="description"><CommentMarkdown linkImages={Boolean(selected.apiSubmitted||selected.visitorSubmitted)} docId={'report-'+selected._id} body={selected.description} {profileBase} /></div>{/if}
   {#if doc&&selected.pdfPin&&selected.pdfPin.pageNumber<=doc.numPages}
    {@const number=selected.pdfPin.pageNumber}
    {#if pageNumber===number}
     <button class="secondary" disabled={busy||creating||!canvases[number]} onclick={updateScreenshot}>Update screenshot</button>
     <small>Shares all of page {number}. {selected.pdfPin.documentId===documentId?'Earlier screenshots stay in the inbox.':'This PDF has changed, so the original marker will be omitted.'}</small>
    {:else}
     <button class="secondary" disabled={busy} onclick={()=>navigate(number)}>Go to page {number} to update screenshot</button>
    {/if}
   {/if}
   {#each comments as entry}<div class="comment"><CommentMarkdown linkImages={!!entry.apiSubmitted} docId={entry._id} body={entry.body} mentions={entry.mentions||[]} {profileBase} /></div>{/each}<form onsubmit={(event)=>{event.preventDefault();reply();}}><label>Reply<textarea bind:this={replyInput} bind:value={comment} required maxlength="5000"></textarea></label>
   {#if replyInput}
    <div class="mention-menu" use:mentionMenu={{input:replyInput,people:mentionable,search:searchGuests}} aria-label="Mention suggestions"></div>
   {/if}
   <small>Type @ to tag a project participant.</small><button disabled={busy||creating||!projectId}>Post reply</button></form></section>{/if}
  {#if resolvedCount}
   <label class="toggle">
    <input type="checkbox" checked={showResolved} onchange={event=>{
     showResolved=event.currentTarget.checked;
     if(!showResolved&&selected?.status==='resolved')selected=null;
    }}/>
    Show resolved ({resolvedCount})
   </label>
  {/if}
  <div class="reports">
   {#each visibleReports as report (report._id)}
    <button class="report secondary" class:active={selected?._id===report._id}
     aria-pressed={selected?._id===report._id} disabled={busy||!!draft} onclick={()=>select(report,true)}>
     <span class="feedback-number">{feedbackNumber(report)}</span>
     <span>{report.title}</span>
     <span class="report-meta">
      <StatusBadge status={report.status}/>
      <small>{report.pdfPin?(report.pdfPin.documentId===documentId?'Page '+report.pdfPin.pageNumber:'Other PDF version'):'File note'}</small>
     </span>
    </button>
   {:else}
    {#if !draft&&!placing}<p>{resolvedCount?'All feedback on this PDF is resolved.':'No feedback yet. Choose Drop pin to start.'}</p>{/if}
   {/each}
  </div>
 </aside>
</main>
{#if connector}<svg class="pin-connector" aria-hidden="true"><path d={connector}/></svg>{/if}
<style>
 :global(#app) {display:flex;flex-direction:column;height:100dvh;background:var(--fn-canvas)}
 header.extension-header {display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:16px;flex:none}
 .file-info {display:flex;align-items:center;gap:16px;min-width:0}
 .extension-brand {flex:none}
 .file-info b {white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:500}
 header .settings {grid-column:3;justify-self:end;display:grid;place-items:center;padding:8px;color:var(--fn-body);background:transparent}
 header .settings:hover {background:var(--fn-soft)}
 .settings :global(svg) {width:20px;height:20px}
 .pin-actions {display:grid;grid-template-columns:1fr 1fr;gap:8px}
 .pin-actions button {padding-inline:6px}
 nav,.page-jump,.page-jump label {display:flex;align-items:center;gap:8px;margin:0}
 nav {justify-content:center;white-space:nowrap;font-variant-numeric:tabular-nums}
 nav button {display:inline-grid;place-items:center;height:36px;padding:0 10px}
 nav button :global(svg) {width:16px;height:16px}
 nav>span {min-width:46px;text-align:center}
 .page-jump {padding-right:16px;margin-right:8px;border-right:1px solid var(--fn-border)}
 .page-jump input {width:70px;padding:5px 8px;font-size:16px}
 main {display:grid;position:relative;grid-template-columns:minmax(0,1fr) 340px;grid-template-rows:minmax(0,1fr);min-height:0;flex:1}
 .workspace {overflow:auto;padding:32px}
 .hidden {display:none}
 .load {width:min(650px,calc(100% - 32px));margin:40px auto;padding:24px}
 .error,:global(#app)>[role=status] {margin:12px 20px}
 aside {padding:20px;overflow:auto;background:var(--fn-surface);border-left:1px solid var(--fn-border)}
 .sidebar-heading {display:flex;align-items:center;justify-content:space-between}
 .sidebar-heading h2 {margin:0}
 .sidebar-heading button {font-size:13px;padding:6px 10px}
 .project-picker select {max-width:100%}
 .report {display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:5px 10px;text-align:left;width:100%;margin-top:10px;padding:12px}
 .report-meta {grid-column:2;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
 .report-meta small {margin:0;font-weight:400}
 .report:disabled {cursor:default}
 .report.active {border-color:var(--fn-accent);background:var(--fn-soft)}
 .selected-feedback,.reports {border-top:1px solid var(--fn-border);margin-top:16px;padding-top:6px}
 .description,.comment {color:var(--fn-body);--fn-markdown-surface:var(--fn-canvas)}
 .description {margin:10px 0}
 .comment {border-top:1px solid var(--fn-border);padding-top:12px}
 .pin-connector {position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:10;overflow:visible}
 .pin-connector path {fill:none;stroke:var(--fn-accent-ink);stroke-width:2;opacity:.8}
 .pin,.feedback-number {
  display:inline-grid;place-items:center;min-width:26px;height:26px;padding:0 5px;border-radius:50%;
  background:var(--fn-accent);color:var(--fn-accent-contrast);font:600 12px var(--fn-font-body);vertical-align:middle;
 }
 .pin {position:absolute;transform:translate(-50%,-50%);min-width:28px;height:28px;border:2px solid var(--fn-accent-contrast);box-shadow:0 1px 6px #0008}
 .pin.active {outline:4px solid color-mix(in srgb,var(--fn-accent) 40%,transparent)}
 .draft {pointer-events:none}
 @media(max-width:960px) {
  header.extension-header {grid-template-columns:minmax(0,1fr) auto;gap:10px}
  header .settings {grid-column:2}
  nav {grid-column:1/-1;grid-row:2}
  main {grid-template-columns:minmax(0,1fr) 300px}
 }
 @media(max-width:720px) {
  main {grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,3fr) minmax(0,2fr)}
  .workspace {padding:16px}
  aside {border:0;border-top:1px solid var(--fn-border);padding:16px}
  .file-info {display:grid;gap:4px}
  .pin-connector {display:none}
 }
 @media(max-width:390px) {
  header.extension-header {padding-inline:10px;gap:6px}
  nav,.page-jump,.page-jump label {gap:4px}
  .page-jump {padding-right:6px;margin-right:2px}
  .page-jump input {width:54px}
  nav button {padding:0 8px}
 }
</style>
