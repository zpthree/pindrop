<script lang="ts">
 import { onDestroy, onMount } from 'svelte';
 import { invalidate } from '$app/navigation';
 import { api } from '#lib/app/api.ts';
 import { formatDate } from '#lib/app/feedback.ts';
 import { DEFAULT_BRANDING } from '#lib/branding.ts';
 import {
  formatFileSize,
  shortFingerprint,
  type ProjectFileMeta,
  type ProjectFileRecord
 } from '#lib/file-feedback.ts';
 import {
  classifyDirectoryError,
  isFilePickerSupported,
  isFileSystemAccessSupported,
  loadConnectionHandle,
  loadDirectoryHandle,
  pickReadOnlyDirectory,
  pickReadOnlyFiles,
  probeConnectionAccess,
  probeDirectoryAccess,
  queryHandlePermission,
  requestConnectionPermission,
  requestHandlePermission,
  saveConnectionHandle,
  saveDirectoryHandle,
  type ReadableDirectoryHandle,
  type StoredConnectionHandleRecord
 } from '#lib/files/handles-db.ts';
 import {
  createOfflineId,
  flushPendingFeedback,
  indexedDbFeedbackStorage,
  pendingCreateToOptimisticReport,
  type PendingCreateReport,
  type PendingFeedbackItem
 } from '#lib/files/offline-queue.ts';
 import FileViewer from '#lib/files/viewer/FileViewer.svelte';
 import type { ViewerMediaSource } from '#lib/files/viewer/threads.ts';

 export let data;

 type LocalState =
  | 'loading'
  | 'connected'
  | 'needs_permission'
  | 'denied'
  | 'drive_disconnected'
  | 'disconnected'
  | 'missing'
  | 'unsupported';

 let viewer: FileViewer;
 let destroyed = false;
 let localState: LocalState = 'loading';
 let localReason = '';
 let storedConn: StoredConnectionHandleRecord | null = null;
 let legacyDirHandle: ReadableDirectoryHandle | null = null;
 let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
 let reconnectAttempt = 0;

 // Local media state (100% local, never uploaded)
 let mediaSource: ViewerMediaSource = { status: 'loading' };
 let objectUrl = '';
 let loadedFileKey = '';

 // Version dropdown state
 let versionMenuEl: HTMLDivElement | null = null;
 let versionMenuOpen = false;
 let versionFilter = 'all';
 let error = '';

 // Offline queue state
 let pendingItems: PendingFeedbackItem[] = [];
 let syncingPending = false;
 let pendingTimer: ReturnType<typeof setInterval> | undefined;

 $: branding = data.branding ?? DEFAULT_BRANDING;
 $: organizationId = data.organization?.id || '';
 $: file = data.file as ProjectFileRecord;
 $: projectId = file.projectId;
 $: proof = data.proof as { _id: string; title: string; proofNumber: number; status: string } | null;
 $: connection = data.connection as Record<string, any> | null;
 $: users = (data.users || []) as Record<string, any>[];
 $: backHref = proof ? `/proofs/${proof._id}` : '/folders';
 $: backLabel = proof ? `Proof #${proof.proofNumber}` : 'Files';

 $: pendingCreates = pendingItems.filter(
  (item): item is PendingCreateReport => item.kind === 'create_report' && item.fileId === file._id
 );
 $: reports = [
  ...pendingCreates.map((item) =>
   pendingCreateToOptimisticReport(item, data.user?._id || '', file.mediaKind, file.mimeType)
  ),
  ...((data.reports || []) as Record<string, any>[])
 ];
 $: revisionNumbers = (() => {
  const nums = new Set<number>([file.currentRevision]);
  for (const rev of file.revisions || []) nums.add(rev.revision);
  for (const r of reports) nums.add(r.fileFeedback?.revisionNumber ?? 1);
  return [...nums].sort((a, b) => b - a);
 })();

 const userById = (id: string) => users.find((u) => u._id === id) || null;
 const person = (id: string) => {
  const found = userById(id);
  return found?.guest
   ? (found.name || 'Guest') + ' · Visitor'
   : found?.name || found?.username || found?.email || 'Unknown user';
 };

 function revokeObjectUrl() {
  if (objectUrl) {
   URL.revokeObjectURL(objectUrl);
   objectUrl = '';
  }
 }

 async function resolveFileFromDirectory(
  rootDir: ReadableDirectoryHandle,
  relativePath: string
 ): Promise<FileSystemFileHandle | null> {
  const parts = relativePath.split('/').filter(Boolean);
  if (!parts.length) return null;
  let dir: FileSystemDirectoryHandle = rootDir;
  for (let i = 0; i < parts.length - 1; i++) {
   dir = await dir.getDirectoryHandle(parts[i]);
  }
  return await dir.getFileHandle(parts[parts.length - 1]);
 }

 async function resolveFileHandleFromStored(): Promise<FileSystemFileHandle | null> {
  if (file.connectionId && storedConn) {
   if (storedConn.kind === 'folder' && storedConn.directoryHandle) {
    return await resolveFileFromDirectory(storedConn.directoryHandle, file.relativePath);
   }
   if (storedConn.kind === 'files' && storedConn.fileHandles?.length) {
    const exact = storedConn.fileHandles.find((h) => h.name === file.name || h.name === file.relativePath);
    if (exact) return exact;
    const stripped = file.relativePath.replace(/^\d+_/, '');
    return storedConn.fileHandles.find((h) => h.name === stripped) ?? storedConn.fileHandles[0] ?? null;
   }
  }
  if (!file.connectionId && legacyDirHandle) {
   return await resolveFileFromDirectory(legacyDirHandle, file.relativePath);
  }
  return null;
 }

 function clearReconnectTimer() {
  clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
  reconnectAttempt = 0;
 }

 function setUnavailable(state: LocalState, reason = '') {
  localState = state;
  localReason = reason;
  loadedFileKey = '';
  revokeObjectUrl();
  mediaSource = { status: 'unavailable' };
 }

 function enterDriveDisconnected(reason?: string) {
  setUnavailable('drive_disconnected', reason || 'The connected folder or drive is currently unreachable.');
  clearTimeout(reconnectTimer);
  const delays = [5000, 10000, 15000, 30000];
  const delay = delays[Math.min(reconnectAttempt, delays.length - 1)];
  reconnectTimer = setTimeout(() => {
   if (destroyed || localState !== 'drive_disconnected') return;
   if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    enterDriveDisconnected(localReason);
    return;
   }
   void retryReconnect(true);
  }, delay);
 }

 async function hydrateLocalHandle() {
  clearReconnectTimer();
  if (file.status === 'deleted') {
   setUnavailable(
    'missing',
    'This file was removed from the connected folder. Existing feedback and history are preserved.'
   );
   return;
  }
  if (!isFileSystemAccessSupported()) {
   setUnavailable(
    'unsupported',
    'Viewing local files directly requires Chrome, Edge, or another browser supporting the File System Access API.'
   );
   return;
  }

  localState = 'loading';
  mediaSource = { status: 'loading' };
  try {
   if (file.connectionId) {
    storedConn = await loadConnectionHandle(organizationId, file.connectionId);
    if (!storedConn) {
     setUnavailable('disconnected', 'Connect your local or shared copy of this folder/file to view it directly.');
     return;
    }
    const primaryHandle = storedConn.kind === 'folder' ? storedConn.directoryHandle : storedConn.fileHandles?.[0];
    if (!primaryHandle) {
     setUnavailable('disconnected');
     return;
    }
    const perm = await queryHandlePermission(primaryHandle);
    if (perm === 'denied') {
     setUnavailable('denied', 'Browser read permission was denied.');
     return;
    }
    if (perm !== 'granted') {
     setUnavailable('needs_permission', 'Click below to renew read-only access to this folder or file.');
     return;
    }
    const probe = await probeConnectionAccess(storedConn);
    if (!probe.ok) {
     if (probe.state === 'needs_permission' || probe.state === 'denied') {
      setUnavailable(probe.state, probe.reason || '');
     } else {
      enterDriveDisconnected(probe.reason);
     }
     return;
    }
   } else {
    const storedLegacy = await loadDirectoryHandle(organizationId, file.projectId);
    if (!storedLegacy) {
     setUnavailable('disconnected', 'Connect your local copy of the project folder to view this file.');
     return;
    }
    legacyDirHandle = storedLegacy.handle;
    const perm = await queryHandlePermission(storedLegacy.handle);
    if (perm === 'denied') {
     setUnavailable('denied');
     return;
    }
    if (perm !== 'granted') {
     setUnavailable('needs_permission');
     return;
    }
    const probe = await probeDirectoryAccess(storedLegacy.handle);
    if (!probe.ok) {
     if (probe.state === 'needs_permission' || probe.state === 'denied') {
      setUnavailable(probe.state, probe.reason || '');
     } else {
      enterDriveDisconnected(probe.reason);
     }
     return;
    }
   }

   await openResolvedHandle();
  } catch (cause) {
   const kind = classifyDirectoryError(cause);
   if (kind === 'denied') {
    setUnavailable('needs_permission');
   } else {
    enterDriveDisconnected((cause as Error)?.message);
   }
  }
 }

 async function openResolvedHandle() {
  try {
   const handle = await resolveFileHandleFromStored();
   if (!handle) {
    setUnavailable('missing', `Could not find "${file.relativePath}" in the connected folder.`);
    return;
   }
   localState = 'connected';
   localReason = '';
   await loadLocalMedia(handle);
  } catch (cause) {
   const err = cause as { name?: string; message?: string };
   if (err?.name === 'NotFoundError') {
    setUnavailable(
     'missing',
     `Could not find "${file.relativePath}" in the connected folder. It may have been moved or renamed.`
    );
   } else if (err?.name === 'NotAllowedError') {
    setUnavailable('needs_permission', 'Read permission is needed to open this file.');
   } else {
    enterDriveDisconnected(err?.message || 'Could not read the local file.');
   }
  }
 }

 async function loadLocalMedia(handle: FileSystemFileHandle) {
  const key = `${file._id}:${file.currentFingerprint}:${file.relativePath}`;
  if (key === loadedFileKey && mediaSource.status === 'ready') return;
  loadedFileKey = key;
  revokeObjectUrl();
  mediaSource = { status: 'loading' };
  try {
   const localFile = await handle.getFile();
   if (destroyed || key !== loadedFileKey) return;
   if (file.mediaKind === 'pdf') {
    const bytes = new Uint8Array(await localFile.arrayBuffer());
    if (destroyed || key !== loadedFileKey) return;
    mediaSource = { status: 'ready', key, pdfData: bytes };
   } else if (file.mediaKind === 'image' || file.mediaKind === 'video' || file.mediaKind === 'audio') {
    objectUrl = URL.createObjectURL(localFile);
    mediaSource = { status: 'ready', key, mediaUrl: objectUrl };
   } else {
    mediaSource = { status: 'ready', key };
   }
  } catch (cause) {
   if (!destroyed) {
    mediaSource = {
     status: 'error',
     message: (cause as Error)?.message || 'Could not load this file locally.'
    };
   }
  }
 }

 async function grantAccess() {
  error = '';
  try {
   if (file.connectionId && storedConn) {
    const perm = await requestConnectionPermission(storedConn);
    if (perm === 'granted') await hydrateLocalHandle();
    else setUnavailable('denied');
   } else if (legacyDirHandle) {
    const perm = await requestHandlePermission(legacyDirHandle);
    if (perm === 'granted') await hydrateLocalHandle();
    else setUnavailable('denied');
   } else {
    await connectLocalCopy();
   }
  } catch (cause) {
   error = (cause as Error).message || 'Could not renew permission.';
  }
 }

 async function retryReconnect(silent = false) {
  reconnectAttempt += 1;
  if (!silent) error = '';
  const probe =
   file.connectionId && storedConn
    ? await probeConnectionAccess(storedConn)
    : legacyDirHandle
      ? await probeDirectoryAccess(legacyDirHandle)
      : null;
  if (!probe) {
   setUnavailable('disconnected');
   return;
  }
  if (!probe.ok) {
   if (probe.state === 'needs_permission' || probe.state === 'denied') {
    clearReconnectTimer();
    setUnavailable(probe.state, probe.reason || '');
   } else {
    if (!silent) error = probe.reason || 'Drive is still unreachable.';
    enterDriveDisconnected(probe.reason);
   }
   return;
  }
  clearReconnectTimer();
  await openResolvedHandle();
 }

 async function connectLocalCopy() {
  error = '';
  try {
   if (file.connectionId) {
    const kind = connection?.kind === 'files' ? 'files' : 'folder';
    if (kind === 'files' && isFilePickerSupported()) {
     const handles = await pickReadOnlyFiles();
     if (!handles.length) return;
     storedConn = await saveConnectionHandle(organizationId, file.connectionId, {
      kind: 'files',
      label: connection?.label || file.name,
      fileHandles: handles
     });
    } else {
     const dir = await pickReadOnlyDirectory();
     if (!dir) return;
     storedConn = await saveConnectionHandle(organizationId, file.connectionId, {
      kind: 'folder',
      label: connection?.label || dir.name,
      directoryHandle: dir
     });
    }
   } else {
    const dir = await pickReadOnlyDirectory();
    if (!dir) return;
    await saveDirectoryHandle(organizationId, file.projectId, dir);
    legacyDirHandle = dir;
   }
   await hydrateLocalHandle();
  } catch (cause) {
   if ((cause as { name?: string })?.name === 'AbortError') return;
   error = (cause as Error).message || 'Could not connect local copy.';
  }
 }

 async function syncFileMeta(meta: ProjectFileMeta) {
  const existing = file.meta || {};
  if (
   (meta.width === undefined || existing.width === meta.width) &&
   (meta.height === undefined || existing.height === meta.height) &&
   (meta.pageCount === undefined || existing.pageCount === meta.pageCount) &&
   (meta.duration === undefined || existing.duration === meta.duration)
  )
   return;
  try {
   await api(`projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(file._id)}`, 'PATCH', { meta });
  } catch {
   // Best-effort metadata update.
  }
 }

 // --- Offline feedback queue ---
 async function loadPendingQueue() {
  if (!organizationId || !projectId) return;
  pendingItems = await indexedDbFeedbackStorage.list(organizationId, projectId);
 }

 async function queueCreate(id: string, payload: Record<string, any>, lastError: string) {
  const queued: PendingCreateReport = {
   id,
   organizationId,
   projectId,
   fileId: file._id,
   kind: 'create_report',
   payload: payload as PendingCreateReport['payload'],
   createdAt: new Date().toISOString(),
   status: 'pending',
   retryCount: 0,
   lastError
  };
  await indexedDbFeedbackStorage.put(queued);
  await loadPendingQueue();
 }

 async function queueUpdate(reportId: string, values: Record<string, unknown>, lastError: string) {
  await indexedDbFeedbackStorage.put({
   id: createOfflineId('update'),
   organizationId,
   projectId,
   fileId: file._id,
   reportId,
   kind: 'update_report',
   payload: values,
   createdAt: new Date().toISOString(),
   status: 'pending',
   retryCount: 0,
   lastError
  });
  await loadPendingQueue();
 }

 async function queueComment(reportId: string, payload: { body: string; replyToId?: string }, lastError?: string) {
  await indexedDbFeedbackStorage.put({
   id: createOfflineId('comment'),
   organizationId,
   projectId,
   fileId: file._id,
   reportId,
   kind: 'add_comment',
   payload,
   createdAt: new Date().toISOString(),
   status: 'pending',
   retryCount: 0,
   ...(lastError ? { lastError } : {})
  });
  await loadPendingQueue();
 }

 async function retryPendingSync(includeFailed = false) {
  if (!organizationId || !projectId || syncingPending) return;
  const list = await indexedDbFeedbackStorage.list(organizationId, projectId);
  pendingItems = list;
  if (!list.length) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  syncingPending = true;
  try {
   const outcome = await flushPendingFeedback(organizationId, projectId, { includeFailed });
   await loadPendingQueue();
   if (outcome.synced > 0) {
    const currentSelected = viewer?.getSelectedId();
    if (currentSelected && outcome.createdReportMap[currentSelected]) {
     const mappedId = outcome.createdReportMap[currentSelected];
     viewer?.setExpandedId(mappedId);
     void viewer?.fetchReportDetail(mappedId);
    }
    viewer?.setNotice(`Synced ${outcome.synced} locally saved ${outcome.synced === 1 ? 'item' : 'items'}.`);
    await Promise.all([invalidate('app:file-viewer'), invalidate('app:workspace')]);
   }
  } finally {
   syncingPending = false;
  }
 }

 function handleWindowOnline() {
  void retryPendingSync(false);
  if (localState === 'drive_disconnected') void retryReconnect(true);
 }

 onMount(() => {
  void hydrateLocalHandle();
  void loadPendingQueue().then(() => retryPendingSync(false));
  window.addEventListener('online', handleWindowOnline);
  pendingTimer = setInterval(() => {
   if (pendingItems.some((i) => i.status === 'pending')) void retryPendingSync(false);
  }, 15000);
  return () => {
   window.removeEventListener('online', handleWindowOnline);
  };
 });

 onDestroy(() => {
  destroyed = true;
  clearReconnectTimer();
  clearInterval(pendingTimer);
  revokeObjectUrl();
 });
