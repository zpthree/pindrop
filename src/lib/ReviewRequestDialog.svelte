<script lang="ts">
 import {searchSelect} from '$lib/search-select';
 import {reviewEmailText} from './review-email';
 export let projects:Record<string,any>[];
 export let initialProject='';
 export let onClose:()=>void;
 export let onSent:()=>void;
 let projectId=initialProject||projects[0]?._id||'',pages='',recipients='',notes='',hours=72,busy=false,error='';
 let uploads:{id:string;name:string;page:string;projectId:string}[]=[],uploading=false;
 let result:{url:string;expiresAt:string;deliveries:{email:string;status:string}[]}|null=null;
 $: project=projects.find(item=>item._id===projectId);
 $: pageList=[...pages.split('\n').map(value=>value.trim()).filter(Boolean),...uploads.filter(file=>file.projectId===projectId).map(file=>file.page)];
 $: preview=reviewEmailText({projectName:project?.name||'your project',pages:pageList.length?pageList:['[Page URL]'],notes,reviewUrl:'[Your review guide link will be added here]',expiresAt:new Date(Date.now()+hours*3600000).toISOString(),visitorFeedback:project?.visitorFeedback===true,uploadedFiles:uploads.some(file=>file.projectId===projectId),filesOnly:!pages.trim()&&uploads.some(file=>file.projectId===projectId)});
 async function upload(event:Event){
  const input=event.currentTarget as HTMLInputElement;const files=Array.from(input.files||[]);
  uploading=true;error='';const targetProject=projectId;
  try{
   if(files.length+pageList.length>20)throw new Error('Choose up to 20 pages and files per review.');
   for(const file of files){
    if(file.size>10*1024*1024)throw new Error(file.name+' must be 10 MB or smaller.');
    const response=await fetch('/api/uploads?'+new URLSearchParams({projectId:targetProject,name:file.name}),{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:file});
    const result=await response.json();if(!response.ok)throw new Error(result.error||'Could not upload file');
    uploads=[...uploads,{...result,projectId:targetProject}];
   }
  }catch(cause){error=(cause as Error).message;}finally{uploading=false;input.value='';}
 }
 async function send(){
  busy=true;error='';
  try{
   const response=await fetch('/api/review-requests',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId,pages:pageList,recipients:recipients.split(/[\n,;]+/).map(value=>value.trim()).filter(Boolean),notes,hours})});
   const data=await response.json();if(!response.ok)throw new Error(data.error);
   result=data;onSent();
  }catch(cause){error=(cause as Error).message;}finally{busy=false;}
 }
</script>

<div class="shade"><div class="review-dialog" role="dialog" aria-modal="true" aria-labelledby="review-heading" tabindex="-1">
 <button class="close secondary" disabled={busy||uploading} onclick={onClose}>Close</button>
 <h2 id="review-heading">Request a review</h2>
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
   <label>Project<select use:searchSelect={projectId} bind:value={projectId} required disabled={busy||uploading}>{#each projects as item}<option value={item._id}>{item.name}</option>{/each}</select></label>
   <label>Pages to review<textarea bind:value={pages} rows="4" maxlength="41000" disabled={busy} placeholder={'https://example.com/page-one\nhttps://example.com/page-two'}></textarea></label>
   <small>One URL per line, up to 20. Use approved website URLs or file:/// URLs. Local file reviews require visitor feedback to be enabled.</small>
   <label>Images or PDFs<input type="file" multiple accept="image/png,image/jpeg,image/gif,image/webp,application/pdf" onchange={upload} disabled={busy||uploading}/></label>
   <small>Up to 10 MB per file. Uploaded files can be viewed and reviewed in the application by anyone with the review link until it expires or is revoked.</small>
   {#if uploading}<p role="status">Uploading files…</p>{/if}
   {#if uploads.some(file=>file.projectId===projectId)}<ul>{#each uploads.filter(file=>file.projectId===projectId) as file}<li>{file.name} <button type="button" class="secondary" disabled={busy||uploading} onclick={()=>uploads=uploads.filter(item=>item.id!==file.id)}>Remove from review</button></li>{/each}</ul>{/if}
   <label>Reviewers’ emails<textarea bind:value={recipients} required rows="2" maxlength="5200" disabled={busy} placeholder="alex@example.com, sam@example.com"></textarea></label>
   <small>Up to 20 recipients, separated by commas or new lines.</small>
   <label>Review notes (optional)<textarea bind:value={notes} rows="3" maxlength="2000" disabled={busy} placeholder="What should reviewers focus on?"></textarea></label>
   <label>Review guide availability<select use:searchSelect={hours} bind:value={hours} disabled={busy}><option value={1}>1 hour</option><option value={24}>24 hours</option><option value={72}>3 days</option><option value={168}>7 days</option></select></label>
   <p class="mode">{!pages.trim()&&uploads.some(file=>file.projectId===projectId)?'Reviewers can open uploaded files and leave feedback in the application.':project?.visitorFeedback?'Reviewers can leave feedback without signing in.':'Reviewers will receive instructions for the extension and email-code sign-in.'}</p>
   <details><summary>Preview review email</summary><b>Review requested: {project?.name||'your project'}</b><pre>{preview}</pre></details>
   <button disabled={busy||uploading||!projectId||!pageList.length}>{busy?'Sending review emails…':'Send review email'}</button>
  </form>
 {/if}
 {#if error}<p class="error" role="alert">{error}</p>{/if}
</div></div>

<style>
 .shade{position:fixed;inset:0;z-index:20;display:grid;place-items:center;padding:20px;background:#1f141566;backdrop-filter:blur(3px)}.review-dialog{position:relative;max-width:680px;width:100%;max-height:92dvh;overflow:auto;padding:28px 32px;background:var(--fn-surface);border-radius:16px;box-shadow:0 20px 80px #2b121433}h2{padding-right:70px;margin:0 0 14px}.close{position:absolute;top:18px;right:18px}.secondary{background:var(--fn-surface);color:var(--fn-body);border:1px solid var(--fn-border)}.close{padding:5px 10px}textarea{min-height:0}small{font-size:12px}.mode{background:var(--fn-soft);color:var(--fn-accent-ink);padding:12px;border-radius:8px;font-size:13px}details{margin:20px 0;border:1px solid var(--fn-border);border-radius:8px;padding:12px}summary{cursor:pointer;font-weight:600;margin-bottom:8px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.6 system-ui;color:var(--fn-body)}.error{color:var(--fn-error-ink);background:var(--fn-error-bg);padding:12px;border-radius:7px}li{overflow-wrap:anywhere;margin:10px 0}a{display:inline-block;margin:12px 12px 12px 0}@media(max-width:600px){.review-dialog{padding:24px 20px}.shade{padding:12px}}
</style>
