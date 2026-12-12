<script lang="ts">
 import BrandMark from '../../src/lib/BrandMark.svelte';
 import StatusBadge from '../../src/lib/app/StatusBadge.svelte';
 import {peekPin} from '../../src/lib/peek-pin';
 import {appearance} from './theme';
 import ThemeToggle from '../../src/lib/ThemeToggle.svelte';
 import PdfPage from './PdfPage.svelte';
 import MentionText from '../../src/lib/MentionText.svelte';
 import {onMount,onDestroy,afterUpdate,tick} from 'svelte';
 import {getDocument,GlobalWorkerOptions,type PDFDocumentProxy} from 'pdfjs-dist/legacy/build/pdf.mjs';
 import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
 GlobalWorkerOptions.workerSrc=workerUrl;
 let source='',projectName='',reports:Record<string,any>[]=[],doc:PDFDocumentProxy|undefined,showResolved=false;
 let jumpPage:number|undefined=1;
 $: jumpPage=pageNumber;
 let pageNumber=1,zoom=1,loading=true,busy=false,error='',notice='',documentId='';
 let title='',description='',placing=false,draft:{x:number;y:number;pageNumber:number}|null=null,selected:Record<string,any>|null=null,comments:Record<string,any>[]=[],comment='';
 let profileBase='',connector='';
 let mentionable:Record<string,any>[]=[];
 $: mentionQuery=/(?:^|\s)@([^\s]*)$/.exec(comment)?.[1];
 $: mentionSuggestions=mentionQuery===undefined?[]:mentionable.filter(person=>[person.username,person.firstName,person.lastName].some(value=>value?.toLowerCase().startsWith(mentionQuery!.toLowerCase()))).slice(0,6);
 let frame=0,peekUntil=0;
 function peek(){peekUntil=performance.now()+300;scheduleConnector();}
 function feedbackNumber(report:Record<string,any>){return report.feedbackNumber??'–';}
 async function changeTheme(value:string){try{await chrome.storage.local.set({theme:value});}catch(cause){error=(cause as Error).message;}}
 function updateConnector(){
  frame=0;if(performance.now()<peekUntil)scheduleConnector();const pin=document.querySelector('.pin.active'),anchor=document.querySelector('.selected-feedback h3'),workspace=document.querySelector('.workspace'),aside=document.querySelector('aside');
  if(!pin||!anchor||!workspace||!aside){connector='';return;}
  const p=pin.getBoundingClientRect(),a=anchor.getBoundingClientRect(),w=workspace.getBoundingClientRect(),side=aside.getBoundingClientRect();
  const x=p.x+p.width/2,y=p.y+p.height/2,endX=a.left,endY=a.y+a.height/2;
  if(x<w.left||x>w.right||y<Math.max(0,w.top)||y>Math.min(innerHeight,w.bottom)||endY<Math.max(0,side.top)||endY>Math.min(innerHeight,side.bottom)){connector='';return;}
  const bend=Math.max(40,Math.abs(endX-x)*.45);connector=`M ${x} ${y} C ${x+bend} ${y}, ${endX-bend} ${endY}, ${endX} ${endY}`;
 }
 function scheduleConnector(){if(!frame)frame=requestAnimationFrame(updateConnector);}
 afterUpdate(scheduleConnector);
 onMount(()=>{
  document.addEventListener('pin-peek',peek);document.addEventListener('scroll',scheduleConnector,true);window.addEventListener('resize',scheduleConnector);
  const observer=new ResizeObserver(scheduleConnector);document.querySelectorAll('main,.workspace,aside').forEach(node=>observer.observe(node));
  return()=>{document.removeEventListener('pin-peek',peek);document.removeEventListener('scroll',scheduleConnector,true);window.removeEventListener('resize',scheduleConnector);observer.disconnect();cancelAnimationFrame(frame);};
 });
 let loadTask:any,pendingReport='';
 let canvases:Record<number,HTMLCanvasElement>={};
 const visibility=new Map<number,number>();
 function ready(number:number,canvas:HTMLCanvasElement|null){if(canvas)canvases[number]=canvas;else delete canvases[number];canvases={...canvases};}
 function visible(number:number,ratio:number){visibility.set(number,ratio);const best=[...visibility].sort((a,b)=>b[1]-a[1])[0];if(best?.[1]>0)pageNumber=best[0];}
 $: visibleReports=showResolved?reports:reports.filter(report=>report.status!=='resolved');
 $: resolvedCount=reports.filter(report=>report.status==='resolved').length;
 $: pins=visibleReports.filter(report=>report.pdfPin?.documentId===documentId);
 $: oldPins=visibleReports.filter(report=>report.pdfPin&&report.pdfPin.documentId!==documentId);
 async function request(type:string,values:Record<string,unknown>={}){const result=await chrome.runtime.sendMessage({type,...values});if(result.error)throw new Error(result.error);return result;}
 async function refresh(){const context=await request('pdf-context');source=context.page;projectName=context.projectName;reports=context.reports;pendingReport=context.pendingReport||'';}
 onMount(()=>{void (async()=>{try{await refresh();await loadLocal();}catch(cause){error=(cause as Error).message;}finally{loading=false;}})();});
 onDestroy(()=>{void loadTask?.destroy();});
 async function openBytes(bytes:ArrayBuffer){
  if(bytes.byteLength>100*1024*1024)throw new Error('Choose a PDF smaller than 100 MB.');
  documentId=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(n=>n.toString(16).padStart(2,'0')).join('');
  if(loadTask)await loadTask.destroy();
  doc=undefined;draft=null;selected=null;pageNumber=1;canvases={};visibility.clear();await tick();
  loadTask=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,cMapUrl:chrome.runtime.getURL('pdf-assets/cmaps/'),cMapPacked:true,standardFontDataUrl:chrome.runtime.getURL('pdf-assets/standard_fonts/'),wasmUrl:chrome.runtime.getURL('pdf-assets/wasm/')});
  doc=await loadTask.promise;await tick();if(pendingReport){const report=reports.find(item=>item._id===pendingReport);if(report){if(report.status==='resolved')showResolved=true;await select(report);}}
 }
 async function loadLocal(){
  try{const response=await fetch(source);if(!response.ok)throw new Error('File unavailable');await openBytes(await response.arrayBuffer());}
  catch{throw new Error('Choose the same PDF below, or enable file access and try again. The PDF stays on this computer.');}
 }
 async function grantAccess(){error='';try{
  if(!await chrome.permissions.request({origins:['file:///*']}))throw new Error('File access was declined. You can choose the PDF instead.');
  if(!await chrome.extension.isAllowedFileSchemeAccess())throw new Error('In chrome://extensions → pindrop → Details, enable “Allow access to file URLs”, then try again.');
  loading=true;await loadLocal();
 }catch(cause){error=(cause as Error).message;}finally{loading=false;}}
 async function choose(event:Event){
  const file=(event.currentTarget as HTMLInputElement).files?.[0];if(!file)return;error='';loading=true;
  try{if(file.name!==decodeURIComponent(new URL(source).pathname.split('/').at(-1)!))throw new Error('Choose the same file named in the URL above.');await openBytes(await file.arrayBuffer());}catch(cause){error=(cause as Error).message;}finally{loading=false;}
 }
 async function navigate(next:number){if(!doc||!Number.isInteger(next)||next<1||next>doc.numPages)return;pageNumber=next;await tick();document.getElementById('pdf-page-'+next)?.scrollIntoView({block:'start',behavior:'instant'});}
 function resize(amount:number){zoom=Math.max(.5,Math.min(2,zoom+amount));}
 function place(event:MouseEvent,number:number){if(!placing||!canvases[number]||busy)return;const rect=event.currentTarget instanceof HTMLElement?event.currentTarget.getBoundingClientRect():null;if(!rect)return;draft={pageNumber:number,x:Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width)),y:Math.max(0,Math.min(1,(event.clientY-rect.top)/rect.height))};placing=false;selected=null;notice='';}
 function screenshot(){
  const canvas=draft&&canvases[draft.pageNumber];if(!canvas)throw new Error('Wait for the pinned page to finish rendering.');
  const shot=document.createElement('canvas');
  for(const limit of [1400,1000,700]){const ratio=Math.min(1,limit/Math.max(canvas.width,canvas.height));shot.width=Math.max(1,Math.round(canvas.width*ratio));shot.height=Math.max(1,Math.round(canvas.height*ratio));shot.getContext('2d')!.drawImage(canvas,0,0,shot.width,shot.height);const data=shot.toDataURL('image/png');if(data.length<2700000)return data;}
  throw new Error('This page screenshot is too large.');
 }
 async function save(){if(!draft||!canvases[draft.pageNumber])return;busy=true;error='';try{
  await request('pdf-create',{title,description,pdfPin:{...draft,documentId},screenshot:screenshot()});
  draft=null;title='';description='';notice='Feedback saved.';await refresh();
 }catch(cause){error=(cause as Error).message;}finally{busy=false;}}
 async function select(report:Record<string,any>){error='';try{if(report.pdfPin?.documentId===documentId&&report.pdfPin.pageNumber!==pageNumber)await navigate(report.pdfPin.pageNumber);const detail=await request('pdf-detail',{id:report._id});selected=detail.report;comments=detail.comments;mentionable=detail.mentionable||[];profileBase=detail.profileBase||'';draft=null;comment='';}catch(cause){error=(cause as Error).message;}}
 async function reply(){if(!selected)return;busy=true;error='';try{await request('pdf-comment',{id:selected._id,body:comment});await select(selected);}catch(cause){error=(cause as Error).message;}finally{busy=false;}}
