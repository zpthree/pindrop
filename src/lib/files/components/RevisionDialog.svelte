<script lang="ts">
 import { onDestroy } from 'svelte';
 import { api } from '#lib/app/api.ts';
 import { formatDate } from '#lib/app/feedback.ts';
 import FeedbackDialog from '#lib/app/FeedbackDialog.svelte';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import { proofFileTypes, uploadProofFile } from '#lib/app/proof-upload.ts';
 import { fileViewerUrl, formatFileSize, type ProofFileRevision, type RevisionChoice } from '#lib/file-feedback.ts';
 import { isFilePickerSupported, pickReadOnlyFiles, removeConnectionHandle, saveConnectionHandle } from '#lib/files/handles-db.ts';
 import { scanFileHandles } from '#lib/files/scanner.ts';

 export let proofId: string;
 export let projectId: string;
 export let organizationId: string;
 export let fileId: string;
 export let name: string;
 export let history: ProofFileRevision[];
 export let canUpload: boolean;
 export let canRevise: boolean;
 export let onSaved: (() => Promise<void>) | undefined;
 export let onClose: () => void;

 type Selection = Pick<RevisionChoice, 'source' | 'name'> & {
  fileId?: string;
  upload?: File;
  handle?: FileSystemFileHandle;
  connectionId?: string;
 };
 let destroyed = false;
 let savedRevision: ProofFileRevision | undefined;
 let reloadFailed = false;
 $: endpoint = 'proofs/' + encodeURIComponent(proofId) + '/file-revisions';
 let filePicker: HTMLInputElement;
 let selection: Selection | null = null;
 let choosing = false;
 let choices: RevisionChoice[] = [];
 let loading = false;
 let busy = false;
 let error = '';
 let timer: ReturnType<typeof setTimeout>;
 let request = 0;
 $: nextNumber = (history.length || 1) + 1;

 function viewerUrl(file: ProofFileRevision) {
  return fileViewerUrl(file.fileId, { source: file.source, proofId: file.source === 'upload' ? proofId : undefined });
 }

 function search(query: string) {
  choosing = true;
  loading = true;
  error = '';
  const sequence = ++request;
  clearTimeout(timer);
  timer = setTimeout(async () => {
   try {
    const results: RevisionChoice[] = await api(endpoint + '?' + new URLSearchParams({ q: query }));
    if (sequence === request) choices = results.filter(file => file.fileId !== fileId);
   } catch (cause) {
    if (sequence === request) error = (cause as Error).message;
   } finally {
    if (sequence === request) loading = false;
   }
  }, query ? 200 : 0);
 }
 function cancelSearch() {
  clearTimeout(timer);
  request++;
  loading = false;
 }

 function cleanupUnsavedConnection(target: Selection | null) {
  if (!target?.connectionId || savedRevision) return;
  const connectionId = target.connectionId;
  target.connectionId = undefined;
  void api('folder-connections/' + encodeURIComponent(connectionId), 'DELETE', {}).catch(() => {});
  void removeConnectionHandle(organizationId, connectionId).catch(() => {});
 }

 onDestroy(() => {
  destroyed = true;
  cancelSearch();
  // Let an in-flight revision POST settle before deciding whether to delete its connection.
  if (!busy) cleanupUnsavedConnection(selection);
 });

 async function pickLocal() {
  error = '';
  try {
   const [handle] = await pickReadOnlyFiles(false);
   if (!destroyed && handle) selection = { source: 'local', name: handle.name, handle };
  } catch (cause) {
   if (!destroyed && (cause as Error).name !== 'AbortError') error = (cause as Error).message;
  }
 }

 async function connectLocal(handle: FileSystemFileHandle, selected: Selection) {
  const cleaned = handle.name.replace(/[\\/]/g, '_').slice(0, 120).trim();
  const label = !cleaned || cleaned === '.' || cleaned === '..' ? 'Local file' : cleaned;
  const scan = await scanFileHandles([handle], label);
  if (destroyed) return;
  if (!scan.entries.length) throw new Error(scan.errorMessage || 'Could not read this file.');
  const connectionId = selected.connectionId ??= (await api('folder-connections', 'POST', { projectId, proofId, label, kind: 'files' }))._id;
  if (destroyed) return;
  await saveConnectionHandle(organizationId, connectionId, { kind: 'files', label, fileHandles: [handle] });
  if (destroyed) return;
  const { handle: _localOnly, ...entry } = scan.entries[0];
  const result = await api('folder-connections/' + encodeURIComponent(connectionId) + '/sync', 'POST', { entries: [entry] });
  const syncedId = result.files?.[0]?._id as string | undefined;
  if (!syncedId) throw new Error('Could not sync this file.');
  return syncedId;
 }

 async function save() {
  if (destroyed || busy || !selection) return;
  busy = true;
  error = '';
  reloadFailed = false;
  try {
   // Reuse the selected file if attaching it to the proof needs a retry.
   if (!selection.fileId && selection.upload) selection.fileId = (await uploadProofFile(projectId, selection.upload)).id;
   if (!selection.fileId && selection.handle) selection.fileId = await connectLocal(selection.handle, selection);
   if (destroyed) return;
   const added: ProofFileRevision = savedRevision ??= await api(endpoint, 'POST', {
    currentFileId: fileId, source: selection.source, fileId: selection.fileId
   });
   if (destroyed) return;
   if (onSaved) {
    await onSaved();
    if (!destroyed) onClose();
   } else {
    window.location.assign(viewerUrl(added));
   }
  } catch (cause) {
   if (destroyed) return;
   error = (cause as Error).message;
   if (savedRevision) reloadFailed = true;
   busy = false;
  } finally {
   if (destroyed) cleanupUnsavedConnection(selection);
  }
 }
