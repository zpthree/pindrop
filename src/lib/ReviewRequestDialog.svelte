<script lang="ts">
 import {reviewTarget} from './review-target';
 import FeedbackDialog from '#lib/app/FeedbackDialog.svelte';
 import ProjectSelect from '#lib/app/ProjectSelect.svelte';
 import AccessDuration from '#lib/app/AccessDuration.svelte';
 import { type Project } from '#lib/app/feedback.ts';
 import { api, responseData } from '#lib/app/api.ts';
 import { page } from '$app/state';
 import { reviewEmailHtml } from './email-html';
 import { defaultReviewHours, reviewExpiry, type ReviewHours } from './review-duration';
 export let projects: Project[];
 export let initialProject='';
 export let onClose:()=>void;
 export let onSent:()=>void;
 let projectId=initialProject||projects[0]?._id||'',pages='',recipients='',notes='',hours:ReviewHours=defaultReviewHours,busy=false,error='';
 let showPreview = false;
 let filePicker:HTMLInputElement;
 let uploads:{id:string;name:string;label:string;page:string;projectId:string}[]=[],uploading=false;
 let result:{url:string;expiresAt:string|null;deliveries:{email:string;status:string}[]}|null=null;
 $: project=projects.find(item=>item._id===projectId);
 $: projectUploads = uploads.filter(file => file.projectId === projectId);
 $: reviewUrls = pages.split('\n').map(reviewTarget).filter(Boolean);
 $: filesOnly = !reviewUrls.length && projectUploads.length > 0;
 $: pageList = [
  ...reviewUrls,
  ...projectUploads.map(file => file.page)
 ];
 $: preview = showPreview ? reviewEmailHtml({
  appName: page.data.branding?.appName,
  projectName: project?.name || 'your project',
  pages: pageList.length ? pageList : ['[Page URL]'],
  pageLabels: pageList.length ? [...reviewUrls,...projectUploads.map(file=>file.label.trim()||file.name)] : undefined,
  notes,
  reviewUrl: '',
  expiresAt: reviewExpiry(hours)?.toISOString() ?? null,
  uploadedFiles: projectUploads.length > 0,
  filesOnly
 }, true) : '';

 async function upload(event:Event){
  if(busy||uploading||!projectId)return;
  const input=event.currentTarget as HTMLInputElement;const files=Array.from(input.files||[]);
  uploading=true;error='';const targetProject=projectId;
  try{
   if(files.length+pageList.length>20)throw new Error('Choose up to 20 pages and files per review.');
   for(const file of files){
    if(file.size>10*1024*1024)throw new Error(file.name+' must be 10 MB or smaller.');
    const response=await fetch('/api/uploads?'+new URLSearchParams({projectId:targetProject,name:file.name}),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file});
    const result=await responseData(response);if(!response.ok)throw new Error(result.error||'Could not upload file');
    uploads=[...uploads,{...result,label:result.name,projectId:targetProject}];
   }
  }catch(cause){error=(cause as Error).message;}finally{uploading=false;input.value='';}
 }
 async function send(){
  if(busy||uploading||!projectId||!pageList.length||result)return;
  busy=true;error='';
  try{
   result = await api('review-requests', 'POST', {
    projectId, pages: pageList, notes, hours,
    fileLabels: Object.fromEntries(projectUploads.map(file=>[file.id,file.label.trim()])),
    recipients: recipients.split(/[\n,;]+/).map(value => value.trim()).filter(Boolean)
   });
   onSent();
  }catch(cause){error=(cause as Error).message;}finally{busy=false;}
 }
</script>