</script>
<svelte:head><title>PDF review · pindrop</title></svelte:head>
<header class="extension-header">
 <div class="extension-brand"><BrandMark size="sm" /></div>
 <div class="file-info">
  <b>{projectName ? projectName+' · ' : ''}PDF review</b>
  <small title={source}>{source}</small>
 </div>
 {#if doc}
  <nav aria-label="PDF controls">
   <form class="page-jump" onsubmit={event=>{event.preventDefault();if(jumpPage!==undefined)void navigate(jumpPage);}}>
    <label>Page <input aria-label="Page number" type="number" inputmode="numeric" min="1" max={doc.numPages} step="1" required bind:value={jumpPage}/></label>
    <span>of {doc.numPages}</span>
   </form>
   <button class="secondary" aria-label="Zoom out" disabled={busy||zoom<=.5} onclick={()=>resize(-.25)}>−</button>
   <span>{Math.round(zoom*100)}%</span>
   <button class="secondary" aria-label="Zoom in" disabled={busy||zoom>=2} onclick={()=>resize(.25)}>+</button>
   <button disabled={busy} onclick={()=>{placing=!placing;draft=null;selected=null;}}>{placing?'Cancel pin':'Place pin'}</button>
  </nav>
 {/if}
 <ThemeToggle value={$appearance} onChange={changeTheme}/>
</header>
{#if error}<p class="error" role="alert">{error}</p>{/if}
{#if loading}<p role="status">Loading PDF…</p>{/if}
{#if !doc&&!loading}<section class="load panel"><h1>Open the local PDF</h1><p>The PDF stays on this computer. Saving feedback shares a screenshot of the pinned page.</p><button onclick={grantAccess}>Enable file access and retry</button><label>Or choose this PDF<input type="file" accept=".pdf,application/pdf" onchange={choose} disabled={!source}/></label></section>{/if}
<main class:hidden={!doc}>
 <div class="workspace">
  {#if placing}<p class="hint info">Click the page to place your pin.</p>{/if}
  {#if doc}{#each Array(doc.numPages) as _,index}
   <PdfPage {doc} number={index+1} {zoom} {placing} {ready} {visible} {place} failed={message=>error=message}>
    {#each pins.filter(report=>report.pdfPin.pageNumber===index+1) as report}<button use:peekPin title="Drag aside to peek underneath" class="pin" class:active={selected?._id===report._id} style:left={report.pdfPin.x*100+'%'} style:top={report.pdfPin.y*100+'%'} aria-label={'Open feedback: '+report.title} onclick={(event)=>{event.stopPropagation();void select(report);}}>{feedbackNumber(report)}</button>{/each}
    {#if draft?.pageNumber===index+1}<span class="pin draft" style:left={draft.x*100+'%'} style:top={draft.y*100+'%'}>+</span>{/if}
   </PdfPage>
  {/each}{/if}
 </div>
 <aside><h2>Feedback</h2><small>The PDF stays local. Saved pins include a screenshot of the page.</small>
  {#if notice}<p class="notice" role="status">{notice}</p>{/if}
  {#if draft}<form onsubmit={(event)=>{event.preventDefault();save();}}><h3>New pin · Page {draft.pageNumber}</h3><label>Title<input bind:value={title} required maxlength="200"/></label><label>Details<textarea bind:value={description} rows="4" maxlength="10000"></textarea></label><div class="form-actions"><button disabled={busy||!canvases[draft.pageNumber]}>Save feedback</button><button type="button" class="secondary" disabled={busy} onclick={()=>draft=null}>Cancel</button></div></form>{/if}
  {#if selected}<section class="selected-feedback"><h3><span class="feedback-number">{feedbackNumber(selected)}</span> {selected.title}</h3><p class="description">{selected.description}</p>{#each comments as entry}<p class="comment"><MentionText body={entry.body} mentions={entry.mentions||[]} {profileBase} external/></p>{/each}<form onsubmit={(event)=>{event.preventDefault();reply();}}><label>Reply<textarea bind:value={comment} required maxlength="5000"></textarea></label>{#if mentionSuggestions.length}<div aria-label="Mention suggestions">{#each mentionSuggestions as person}<button type="button" onclick={()=>{comment=comment.replace(/@[^\s]*$/,'@'+person.username+' ');}}>@{person.username}</button>{/each}</div>{/if}<small>Type @ to tag a project participant.</small><button disabled={busy}>Post reply</button></form></section>{/if}
  {#if resolvedCount}<label class="toggle resolved-toggle"><input type="checkbox" bind:checked={showResolved} onchange={()=>{if(!showResolved&&selected?.status==='resolved')selected=null;}}/> Show resolved ({resolvedCount})</label>{/if}
  {#if oldPins.length}<p>{oldPins.length} pin(s) belong to a different version of this PDF. Their notes remain available below.</p>{/if}
  <div class="reports">
   {#each visibleReports as report}
    <button class="report secondary" class:active={selected?._id===report._id} aria-pressed={selected?._id===report._id} disabled={busy} onclick={()=>select(report)}>
     <span class="feedback-number">{feedbackNumber(report)}</span>
     <span>{report.title}</span>
     <span class="report-meta">
      <StatusBadge status={report.status} />
      <small>{report.pdfPin?'Page '+report.pdfPin.pageNumber:'File note'}</small>
     </span>
    </button>
   {:else}
    <p>{resolvedCount&&!showResolved?'All feedback on this PDF is resolved.':'No feedback yet. Choose Place pin to start.'}</p>
   {/each}
  </div>
 </aside>
</main>
{#if connector}<svg class="pin-connector" aria-hidden="true"><path d={connector}/></svg>{/if}
<style>
 :global(#app) {display:flex;flex-direction:column;height:100dvh;background:var(--fn-canvas)}
 header.extension-header {gap:16px;flex:none}
 .file-info {min-width:0;flex:1}
 .file-info b,.file-info small {display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
 nav,.page-jump,.page-jump label {display:flex;align-items:center;gap:8px;margin:0}
 nav {flex-wrap:wrap;justify-content:center}
 nav button {height:36px;padding:0 12px;font-size:13px}
 .page-jump input {width:76px;padding:5px 8px;font-size:16px}
 main {display:grid;grid-template-columns:minmax(0,1fr) 340px;min-height:0;flex:1}
 .workspace {overflow:auto;padding:32px}
 .hint {position:sticky;top:0;z-index:2;margin-top:0}
 .hidden {display:none}
 .load {width:min(650px,calc(100% - 32px));margin:40px auto;padding:24px}
 .error,[role=status] {margin:12px 20px}
 aside {padding:20px;overflow:auto;background:var(--fn-surface);border-left:1px solid var(--fn-border)}
 aside h2 {margin:0 0 4px}
 aside small {margin-bottom:12px}
 .report {display:grid;grid-template-columns:auto 1fr;align-items:center;gap:4px 10px;text-align:left;width:100%;margin-top:10px;padding:12px}
 .report-meta {grid-column:2;display:flex;gap:12px;align-items:center}
 .report-meta small {margin:0;font-weight:400}
 .report.active {border-color:var(--fn-accent);background:var(--fn-soft)}
 .selected-feedback {border-top:1px solid var(--fn-border);margin-top:20px}
 .description,.comment {white-space:pre-wrap;color:var(--fn-body)}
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
 @media(max-width:1000px) {
  header.extension-header {flex-wrap:wrap;gap:10px}
  nav {order:1;flex-basis:100%}
 }
 @media(max-width:800px) {
  :global(#app) {height:auto;min-height:100dvh}
  main {display:block}
  .workspace {max-height:65dvh;padding:16px}
  aside {border-left:0}
 }
 @media(max-width:520px) {
  .file-info {order:1;flex-basis:100%}
 }
</style>
