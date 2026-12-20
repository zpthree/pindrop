<script lang="ts">
 import {reviewTarget} from './review-target';
 import FeedbackDialog from '#lib/app/FeedbackDialog.svelte';
 import ProjectSelect from '#lib/app/ProjectSelect.svelte';
 import AccessDuration from '#lib/app/AccessDuration.svelte';
 import { type Project } from '#lib/app/feedback.ts';
 import ProofFileUploader from '#lib/app/ProofFileUploader.svelte';
 import { proofUploadId, type ProofUpload } from '#lib/app/proof-pages.ts';
 import { api } from '#lib/app/api.ts';
 import { page } from '$app/state';
 import { reviewEmailHtml } from './email-html';
 import { defaultReviewHours, reviewExpiry, type ReviewHours } from './review-duration';
 export let projects: Project[];
 export let initialProject='';
 export let proof: { _id: string; projectId: string; title: string; notes?: string; pages: string[]; fileLabels?: Record<string, string>; connectedFileCount?: number } | null = null;
 export let onClose:()=>void;
 export let onSent:()=>void;
 let projectId=proof?.projectId||initialProject||projects[0]?._id||'',title=proof?.title||'',pages='',recipients='',notes=proof?.notes||'',hours:ReviewHours=defaultReviewHours,busy=false,error='';
 let showPreview = false;
 let uploads: ProofUpload[] = [], uploading = false;
 let result:{url:string;proofId?:string;proofNumber?:number;title?:string;expiresAt:string|null;deliveries:{email:string;status:string}[]}|null=null;
 $: project=projects.find(item=>item._id===projectId);
 $: projectUploads = uploads.filter(file => file.projectId === projectId);
 $: reviewUrls = pages.split('\n').map(reviewTarget).filter(Boolean);
 $: proofUploadIds = (proof?.pages ?? []).map(p => proofUploadId(p, page.url.origin));
 $: connectedFileCount = proof?.connectedFileCount ?? 0;
 $: filesOnly = proof ? proofUploadIds.every(Boolean) : (!reviewUrls.length && projectUploads.length > 0);
 $: pageList = proof ? proof.pages : [
  ...reviewUrls,
  ...projectUploads.map(file => file.page)
 ];
 $: itemCount = pageList.length + connectedFileCount;
 $: previewPageLabels = proof
  ? proof.pages.map((p, index) => {
   const id = proofUploadIds[index];
   return (id && proof?.fileLabels?.[id]) || p;
  })
  : (pageList.length ? [...reviewUrls,...projectUploads.map(file=>file.label.trim()||file.name)] : undefined);
 $: previewPageLinks = pageList.length
  ? pageList.map((p, index) => {
   const isUpload = proof ? Boolean(proofUploadIds[index]) : (index >= reviewUrls.length || Boolean(proofUploadId(p, page.url.origin)));
   return isUpload || !/^https?:\/\//i.test(p) ? null : p;
  })
  : undefined;
 $: preview = showPreview ? reviewEmailHtml({
  appName: page.data.branding?.appName,
  projectName: project?.name || 'your project',
  pages: itemCount ? pageList : ['[Page URL]'],
  pageLabels: previewPageLabels,
  pageLinks: previewPageLinks,
  notes,
  reviewUrl: '',
  expiresAt: reviewExpiry(hours)?.toISOString() ?? null,
  uploadedFiles: proof ? proofUploadIds.some(Boolean) : projectUploads.length > 0,
  connectedFiles: connectedFileCount > 0,
  filesOnly
 }, true) : '';

 async function send(){
  if(busy||uploading||!projectId||!itemCount||result)return;
  busy=true;error='';
  try{
   result = await api('review-requests', 'POST', proof ? {
    proofId: proof._id,
    notes,
    hours,
    recipients: recipients.split(/[\n,;]+/).map(value => value.trim()).filter(Boolean)
   } : {
    projectId, title: title.trim() || undefined, pages: pageList, notes, hours,
    fileLabels: Object.fromEntries(projectUploads.map(file=>[file.id,file.label.trim()])),
    recipients: recipients.split(/[\n,;]+/).map(value => value.trim()).filter(Boolean)
   });
   onSent();
  }catch(cause){error=(cause as Error).message;}finally{busy=false;}
 }
</script>