</script>

<FeedbackDialog title={history.length ? 'File revisions' : 'Add revision'} {onClose} lockClose={busy}>
 {#if history.length}
  <ol class="history" aria-label="File revisions">
   {#each [...history].reverse() as rev (rev.fileId)}
    <li>
     <a href={busy ? undefined : viewerUrl(rev)} data-sveltekit-reload aria-current={!onSaved && rev.fileId === fileId ? 'page' : undefined}>
      <strong>R{rev.number}</strong>
      <span>
       {rev.name}
       <small>{rev.source === 'local' ? 'Connected' : 'Uploaded'}{#if rev.addedAt} · {formatDate(String(rev.addedAt))}{/if}</small>
      </span>
      {#if rev.number === history.length}<small class="current">Current</small>{/if}
     </a>
    </li>
   {/each}
  </ol>
 {:else}
  <p>Choose the next revision of <strong>{name}</strong>. Each file keeps its own pins and comments.</p>
 {/if}
 {#if savedRevision && reloadFailed}
  <p>Revision saved. Reload this page to see the changes.</p>
  <button type="button" disabled={busy} onclick={save}>Retry reload</button>
 {:else if canRevise}
  {#if selection}
   <div class="selection">
    <small>Revision {nextNumber}</small>
    <strong>{selection.name}</strong>
    <p>{selection.source === 'upload'
     ? 'Anyone with an active review guide for this proof will be able to view this file.'
     : 'The file stays on your drive. This revision appears automatically if the reviewer’s browser already has access to the connected copy. Active review guides will no longer show the previous upload.'}</p>
   </div>
   <div class="actions">
    <button type="button" class="secondary" disabled={busy} onclick={() => { cleanupUnsavedConnection(selection); selection = null; error = ''; choosing = false; }}>Back</button>
    <button type="button" disabled={busy} onclick={save}>{busy ? 'Saving…' : 'Add revision ' + nextNumber}</button>
   </div>
  {:else if choosing}
   <label>Find a file
    <input type="search" maxlength="200" placeholder="Search by filename" oninput={event => search(event.currentTarget.value)} />
   </label>
   {#if loading}
    <p role="status">Finding files…</p>
   {:else if !error}
    <ul class="choices">
     {#each choices as file (file.fileId)}
      <li>
       <button type="button" onclick={() => { cancelSearch(); error = ''; selection = file; }}>
        <span>{file.name}<small>{file.source === 'local' ? 'Connected' : 'Uploaded'} · {formatFileSize(file.size)} · {formatDate(file.createdAt)}</small></span>
       </button>
      </li>
     {:else}
      <li>No matching files available.</li>
     {/each}
    </ul>
   {/if}
   <button type="button" class="secondary" onclick={() => { cancelSearch(); choosing = false; error = ''; }}>Back</button>
  {:else}
   {#if history.length}<h3>Add revision {nextNumber}</h3>{/if}
   <div class="options">
    {#if canUpload}
     <input hidden type="file" bind:this={filePicker} accept={proofFileTypes} aria-label="Upload revision"
      onchange={event => {
       const upload = event.currentTarget.files?.[0];
       if (upload) { selection = { source: 'upload', name: upload.name, upload }; error = ''; }
      }} />
     <button type="button" onclick={() => filePicker.click()}>Upload revision<small>PNG, JPEG, GIF, WebP or PDF up to 10 MB</small></button>
    {/if}
    <button type="button" onclick={() => search('')}>Choose existing file<small>{canUpload ? 'Project uploads and files connected to this proof' : 'Another file on this proof'}</small></button>
    {#if isFilePickerSupported()}
     <button type="button" onclick={pickLocal}>Connect local file<small>Keep the file on your computer or shared drive</small></button>
    {/if}
   </div>
  {/if}
 {:else if history.length && history.at(-1)?.fileId !== fileId}
  <p>You’re viewing an earlier revision.</p>
 {/if}
 <FormMessages {error} />
</FeedbackDialog>

<style>
 p { font-size: 14px; line-height: 1.5; margin: 8px 0 16px; color: var(--fn-body); }
 h3 { font-size: 14px; margin: 18px 0 8px; }
 small { display: block; font-size: 12px; color: var(--fn-muted); font-weight: 400; margin-top: 3px; }
 .options, .selection { display: grid; gap: 8px; }
 .actions { display: flex; justify-content: flex-end; gap: 8px; }
 .history, .choices { list-style: none; margin: 8px 0 16px; padding: 0; max-height: 32dvh; overflow-y: auto; }
 .history a, .options button, .choices button {
  display: flex;
  align-items: center;
  text-align: left;
  gap: 12px;
  width: 100%;
  font-size: 14px;
  font-weight: 550;
  padding: 10px 12px;
  border-radius: var(--fn-radius);
  background: var(--fn-surface);
  color: var(--fn-ink);
  text-decoration: none;
  white-space: normal;
  overflow-wrap: anywhere;
 }
 .options button { display: block; border: 1px solid var(--fn-border); }
 .choices button { border: 0; }
 .history a[aria-current], .history a:hover, .choices button:hover, .options button:hover { background: var(--fn-soft); }
 .history strong, .current { flex: none; white-space: nowrap; }
 .current { margin-left: auto; color: var(--fn-accent-ink); font-weight: 600; }
</style>
