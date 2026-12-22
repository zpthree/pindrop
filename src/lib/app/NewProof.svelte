<script lang="ts">
 import { goto } from '$app/navigation';
 import { reviewTarget } from '../review-target';
 import FeedbackDialog from './FeedbackDialog.svelte';
 import ProjectSelect from './ProjectSelect.svelte';
 import type { Project } from './feedback';
 import { api } from './api';
 import ProofFileUploader from './ProofFileUploader.svelte';
 import type { ProofUpload } from './proof-pages';
 import {
  isFilePickerSupported,
  isFileSystemAccessSupported,
  pickReadOnlyDirectory,
  pickReadOnlyFiles,
  saveConnectionHandle,
  type ReadableDirectoryHandle
 } from '#lib/files/handles-db.ts';

 export let projects: Project[];
 export let canUpload: boolean;
 export let organizationId = '';
 export let initialProject = '';
 export let onClose: () => void;
 export let onCreated: ((proof: any) => void) | undefined = undefined;

 type PendingLocalConnection =
  | { id: string; kind: 'folder'; label: string; directoryHandle: ReadableDirectoryHandle }
  | { id: string; kind: 'files'; label: string; fileHandles: FileSystemFileHandle[] };

 let projectId = initialProject || projects[0]?._id || '';
 let title = '';
 let pages = '';
 let notes = '';
 let busy = false;
 let uploading = false;
 let error = '';
 let uploads: ProofUpload[] = [];
 let createdProof: Record<string, any> | null = null;
 let pendingConnections: PendingLocalConnection[] = [];

 $: projectUploads = uploads.filter(file => file.projectId === projectId);
 $: reviewUrls = pages.split('\n').map(reviewTarget).filter(Boolean);
 $: pageList = [...reviewUrls, ...projectUploads.map(file => file.page)];
 $: canCreate = Boolean(createdProof) || Boolean(projectId && (pageList.length > 0 || pendingConnections.length > 0 || title.trim().length > 0));

 function connectionLabel(value: string, fallback: string) {
  const label = value.trim().slice(0, 120).trim();
  return !label || label === '.' || label === '..' ? fallback : label;
 }

 async function addLocalFolder() {
  if (busy || uploading) return;
  error = '';
  try {
   const handle = await pickReadOnlyDirectory();
   if (!handle) return;
   const label = (handle.name || 'Connected folder').replace(/[\\/]/g, '_').slice(0, 120);
   pendingConnections = [
    ...pendingConnections,
    { id: crypto.randomUUID(), kind: 'folder', label: connectionLabel(label, 'Connected folder'), directoryHandle: handle }
   ];
  } catch (cause) {
   if ((cause as { name?: string })?.name === 'AbortError') return;
   error = (cause as Error).message || 'Could not pick folder.';
  }
 }

 async function addLocalFiles() {
  if (busy || uploading) return;
  error = '';
  try {
   const handles = await pickReadOnlyFiles();
   if (!handles.length) return;
   const first = (handles[0].name || 'Local file').replace(/[\\/]/g, '_');
   const label = (handles.length === 1 ? first : `${first} (+${handles.length - 1} more)`).slice(0, 120);
   pendingConnections = [
    ...pendingConnections,
    { id: crypto.randomUUID(), kind: 'files', label: connectionLabel(label, 'Local files'), fileHandles: handles }
   ];
  } catch (cause) {
   if ((cause as { name?: string })?.name === 'AbortError') return;
   error = (cause as Error).message || 'Could not pick files.';
  }
 }

 async function create() {
  if (busy || uploading || !canCreate) return;
  busy = true;
  error = '';
  try {
   const fallbackTitle = title.trim() || pendingConnections[0]?.label || undefined;
   const created = createdProof ??= await api('proofs', 'POST', {
    projectId,
    title: fallbackTitle,
    pages: pageList,
    notes,
    fileLabels: Object.fromEntries(projectUploads.map(file => [file.id, file.label.trim()]))
   });
   for (const conn of pendingConnections) {
    const savedConn = await api('folder-connections', 'POST', {
     projectId,
     proofId: created._id,
     label: conn.label,
     kind: conn.kind
    });
    pendingConnections = pendingConnections.filter(item => item.id !== conn.id);
    if (organizationId) {
     if (conn.kind === 'folder') {
      await saveConnectionHandle(organizationId, savedConn._id, {
       kind: 'folder',
       label: conn.label,
       directoryHandle: conn.directoryHandle
      });
     } else {
      await saveConnectionHandle(organizationId, savedConn._id, {
       kind: 'files',
       label: conn.label,
       fileHandles: conn.fileHandles
      });
     }
    }
   }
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
 <p>Group website pages, uploaded files, or connected local/shared folders into a proof.</p>
 <form onsubmit={(event) => { event.preventDefault(); void create(); }}>
  {#if createdProof}
   <p>Proof created. Retry to finish connecting the remaining files.</p>
  {:else}
   <ProjectSelect {projects} label="Project" bind:value={projectId} required disabled={busy || uploading} />
   <label>
    Proof title {pageList.length || pendingConnections.length ? '(optional)' : ''}
    <input bind:value={title} maxlength="200" disabled={busy} placeholder="e.g. Q3 Brochure & Print Assets" />
   </label>
   <label>
    Pages to review (optional)
    <textarea bind:value={pages} rows="3" maxlength="41000" disabled={busy} placeholder={'https://example.com/page\n/shared/catalog.pdf'}></textarea>
   </label>
   <small>One website URL, file URL, or absolute path per line. Up to 20 items per proof.</small>
   <ProofFileUploader {canUpload} {projectId} itemCount={pageList.length} {busy} bind:uploads bind:uploading bind:error />
  {/if}
  {#if isFileSystemAccessSupported() || isFilePickerSupported()}
   <fieldset class="assets">
    <legend>Local or shared folders &amp; files</legend>
    <small>Files stay on your computer or shared drive — nothing is uploaded. They scan automatically after creating the proof.</small>
    {#each pendingConnections as conn, index (conn.id)}
     <div class="asset">
      <div class="asset-source">
       <span>{index + 1}. {conn.label} ({conn.kind === 'folder' ? 'Folder' : 'Files'})</span>
       <button
        type="button"
        class="secondary"
        disabled={busy || uploading}
        onclick={() => pendingConnections = pendingConnections.filter(item => item.id !== conn.id)}
       >Remove</button>
      </div>
     </div>
    {/each}
    <div class="connect-buttons">
     {#if isFileSystemAccessSupported()}
      <button type="button" class="secondary add" disabled={busy || uploading || !projectId} onclick={addLocalFolder}>
       + Connect folder
      </button>
     {/if}
     {#if isFilePickerSupported()}
      <button type="button" class="secondary add" disabled={busy || uploading || !projectId} onclick={addLocalFiles}>
       + Connect files
      </button>
     {/if}
    </div>
   </fieldset>
  {/if}
  <label>
   Description (optional)
   <textarea bind:value={notes} rows="3" maxlength="2000" disabled={busy || Boolean(createdProof)} placeholder="What should reviewers focus on?"></textarea>
  </label>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <button disabled={busy || uploading || !canCreate}>
   {busy ? 'Saving…' : createdProof ? 'Retry' : 'Create proof'}
  </button>
 </form>
</FeedbackDialog>

<style>
 textarea { min-height: 0; }
 .assets { min-width: 0; border: 0; padding: 0; margin: 18px 0; }
 .assets legend { font-size: 13px; font-weight: 600; padding: 0; margin-bottom: 5px; }
 .asset { background: var(--fn-canvas); border: 1px solid var(--fn-border); border-radius: var(--fn-radius); padding: 8px 12px; margin-top: 8px; }
 .asset-source { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--fn-body); font-size: 13px; }
 .asset-source button { padding: 4px 9px; font-size: 12px; }
 .connect-buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
 .assets .add { padding: 7px 12px; }
</style>