<FeedbackDialog title="Request a review" wide {onClose} lockClose={busy || uploading}>
 {#if result}
  <p>Review guide created. Email delivery results:</p>
  <ul>{#each result.deliveries as delivery}<li><b>{delivery.email}</b> — {delivery.status==='sent'?'Sent':delivery.status==='captured'?'Captured in preview mail (not delivered to inbox)':'Delivery failed'}</li>{/each}</ul>
  {#if result.deliveries.some(delivery=>delivery.status==='failed')}<p class="error">Some emails could not be sent. You can share the review guide directly.</p>{/if}
  <label>Review guide<input readonly value={result.url}/></label>
  <a href={result.url} target="_blank" rel="noreferrer">Open review guide</a>
  <button class="secondary" onclick={async()=>{try{await navigator.clipboard.writeText(result!.url);}catch{error='Could not copy. Select and copy the review link above.';}}}>Copy review link</button>
 {:else}
  <p>Upload images or PDFs, or send reviewers a list of pages. Each recipient receives a separate email.</p>
  <form onsubmit={(event)=>{event.preventDefault();send();}}>
   <ProjectSelect {projects} label="Project" bind:value={projectId} required disabled={busy || uploading} />
   <label>Pages to review<textarea bind:value={pages} rows="4" maxlength="41000" disabled={busy} placeholder={'https://example.com/page\n/shared/catalog.pdf'}></textarea></label>
   <small>One website URL, file URL, or absolute path per line. Up to 20 items including uploads. If reviewers can’t access the same file location, upload the file below.</small>
   <fieldset class="assets">
    <legend>Images or PDFs</legend>
    <small>Up to 10 MB each. Anyone with the review link can view these files until access ends.</small>
    {#each projectUploads as file, index (file.id)}
     <div class="asset">
      <div class="asset-source">
       <span>{index+1}. {file.name}</span>
       <button type="button" class="secondary" aria-label={'Remove '+file.name} disabled={busy||uploading}
        onclick={()=>uploads=uploads.filter(item=>item.id!==file.id)}>Remove</button>
      </div>
      <label>Display name
       <input bind:value={file.label} placeholder={file.name} maxlength="200" disabled={busy} aria-label={'Display name for '+file.name}/>
      </label>
     </div>
    {/each}
    <input hidden bind:this={filePicker} type="file" aria-label="Images or PDFs" multiple accept="image/png,image/jpeg,image/gif,image/webp,application/pdf" onchange={upload}/>
    <button type="button" class="secondary add" disabled={busy||uploading||!projectId||pageList.length>=20} onclick={()=>filePicker.click()}>
     <span aria-hidden="true">+</span> {projectUploads.length?'Add more files':'Add files'}
    </button>
    {#if uploading}<small role="status">Uploading files…</small>{/if}
   </fieldset>
   <label>Reviewers’ emails<textarea bind:value={recipients} required rows="2" maxlength="5200" disabled={busy} placeholder="alex@example.com, sam@example.com"></textarea></label>
   <small>Up to 20 recipients, separated by commas or new lines.</small>
   <label>Review notes (optional)<textarea bind:value={notes} rows="3" maxlength="2000" disabled={busy} placeholder="What should reviewers focus on?"></textarea></label>
   <AccessDuration label="Review guide availability" bind:hours disabled={busy} />
   {#if hours === 'until-revoked'}<small>Anyone with the link can leave feedback and view included files until you revoke it in Organization settings → Review guides.</small>{/if}
   {#if reviewUrls.length}<p class="info">Reviewers can use the guide without signing in. No website script is needed.</p>{/if}
   <details bind:open={showPreview}>
    <summary>Preview review email</summary>
    <b>Review requested: {project?.name||'your project'}</b>
    {#if showPreview}<iframe title="Review email preview" sandbox="" srcdoc={preview}></iframe>{/if}
   </details>
   <button disabled={busy||uploading||!projectId||!pageList.length}>{busy?'Sending review emails…':'Send review email'}</button>
  </form>
 {/if}
 {#if error}<p class="error" role="alert">{error}</p>{/if}
</FeedbackDialog>

<style>
 textarea {min-height:0}
 .info {font-size:13px}
 .assets {min-width:0;border:0;padding:0;margin:18px 0}
 .assets legend {font-size:13px;font-weight:600;padding:0;margin-bottom:5px}
 .asset {background:var(--fn-canvas);border:1px solid var(--fn-border);border-radius:var(--fn-radius);padding:10px 14px 14px;margin-top:10px}
 .asset-source {display:flex;align-items:center;justify-content:space-between;gap:12px;color:var(--fn-body);font-size:13px}
 .asset-source button {padding:4px 9px;font-size:12px}
 .asset label {margin:8px 0 0}
 .asset input {font-weight:400}
 .assets .add {margin-top:10px;padding:7px 12px}
 details {margin:20px 0;border:1px solid var(--fn-border);border-radius:var(--fn-radius);padding:12px}
 summary {cursor:pointer;font-weight:600;margin-bottom:8px}
 iframe {display:block;width:100%;height:50vh;border:0;margin-top:12px;border-radius:8px}
 li {overflow-wrap:anywhere;margin:10px 0}
 a {display:inline-block;margin:12px 12px 12px 0}
</style>