</script>

<svelte:head>
 <title>{file.name} · {branding.appName}</title>
</svelte:head>

<svelte:window
 onkeydown={(event) => {
  if (event.key === 'Escape' && versionMenuOpen) versionMenuOpen = false;
 }}
 onpointerdown={(event) => {
  if (versionMenuOpen && versionMenuEl && !versionMenuEl.contains(event.target as Node)) {
   versionMenuOpen = false;
  }
 }}
/>

<FileViewer
 bind:this={viewer}
 mode="workspace"
 {branding}
 {file}
 {mediaSource}
 user={data.user}
 siteOwner={data.siteOwner}
 {backHref}
 {backLabel}
 {reports}
 {users}
 mentionable={data.mentionable || []}
 initialPinId={data.initialPinId || ''}
 {versionFilter}
 {pendingItems}
 {syncingPending}
 externalError={error}
 onQueueCreate={queueCreate}
 onQueueUpdate={queueUpdate}
 onQueueComment={queueComment}
 onRetryPendingSync={retryPendingSync}
 onPdfLoaded={(pageCount) => void syncFileMeta({ pageCount })}
 onImageLoaded={(width, height) => void syncFileMeta({ width, height })}
 onRetryMedia={() => void hydrateLocalHandle()}
>
 {#snippet headerMeta()}
  <div class="version-menu-wrap" bind:this={versionMenuEl}>
   <button
    type="button"
    class="version-pill-btn"
    class:filtered={versionFilter !== 'all'}
    aria-haspopup="menu"
    aria-expanded={versionMenuOpen}
    title="View versions and filter pins by version"
    onclick={() => (versionMenuOpen = !versionMenuOpen)}
   >
    <span>v{versionFilter === 'all' ? file.currentRevision : versionFilter}</span>
    <svg class="version-chev" class:open={versionMenuOpen} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
   </button>

   {#if versionMenuOpen}
    <div class="version-dropdown" role="menu" aria-label="File versions">
     <button
      type="button"
      role="menuitemradio"
      aria-checked={versionFilter === 'all'}
      class="version-option"
      class:active={versionFilter === 'all'}
      onclick={() => {
       versionFilter = 'all';
       versionMenuOpen = false;
      }}
     >
      <div class="version-option-top">
       <strong>All versions</strong>
       <span class="muted">{reports.length} {reports.length === 1 ? 'pin' : 'pins'}</span>
      </div>
      <small class="muted">Show feedback from every version</small>
     </button>

     <div class="version-divider"></div>

     {#each revisionNumbers as revNum (revNum)}
      {@const revEntry = [...(file.revisions || [])].reverse().find((r) => r.revision === revNum)}
      {@const revPinCount = reports.filter((r) => (r.fileFeedback?.revisionNumber ?? 1) === revNum).length}
      <button
       type="button"
       role="menuitemradio"
       aria-checked={versionFilter === String(revNum)}
       class="version-option"
       class:active={versionFilter === String(revNum)}
       onclick={() => {
        versionFilter = String(revNum);
        versionMenuOpen = false;
       }}
      >
       <div class="version-option-top">
        <strong>
         v{revNum}{#if revNum === file.currentRevision} <span class="current-tag">current</span>{/if}
        </strong>
        <span class="muted">{revPinCount} {revPinCount === 1 ? 'pin' : 'pins'}</span>
       </div>
       {#if revEntry}
        <small class="muted">
         {revEntry.event} · {formatDate(String(revEntry.detectedAt))} · {formatFileSize(revEntry.size)}
        </small>
        <small class="muted">
         #{shortFingerprint(revEntry.fingerprint)} · {person(revEntry.detectedBy)}
        </small>
        {#if revEntry.previousPath && revEntry.previousPath !== revEntry.relativePath}
         <small class="muted">From <code>{revEntry.previousPath}</code></small>
        {/if}
       {/if}
      </button>
     {/each}
    </div>
   {/if}
  </div>
 {/snippet}

 {#snippet headerActions()}
  {#if localState === 'needs_permission' || localState === 'denied'}
   <button type="button" class="secondary small-action" onclick={grantAccess}>Grant access</button>
  {:else if localState === 'drive_disconnected'}
   <button type="button" class="secondary small-action" onclick={() => void retryReconnect(false)}>Retry drive</button>
  {:else if localState === 'disconnected'}
   <button type="button" class="secondary small-action" onclick={connectLocalCopy}>Connect local copy</button>
  {/if}
 {/snippet}

 {#snippet unavailable()}
  <section class="load panel">
   {#if localState === 'needs_permission' || localState === 'denied'}
    <h2>Renew local file access</h2>
    <p><code>{file.relativePath}</code></p>
    <p>The file stays on your computer or shared drive — Pindrop only requests read-only permission to display it here.</p>
    <button type="button" onclick={grantAccess}>Grant read-only access</button>
   {:else if localState === 'drive_disconnected'}
    <h2>Drive temporarily disconnected</h2>
    <p><code>{file.relativePath}</code></p>
    <p>{localReason || 'The connected drive or network share is unreachable right now. All feedback and history are preserved.'}</p>
    <button type="button" onclick={() => void retryReconnect(false)}>Retry connection</button>
   {:else if localState === 'disconnected'}
    <h2>Open the local file</h2>
    <p><code>{file.relativePath}</code></p>
    <p>Original files stay local and are never uploaded. Connect your local or shared copy of {file.connectionLabel ? `"${file.connectionLabel}"` : 'this folder'} to view and drop pins.</p>
    <button type="button" onclick={connectLocalCopy}>Connect local {connection?.kind === 'files' ? 'file' : 'folder'}</button>
   {:else if localState === 'missing'}
    <h2>File not found at this path</h2>
    <p><code>{file.relativePath}</code></p>
    <p>{localReason || 'This file was removed or renamed. All previous feedback and revision history remain accessible in the sidebar.'}</p>
    <button type="button" class="secondary" onclick={connectLocalCopy}>Reconnect local copy</button>
   {:else}
    <h2>Browser does not support local folder access</h2>
    <p>{localReason}</p>
    <p>You can still review all existing feedback, comments, and revision history in the sidebar.</p>
   {/if}
  </section>
 {/snippet}
</FileViewer>

<style>
 .version-menu-wrap {
  position: relative;
  flex: none;
 }
 .version-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid var(--fn-border);
  border-radius: 999px;
  background: var(--fn-soft);
  color: var(--fn-body);
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  line-height: 1.3;
 }
 .version-pill-btn:hover {
  background: var(--fn-canvas);
  color: var(--fn-ink);
 }
 .version-pill-btn.filtered {
  border-color: color-mix(in srgb, var(--fn-accent) 40%, var(--fn-border));
  background: color-mix(in srgb, var(--fn-accent) 12%, transparent);
  color: var(--fn-accent-ink);
 }
 .version-chev {
  transition: transform 0.14s ease;
 }
 .version-chev.open {
  transform: rotate(180deg);
 }
 .version-dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  width: 290px;
  max-height: 60dvh;
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--fn-border);
  border-radius: 10px;
  background: var(--fn-surface);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
  display: grid;
  gap: 2px;
 }
 .version-divider {
  height: 1px;
  background: var(--fn-border);
  margin: 4px 2px;
 }
 .version-option {
  display: grid;
  gap: 2px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--fn-ink);
  text-align: left;
  cursor: pointer;
 }
 .version-option:hover {
  background: var(--fn-soft);
 }
 .version-option.active {
  background: color-mix(in srgb, var(--fn-accent) 11%, transparent);
 }
 .version-option-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 13px;
 }
 .version-option small {
  font-size: 11.5px;
  line-height: 1.35;
 }
 .current-tag {
  font-size: 10.5px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--fn-soft);
  color: var(--fn-muted);
  margin-left: 4px;
 }
 .small-action {
  padding: 7px 12px;
  font-size: 13px;
 }
 .load {
  width: min(650px, calc(100% - 32px));
  margin: 40px auto;
  padding: 24px;
 }
 .load h2 {
  margin-top: 0;
  font-size: 20px;
 }
</style>