<FeedbackDialog title="Request a review" wide {onClose} lockClose={busy || uploading}>
 {#if result}
  <p>{proof ? 'Review guide created for this proof.' : 'Proof and review guide created.'} Email delivery results:</p>
  <ul>{#each result.deliveries as delivery}<li><b>{delivery.email}</b> — {delivery.status==='sent'?'Sent':delivery.status==='captured'?'Captured in preview mail (not delivered to inbox)':'Delivery failed'}</li>{/each}</ul>
  {#if result.deliveries.some(delivery=>delivery.status==='failed')}<p class="error">Some emails could not be sent. You can share the review guide directly.</p>{/if}
  <label>Review guide<input readonly value={result.url}/></label>
  {#if result.proofId && !proof}<a href={'/proofs/' + result.proofId} onclick={onClose}>Open proof{result.proofNumber ? ' #' + result.proofNumber : ''}</a>{/if}
  <a href={result.url} target="_blank" rel="noreferrer">Open review guide</a>
  <button class="secondary" onclick={async()=>{try{await navigator.clipboard.writeText(result!.url);}catch{error='Could not copy. Select and copy the review link above.';}}}>Copy review link</button>
 {:else}
  {#if proof}
   <p>Send reviewers a review guide for <strong>{proof.title}</strong> ({itemCount} {itemCount === 1 ? 'item' : 'items'} in {project?.name || 'this project'}).</p>
   {#if connectedFileCount}
    <p class="info">Connected files appear automatically if the reviewer’s browser already has access to the current copy on the shared drive. These files are never uploaded.</p>
   {/if}
  {:else}
   <p>Upload images or PDFs, or send reviewers a list of pages. A proof will be created automatically to track feedback and sign-off.</p>
  {/if}
  <form onsubmit={(event)=>{event.preventDefault();send();}}>
   {#if !proof}
    <ProjectSelect {projects} label="Project" bind:value={projectId} required disabled={busy || uploading} />
    <label>Proof title (optional)<input bind:value={title} maxlength="200" disabled={busy} placeholder="e.g. Homepage & Pricing Refresh" /></label>
    <label>Pages to review<textarea bind:value={pages} rows="4" maxlength="41000" disabled={busy} placeholder={'https://example.com/page\n/shared/catalog.pdf'}></textarea></label>
    <small>One website URL, file URL, or absolute path per line. Up to 20 items including uploads. If reviewers can’t access the same file location, upload the file below.</small>
    <ProofFileUploader canUpload={page.data.user?.role === 'admin'} {projectId} itemCount={pageList.length} {busy} bind:uploads bind:uploading bind:error review />
   {/if}
   <label>Reviewers’ emails<textarea bind:value={recipients} required rows="2" maxlength="5200" disabled={busy} placeholder="alex@example.com, sam@example.com"></textarea></label>
   <small>Up to 20 recipients, separated by commas or new lines.</small>
   <label>Review notes (optional)<textarea bind:value={notes} rows="3" maxlength="2000" disabled={busy} placeholder="What should reviewers focus on?"></textarea></label>
   <AccessDuration label="Review guide availability" bind:hours disabled={busy} />
   {#if hours === 'until-revoked'}<small>Anyone with the link can leave feedback and view any uploaded files until you revoke it in Organization settings → Review guides.</small>{/if}
   {#if reviewUrls.length}<p class="info">Reviewers can use the guide without signing in. No website script is needed.</p>{/if}
   <details bind:open={showPreview}>
    <summary>Preview review email</summary>
    <b>Review requested: {project?.name||'your project'}</b>
    {#if showPreview}<iframe title="Review email preview" sandbox="" srcdoc={preview}></iframe>{/if}
   </details>
   <button disabled={busy||uploading||!projectId||!itemCount}>{busy?'Sending review emails…':'Send review email'}</button>
  </form>
 {/if}
 {#if error}<p class="error" role="alert">{error}</p>{/if}
</FeedbackDialog>

<style>
 textarea {min-height:0}
 .info {font-size:13px}
 details {margin:20px 0;border:1px solid var(--fn-border);border-radius:var(--fn-radius);padding:12px}
 summary {cursor:pointer;font-weight:600;margin-bottom:8px}
 iframe {display:block;width:100%;height:50vh;border:0;margin-top:12px;border-radius:8px}
 li {overflow-wrap:anywhere;margin:10px 0}
 a {display:inline-block;margin:12px 12px 12px 0}
</style>
