<script lang="ts">
 import { goto } from '$app/navigation';
 import { reviewTarget } from '../review-target';
 import FeedbackDialog from './FeedbackDialog.svelte';
 import ProjectSelect from './ProjectSelect.svelte';
 import type { Project } from './feedback';
 import { api } from './api';
 import ProofFileUploader from './ProofFileUploader.svelte';
 import type { ProofUpload } from './proof-pages';

 export let projects: Project[];
 export let canUpload: boolean;
 export let initialProject = '';
 export let onClose: () => void;
 export let onCreated: ((proof: any) => void) | undefined = undefined;

 let projectId = initialProject || projects[0]?._id || '';
 let title = '';
 let pages = '';
 let notes = '';
 let busy = false;
 let uploading = false;
 let error = '';
 let uploads: ProofUpload[] = [];

 $: projectUploads = uploads.filter(file => file.projectId === projectId);
 $: reviewUrls = pages.split('\n').map(reviewTarget).filter(Boolean);
 $: pageList = [...reviewUrls, ...projectUploads.map(file => file.page)];
 $: canCreate = Boolean(projectId && (pageList.length > 0 || title.trim().length > 0));

 async function create() {
  if (busy || uploading || !canCreate) return;
  busy = true;
  error = '';
  try {
   const created = await api('proofs', 'POST', {
    projectId,
    title: title.trim() || undefined,
    pages: pageList,
    notes,
    fileLabels: Object.fromEntries(projectUploads.map(file => [file.id, file.label.trim()]))
   });
   if (onCreated) onCreated(created);
   await goto('/proofs/' + created._id, { refreshAll: true });
   onClose();
  } catch (cause) {
   error = (cause as Error).message;
  } finally {
   busy = false;
  }
 }
</script>

<FeedbackDialog title="New proof" wide {onClose} lockClose={busy || uploading}>
 <p>Group website pages or uploaded files into a proof.</p>
 <form onsubmit={(event) => { event.preventDefault(); void create(); }}>
  <ProjectSelect {projects} label="Project" bind:value={projectId} required disabled={busy || uploading} />
  <label>
   Proof title {pageList.length ? '(optional)' : ''}
   <input bind:value={title} maxlength="200" disabled={busy} placeholder="e.g. Q3 Brochure & Print Assets" />
  </label>
  <label>
   Pages to review (optional)
   <textarea bind:value={pages} rows="3" maxlength="41000" disabled={busy} placeholder={'https://example.com/page\n/shared/catalog.pdf'}></textarea>
  </label>
  <small>One website URL, file URL, or absolute path per line. Up to 20 items per proof.</small>
  <ProofFileUploader {canUpload} {projectId} itemCount={pageList.length} {busy} bind:uploads bind:uploading bind:error />
  <label>
   Description (optional)
   <textarea bind:value={notes} rows="3" maxlength="2000" disabled={busy} placeholder="What should reviewers focus on?"></textarea>
  </label>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <button disabled={busy || uploading || !canCreate}>
   {busy ? 'Saving…' : 'Create proof'}
  </button>
 </form>
</FeedbackDialog>

<style>
 textarea { min-height: 0; }
</style>
