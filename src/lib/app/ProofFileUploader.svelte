<script lang="ts">
 import { responseData } from './api';
 import type { ProofUpload } from './proof-pages';

 export let canUpload: boolean;
 export let projectId: string;
 export let itemCount: number;
 export let busy: boolean;
 export let uploading: boolean;
 export let error: string;
 export let uploads: ProofUpload[];
 export let review = false;

 let filePicker: HTMLInputElement;
 $: projectUploads = uploads.filter(file => file.projectId === projectId);

 function rename(id: string, label: string) {
  uploads = uploads.map(file => file.id === id ? { ...file, label } : file);
 }

 async function upload(event: Event) {
  if (!canUpload || busy || uploading || !projectId) return;
  const input = event.currentTarget as HTMLInputElement;
  const files = Array.from(input.files || []);
  uploading = true;
  error = '';
  const targetProject = projectId;
  try {
   if (files.length + itemCount > 20) throw new Error('Choose up to 20 pages and files.');
   for (const file of files) {
    if (file.size > 10 * 1024 * 1024) throw new Error(file.name + ' must be 10 MB or smaller.');
    const response = await fetch('/api/uploads?' + new URLSearchParams({ projectId: targetProject, name: file.name }), {
     method: 'POST',
     headers: { 'Content-Type': 'application/octet-stream' },
     body: file
    });
    const result = await responseData(response);
    if (!response.ok) throw new Error(result.error || 'Could not upload file');
    uploads = [...uploads, { ...result, label: result.name, projectId: targetProject }];
   }
  } catch (cause) {
   error = (cause as Error).message;
  } finally {
   uploading = false;
   input.value = '';
  }
 }
</script>

{#if canUpload}
 <fieldset class="assets">
  <legend>Images or PDFs</legend>
  <small>Up to 10 MB each.{#if review} Anyone with the review link can view these files until access ends.{/if}</small>
  {#each projectUploads as file, index (file.id)}
   <div class="asset">
    <div class="asset-source">
     <span>{index + 1}. {file.name}</span>
     <button
      type="button"
      class="secondary"
      aria-label={'Remove ' + file.name}
      disabled={busy || uploading}
      onclick={() => uploads = uploads.filter(item => item.id !== file.id)}
     >Remove</button>
    </div>
    <label>
     Display name
     <input value={file.label} oninput={(event) => rename(file.id, event.currentTarget.value)} placeholder={file.name} maxlength="200" disabled={busy} aria-label={'Display name for ' + file.name} />
    </label>
   </div>
  {/each}
  <input hidden bind:this={filePicker} type="file" aria-label="Images or PDFs" multiple accept="image/png,image/jpeg,image/gif,image/webp,application/pdf" onchange={upload} />
  <button
   type="button"
   class="secondary add"
   disabled={busy || uploading || !projectId || itemCount >= 20}
   onclick={() => filePicker.click()}
  >
   <span aria-hidden="true">+</span> {projectUploads.length ? 'Add more files' : 'Add files'}
  </button>
  {#if uploading}<small role="status">Uploading files…</small>{/if}
 </fieldset>
{/if}

<style>
 .assets { min-width: 0; border: 0; padding: 0; margin: 18px 0; }
 .assets legend { font-size: 13px; font-weight: 600; padding: 0; margin-bottom: 5px; }
 .asset { background: var(--fn-canvas); border: 1px solid var(--fn-border); border-radius: var(--fn-radius); padding: 10px 14px 14px; margin-top: 10px; }
 .asset-source { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--fn-body); font-size: 13px; }
 .asset-source button { padding: 4px 9px; font-size: 12px; }
 .asset label { margin: 8px 0 0; }
 .asset input { font-weight: 400; }
 .assets .add { margin-top: 10px; padding: 7px 12px; }
</style>
