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
  resolveFileFromDirectory,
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
  withQueueLock,
  pendingCreateToOptimisticReport,
  resolveSyncedReportId,
  type PendingCreateReport,
  type PendingFeedbackItem
 } from '#lib/files/offline-queue.ts';
 import { pickedFilePaths } from '#lib/files/scanner.ts';
 import ProofFileRevisions from '#lib/files/components/ProofFileRevisions.svelte';
 import { localMediaUrl } from '#lib/files/local-media.ts';
 import FileViewer, { focusMenuItem, menuKey } from '#lib/files/viewer/FileViewer.svelte';
 import { feedbackFileId, type ViewerMediaSource } from '#lib/files/viewer/threads.ts';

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
 let reconnecting = false;

 // Local media state (100% local, never uploaded)
 let mediaSource: ViewerMediaSource = { status: 'loading' };
 let objectUrl = '';
 let mounted = false;
 let mediaSequence = 0;
 let queueSequence = 0;
 let queueRead = 0;

 // Version dropdown state
 let versionMenuEl: HTMLDivElement | null = null;
 let versionButton: HTMLButtonElement | null = null;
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
 $: breadcrumbs = proof
  ? [
     { label: 'Proofs', href: '/proofs' },
     {
      label: proof.title || `Proof #${proof.proofNumber}`,
      href: `/proofs/${proof._id}`,
      title: proof.title ? `${proof.title} (Proof #${proof.proofNumber})` : `Proof #${proof.proofNumber}`
     }
    ]
  : [{ label: 'Files', href: '/folders' }];

 $: userId = data.user?._id || '';
 $: queueKey = JSON.stringify([organizationId, userId, projectId]);
 $: mediaKey = JSON.stringify([queueKey, file._id, file.connectionId, file.relativePath, file.currentFingerprint, file.status]);
 $: if (mounted) resetLocal(mediaKey);
 $: if (mounted) resetQueue(queueKey);

 function resetLocal(_key: string) {
  versionMenuOpen = false;
  versionFilter = 'all';
  error = '';
  storedConn = null;
  legacyDirHandle = null;
  void hydrateLocalHandle();
 }

 function resetQueue(_key: string) {
  queueSequence++;
  queueRead++;
  pendingItems = [];
  syncingPending = false;
  void retryPendingSync();
 }

 $: pendingCreates = pendingItems.filter(
  (item): item is PendingCreateReport => item.userId === userId && item.kind === 'create_report' && item.fileId === file._id
 );
 $: reports = [
  ...pendingCreates.map((item) =>
   pendingCreateToOptimisticReport(item, data.user?._id || '', file.mediaKind, file.mimeType)
  ),
  ...((data.reports || []) as Record<string, any>[])
 ];
 $: localReports = reports.filter((report) => feedbackFileId(report, file._id) === file._id);
 $: revisionNumbers = (() => {
  const nums = new Set<number>([file.currentRevision]);
  for (const rev of file.revisions || []) nums.add(rev.revision);
  for (const r of localReports) nums.add(r.fileFeedback?.revisionNumber ?? 1);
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

 async function resolveFileHandleFromStored(): Promise<FileSystemFileHandle | null> {
  if (file.connectionId && storedConn) {
   if (storedConn.kind === 'folder' && storedConn.directoryHandle) {
    return await resolveFileFromDirectory(storedConn.directoryHandle, file.relativePath);
   }
   if (storedConn.kind === 'files' && storedConn.fileHandles?.length) {
    return pickedFilePaths(storedConn.fileHandles).get(file.relativePath) ?? null;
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
  revokeObjectUrl();
  mediaSource = { status: 'unavailable' };
 }

 function enterDriveDisconnected(reason?: string) {
  setUnavailable('drive_disconnected', reason || 'The connected folder or drive is currently unreachable.');
  clearTimeout(reconnectTimer);
  if (document.hidden) return;
  const delays = [5000, 10000, 15000, 30000];
  const delay = delays[Math.min(reconnectAttempt, delays.length - 1)];
  reconnectTimer = setTimeout(() => {
   if (destroyed || localState !== 'drive_disconnected') return;
   if (document.hidden) return;
   void retryReconnect(true);
  }, delay);
 }

 function currentMedia(sequence: number) {
  return !destroyed && sequence === mediaSequence;
 }

 function selectedConnection(record: StoredConnectionHandleRecord) {
  if (record.kind === 'folder') return record;
  const handle = pickedFilePaths(record.fileHandles ?? []).get(file.relativePath);
  return { ...record, fileHandles: handle ? [handle] : [] };
 }

 async function hydrateLocalHandle(reconnecting = false) {
  const sequence = ++mediaSequence;
  if (!reconnecting) clearReconnectTimer();
  if (file.status === 'deleted') {
   setUnavailable('missing', 'This file was removed from the connected folder. Existing feedback and history are preserved.');
   return;
  }
  if (!isFileSystemAccessSupported() && !isFilePickerSupported()) {
   setUnavailable('unsupported', 'Viewing local files directly requires a browser supporting the File System Access API.');
   return;
  }
  if (!reconnecting) {
   localState = 'loading';
   mediaSource = { status: 'loading' };
   revokeObjectUrl();
  }
  try {
   let probe;
   if (file.connectionId) {
    const record = await loadConnectionHandle(organizationId, file.connectionId);
    if (!currentMedia(sequence)) return;
    storedConn = record;
    if (!record) return setUnavailable('disconnected');
    const selected = selectedConnection(record);
    if (selected.kind === 'files' && !selected.fileHandles?.length) {
     return setUnavailable('missing', `Could not find "${file.relativePath}" among the selected files.`);
    }
    probe = await probeConnectionAccess(selected);
   } else {
    const record = await loadDirectoryHandle(organizationId, projectId);
    if (!currentMedia(sequence)) return;
    if (!record) return setUnavailable('disconnected');
    legacyDirHandle = record.handle;
    probe = await probeDirectoryAccess(record.handle);
   }
   if (!currentMedia(sequence)) return;
   if (!probe.ok) {
    if (probe.state === 'drive_disconnected') enterDriveDisconnected(probe.reason);
    else setUnavailable(probe.state, probe.reason);
    return;
   }
   clearReconnectTimer();
   const handle = await resolveFileHandleFromStored();
   if (!currentMedia(sequence)) return;
   if (!handle) return setUnavailable('missing', `Could not find "${file.relativePath}" in the connected folder.`);
   localState = 'connected';
   localReason = '';
   await loadLocalMedia(handle, sequence);
  } catch (cause) {
   if (!currentMedia(sequence)) return;
   if ((cause as Error).name === 'NotFoundError') setUnavailable('missing', `Could not find "${file.relativePath}".`);
   else if (classifyDirectoryError(cause) === 'denied') setUnavailable('needs_permission');
   else enterDriveDisconnected((cause as Error)?.message);
  }
 }

 async function loadLocalMedia(handle: FileSystemFileHandle, sequence: number) {
  const key = mediaKey + ':' + sequence;
  mediaSource = { status: 'loading' };
  try {
   const localFile = await handle.getFile();
   if (!currentMedia(sequence)) return;
   if (file.mediaKind === 'pdf') {
    const bytes = new Uint8Array(await localFile.arrayBuffer());
    if (!currentMedia(sequence)) return;
    mediaSource = { status: 'ready', key, pdfData: bytes };
   } else if (file.mediaKind === 'image' || file.mediaKind === 'video' || file.mediaKind === 'audio') {
    const url = await localMediaUrl(localFile);
    if (!currentMedia(sequence)) return URL.revokeObjectURL(url);
    revokeObjectUrl();
    objectUrl = url;
    mediaSource = { status: 'ready', key, mediaUrl: objectUrl };
   } else {
    mediaSource = { status: 'ready', key };
   }
  } catch (cause) {
   if (currentMedia(sequence)) mediaSource = { status: 'error', message: (cause as Error)?.message || 'Could not load this file locally.' };
  }
 }

 async function grantAccess() {
  error = '';
  const sequence = ++mediaSequence;
  try {
   if (!storedConn && !legacyDirHandle) return await connectLocalCopy();
   const permission = storedConn
    ? await requestConnectionPermission(selectedConnection(storedConn))
    : await requestHandlePermission(legacyDirHandle!);
   if (!currentMedia(sequence)) return;
   if (permission === 'granted') await hydrateLocalHandle();
   else setUnavailable(permission === 'prompt' ? 'needs_permission' : 'denied');
  } catch (cause) {
   if (currentMedia(sequence)) error = (cause as Error).message || 'Could not renew permission.';
  }
 }

 async function retryReconnect(silent = false) {
  if (destroyed || reconnecting || document.hidden) return;
  reconnecting = true;
  clearTimeout(reconnectTimer);
  reconnectAttempt++;
  if (!silent) error = '';
  try {
   await hydrateLocalHandle(true);
  } finally {
   reconnecting = false;
  }
 }

 async function connectLocalCopy() {
  if (file.status === 'deleted') return;
  const sequence = ++mediaSequence;
  error = '';
  try {
   if (file.connectionId && connection?.kind === 'files') {
    const handles = await pickReadOnlyFiles();
    if (!currentMedia(sequence) || !handles.length) return;
    if (!pickedFilePaths(handles).has(file.relativePath)) throw new Error('Select the matching local file or original file group.');
    await saveConnectionHandle(organizationId, file.connectionId, {
     kind: 'files', label: connection.label || file.name, fileHandles: handles
    });
   } else {
    const dir = await pickReadOnlyDirectory();
    if (!currentMedia(sequence) || !dir) return;
    if (file.connectionId) await saveConnectionHandle(organizationId, file.connectionId, {
     kind: 'folder', label: connection?.label || dir.name, directoryHandle: dir
    });
    else await saveDirectoryHandle(organizationId, projectId, dir);
   }
   if (currentMedia(sequence)) await hydrateLocalHandle();
  } catch (cause) {
   if (!currentMedia(sequence) || (cause as Error).name === 'AbortError') return;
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
  if (!organizationId || !projectId || !userId) return;
  const sequence = ++queueRead;
  const items = await indexedDbFeedbackStorage.list(organizationId, projectId, userId);
  if (!destroyed && sequence === queueRead) pendingItems = items;
 }

 async function queueCreate(id: string, payload: Record<string, any>, lastError: string) {
  const queued: PendingCreateReport = {
   id,
   organizationId,
   userId,
   projectId,
   fileId: file._id,
   kind: 'create_report',
   payload: payload as PendingCreateReport['payload'],
   createdAt: new Date().toISOString(),
   status: 'pending',
   retryCount: 0,
   lastError
  };
  await withQueueLock(organizationId, projectId, userId, async () => {
   await indexedDbFeedbackStorage.put(queued);
  });
  await loadPendingQueue();
 }

 async function queueUpdate(reportId: string, values: Record<string, unknown>, lastError: string) {
  await withQueueLock(organizationId, projectId, userId, async () => {
   const targetReportId = resolveSyncedReportId(reportId);
   await indexedDbFeedbackStorage.put({
    id: createOfflineId('update'),
    organizationId,
    userId,
    projectId,
    fileId: reports.find((report) => report._id === reportId)?.revisionFileId ?? file._id,
    reportId: targetReportId,
    kind: 'update_report',
    payload: values,
    createdAt: new Date().toISOString(),
    status: 'pending',
    retryCount: 0,
    lastError
   });
  });
  await loadPendingQueue();
 }

 async function queueComment(reportId: string, payload: { body: string; replyToId?: string }, lastError?: string) {
  await withQueueLock(organizationId, projectId, userId, async () => {
   const targetReportId = resolveSyncedReportId(reportId);
   await indexedDbFeedbackStorage.put({
    id: createOfflineId('comment'),
    organizationId,
    userId,
    projectId,
    fileId: reports.find((report) => report._id === reportId)?.revisionFileId ?? file._id,
    reportId: targetReportId,
    kind: 'add_comment',
    payload,
    createdAt: new Date().toISOString(),
    status: 'pending',
    retryCount: 0,
    ...(lastError ? { lastError } : {})
   });
  });
  await loadPendingQueue();
 }

 async function retryPendingSync(includeFailed = false) {
  if (!organizationId || !projectId || !userId || syncingPending) return;
  const sequence = queueSequence;
  syncingPending = true;
  if (includeFailed) error = '';
  try {
   await loadPendingQueue();
   if (destroyed || sequence !== queueSequence || !pendingItems.length || !navigator.onLine) {
    if (!destroyed && sequence === queueSequence) error = '';
    return;
   }
   const outcome = await flushPendingFeedback(organizationId, projectId, userId, { includeFailed });
   if (destroyed || sequence !== queueSequence) return;
   await loadPendingQueue();
   if (destroyed || sequence !== queueSequence) return;
   error = '';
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
  } catch (cause) {
   if (!destroyed && sequence === queueSequence) error = (cause as Error).message;
  } finally {
   if (sequence === queueSequence) syncingPending = false;
  }
 }

 async function discardPending(item: PendingFeedbackItem) {
  if (syncingPending || item.userId !== userId || item.status !== 'failed') return;
  const sequence = queueSequence;
  if (!confirm('Discard this saved item and any queued replies or updates to it?')) return;
  syncingPending = true;
  error = '';
  try {
   await withQueueLock(organizationId, projectId, userId, async () => {
    const rows = await indexedDbFeedbackStorage.list(item.organizationId, item.projectId, item.userId);
    if (!rows.some(row => row.id === item.id && row.status === 'failed')) return;
    for (const row of rows) {
     if (row.kind !== 'create_report' && row.reportId === item.id) await indexedDbFeedbackStorage.remove(row.id);
    }
    await indexedDbFeedbackStorage.remove(item.id);
   });
   if (!destroyed && sequence === queueSequence) await loadPendingQueue();
  } catch (cause) {
   if (!destroyed && sequence === queueSequence) error = (cause as Error).message;
  } finally {
   if (sequence === queueSequence) syncingPending = false;
  }
 }

 function handleVisibilityChange() {
  if (document.hidden) clearTimeout(reconnectTimer);
  else if (localState === 'drive_disconnected') void retryReconnect(true);
 }

 function handleWindowOnline() {
  void retryPendingSync(false);
  if (localState === 'drive_disconnected') void retryReconnect(true);
 }

 onMount(() => {
  mounted = true;
  document.addEventListener('visibilitychange', handleVisibilityChange);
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
  if (mounted) document.removeEventListener('visibilitychange', handleVisibilityChange);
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
  if (event.defaultPrevented || (event.target as HTMLElement | null)?.closest('dialog')) return;
  if (event.key === 'Escape' && versionMenuOpen) {
   event.preventDefault();
   versionMenuOpen = false;
   versionButton?.focus();
  }
 }}
 onpointerdown={(event) => {
  if (versionMenuOpen && versionMenuEl && !versionMenuEl.contains(event.target as Node)) {
   versionMenuOpen = false;
  }
 }}
/>

{#key file._id}
<FileViewer
 bind:this={viewer}
 mode="workspace"
 {branding}
 {file}
 {mediaSource}
 user={data.user}
 account={userId && organizationId ? userId + ':' + organizationId : undefined}
 siteOwner={data.siteOwner}
 showBilling={data.showBilling}
 {breadcrumbs}
 {reports}
 history={data.history}
 proofId={proof?._id}
 {users}
 mentionable={data.mentionable || []}
 initialPinId={data.initialPinId || ''}
 bind:versionFilter
 {pendingItems}
 {syncingPending}
 externalError={error}
 onQueueCreate={queueCreate}
 onQueueUpdate={queueUpdate}
 onQueueComment={queueComment}
 onRetryPendingSync={retryPendingSync}
 onDiscardPending={discardPending}
 onPdfLoaded={(pageCount) => void syncFileMeta({ pageCount })}
 onImageLoaded={(width, height) => void syncFileMeta({ width, height })}
 onRetryMedia={() => void hydrateLocalHandle()}
>
 {#snippet headerMeta()}
  {#if proof}
   <ProofFileRevisions
    proofId={proof._id} {projectId} {organizationId}
    fileId={file._id} name={file.relativePath} history={data.history}
    canRevise={!data.user.guest && proof.status !== 'resolved'} canUpload={data.user.role === 'admin'}
   />
  {/if}
  {#if !data.history.length || revisionNumbers.length > 1}
  <div class="version-menu-wrap" bind:this={versionMenuEl}>
   <button
    type="button"
    bind:this={versionButton}
    class="version-pill-btn"
    class:filtered={versionFilter !== 'all'}
    aria-haspopup="menu"
    aria-expanded={versionMenuOpen}
    title="View changes to this local file and filter pins by version"
    onkeydown={event => {
     if (versionMenuOpen || event.key !== 'Escape') menuKey(event, versionButton, open => versionMenuOpen = open);
    }}
    onclick={() => {
     versionMenuOpen = !versionMenuOpen;
     if (versionMenuOpen) void focusMenuItem(versionButton);
    }}
   >
    <span>{data.history.length ? 'Local v' : 'v'}{versionFilter === 'all' ? file.currentRevision : versionFilter}</span>
    <svg class="version-chev" class:open={versionMenuOpen} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
   </button>

   {#if versionMenuOpen}
    <div class="version-dropdown" role="menu" aria-label="File versions" tabindex="-1"
     onkeydown={event => menuKey(event, versionButton, open => versionMenuOpen = open)}>
     <button
      type="button"
      role="menuitemradio" tabindex="-1"
      aria-checked={versionFilter === 'all'}
      class="version-option"
      class:active={versionFilter === 'all'}
      onclick={() => {
       versionFilter = 'all';
       versionMenuOpen = false;
       versionButton?.focus();
      }}
     >
      <div class="version-option-top">
       <strong>All versions</strong>
       <span class="muted">{localReports.length} {localReports.length === 1 ? 'pin' : 'pins'}</span>
      </div>
      <small class="muted">Show feedback from every version</small>
     </button>

     <div class="version-divider"></div>

     {#each revisionNumbers as revNum (revNum)}
      {@const revEntry = [...(file.revisions || [])].reverse().find((r) => r.revision === revNum)}
      {@const revPinCount = localReports.filter((r) => (r.fileFeedback?.revisionNumber ?? 1) === revNum).length}
      <button
       type="button"
       role="menuitemradio" tabindex="-1"
       aria-checked={versionFilter === String(revNum)}
       class="version-option"
       class:active={versionFilter === String(revNum)}
       onclick={() => {
        versionFilter = String(revNum);
        versionMenuOpen = false;
        versionButton?.focus();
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
  {/if}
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
    {#if file.status !== 'deleted'}
     <button type="button" class="secondary" onclick={connectLocalCopy}>Reconnect local copy</button>
    {/if}
   {:else}
    <h2>Browser does not support local folder access</h2>
    <p>{localReason}</p>
    <p>You can still review all existing feedback, comments, and revision history in the sidebar.</p>
   {/if}
  </section>
 {/snippet}
</FileViewer>
{/key}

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
 @media (max-width: 720px) {
  .version-dropdown { left: auto; right: 0; max-width: calc(100vw - 24px); }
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
