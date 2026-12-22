<script lang="ts">
 import { onDestroy, onMount, type Snippet } from 'svelte';
 import { useConfirmation } from '#lib/app/ConfirmationDialog.svelte';
 import { api } from '#lib/app/api.ts';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import ConnectionStatus, { type ConnLocalState } from './ConnectionStatus.svelte';
 import {
  fileViewerUrl,
  type FolderConnectionRecord,
  type ProjectFileRecord
 } from '#lib/file-feedback.ts';
 import {
  isFilePickerSupported,
  isFileSystemAccessSupported,
  loadConnectionHandle,
  pickReadOnlyDirectory,
  pickReadOnlyFiles,
  probeConnectionAccess,
  queryHandlePermission,
  removeConnectionHandle,
  requestConnectionPermission,
  requestHandlePermission,
  saveConnectionHandle,
  type StoredConnectionHandleRecord
 } from '#lib/files/handles-db.ts';
 import {
  observeDirectory,
  scanDirectory,
  scanFileHandles,
  type DirectoryWatcher,
  type FingerprintCache
 } from '#lib/files/scanner.ts';
 import { isTransientConnectivityError } from '#lib/files/offline-queue.ts';

 const ask = useConfirmation();

 export let organizationId: string;
 export let projectId: string;
 export let proofId: string;
 export let readOnly = false;
 export let connections: FolderConnectionRecord[] = [];
 export let files: ProjectFileRecord[] = [];
 export let issuesByTarget: Map<string, Record<string, any>[]>;
 export let revisions: Snippet<[string, string]>;
 export let pageFilter = '';
 export let onFilterFile: (fileId: string) => void;
 export let onRefresh: () => Promise<void>;

 type ConnectionRuntime = {
  state: ConnLocalState;
  stored: StoredConnectionHandleRecord | null;
  cache: FingerprintCache;
  watcher: DirectoryWatcher | null;
  scanning: boolean;
  rescanPending: boolean;
  watchSequence: number;
  scannedCount: number;
  currentPath: string;
  reason: string;
  controller: AbortController | null;
  reconnectTimer?: ReturnType<typeof setTimeout>;
  reconnectAttempt: number;
  reconnecting: boolean;
 };

 let mounted = false;
 let destroyed = false;
 let removing = new Set<string>();

 function active(key: string, rt: ConnectionRuntime) {
  return !destroyed && runtimes.get(key) === rt;
 }
 const pendingConnectionIds = new Set<string>();
 let runtimes = new Map<string, ConnectionRuntime>();
 let tickCount = 0;
 let adding = false;
 let error = '';

 function bump() {
  tickCount += 1;
 }

 function getRuntime(connId: string): ConnectionRuntime {
  let rt = runtimes.get(connId);
  if (!rt) {
   rt = {
    state: isFileSystemAccessSupported() ? 'disconnected' : 'unsupported',
    stored: null,
    cache: new Map(),
    watcher: null,
    scanning: false,
    rescanPending: false,
    watchSequence: 0,
    scannedCount: 0,
    currentPath: '',
    reason: '',
    controller: null,
    reconnecting: false,
    reconnectAttempt: 0
   };
   runtimes.set(connId, rt);
  }
  return rt;
 }

 function runtimeOf(connId: string, _tick: number): ConnectionRuntime | undefined {
  return runtimes.get(connId);
 }

 function stopRuntime(rt: ConnectionRuntime) {
  rt.watchSequence++;
  rt.watcher?.stop();
  rt.watcher = null;
  rt.controller?.abort();
  rt.controller = null;
  clearTimeout(rt.reconnectTimer);
  rt.reconnectTimer = undefined;
 }

 $: filesByConnection = (() => {
  const map = new Map<string, ProjectFileRecord[]>();
  for (const f of files) {
   const cid = f.connectionId || '__orphan__';
   const list = map.get(cid) ?? [];
   list.push(f);
   map.set(cid, list);
  }
  return map;
 })();

 $: orphanFiles = files.filter((f) => !f.connectionId || !connections.some((c) => c._id === f.connectionId));

 $: if (mounted && organizationId && connections) {
  void syncRuntimes(connections);
 }

 async function syncRuntimes(list: FolderConnectionRecord[]) {
  const ids = new Set(list.map((c) => c._id));
  for (const [id, rt] of runtimes.entries()) {
   if (!ids.has(id) && !pendingConnectionIds.has(id)) {
    stopRuntime(rt);
    runtimes.delete(id);
   }
  }
  for (const conn of list) {
   if (!runtimes.has(conn._id)) {
    getRuntime(conn._id);
    void hydrateConnection(conn);
   }
  }
  bump();
 }

 async function hydrateConnection(conn: FolderConnectionRecord) {
  const rt = getRuntime(conn._id);
  if (conn.kind === 'files' ? !isFilePickerSupported() : !isFileSystemAccessSupported()) {
   rt.state = 'unsupported';
   bump();
   return;
  }
  const stored = await loadConnectionHandle(organizationId, conn._id);
  if (!active(conn._id, rt)) return;
  rt.stored = stored;
  if (!stored) {
   rt.state = 'disconnected';
   bump();
   return;
  }
  const probe = await probeConnectionAccess(stored);
  if (!active(conn._id, rt) || rt.stored !== stored) return;
  if (!probe.ok) {
   if (probe.state === 'drive_disconnected') enterDriveDisconnected(conn, probe.reason);
   else {
    rt.state = probe.state;
    rt.reason = probe.reason || '';
    bump();
   }
   return;
  }
  rt.state = 'connected';
  rt.reason = '';
  bump();
  if (!conn.lastSyncedAt) await scanAndSync(conn, stored, { autoWatch: true });
  else await startWatching(conn, stored);
 }

 function enterDriveDisconnected(conn: FolderConnectionRecord, reason?: string) {
  const rt = getRuntime(conn._id);
  rt.watchSequence++;
  rt.watcher?.stop();
  rt.watcher = null;
  rt.state = 'drive_disconnected';
  rt.reason = reason || 'Drive is temporarily unreachable.';
  bump();
  clearTimeout(rt.reconnectTimer);
  if (document.hidden) return;
  const delays = [5000, 10000, 15000, 30000];
  const delay = delays[Math.min(rt.reconnectAttempt, delays.length - 1)];
  rt.reconnectTimer = setTimeout(() => {
   if (!active(conn._id, rt) || rt.state !== 'drive_disconnected') return;
   if (document.hidden) return;
   void retryReconnect(conn, true);
  }, delay);
 }

 async function retryReconnect(conn: FolderConnectionRecord, silent = false) {
  const rt = getRuntime(conn._id);
  if (rt.reconnecting || rt.scanning || document.hidden) return;
  rt.reconnecting = true;
  try {
   rt.reconnectAttempt += 1;
   if (!rt.stored) {
    rt.state = 'disconnected';
    bump();
    return;
   }
   const stored = rt.stored;
   const probe = await probeConnectionAccess(stored);
   if (!active(conn._id, rt) || rt.stored !== stored) return;
   if (!probe.ok) {
    if (probe.state === 'needs_permission' || probe.state === 'denied') {
     clearTimeout(rt.reconnectTimer);
     rt.state = probe.state;
     rt.reason = probe.reason || '';
     bump();
     return;
    }
    if (!silent) error = probe.reason || 'Drive is still unreachable.';
    enterDriveDisconnected(conn, probe.reason);
    return;
   }
   clearTimeout(rt.reconnectTimer);
   rt.reconnectAttempt = 0;
   rt.state = 'connected';
   rt.reason = '';
   bump();
   await scanAndSync(conn, rt.stored, { autoWatch: true });
  } finally {
   rt.reconnecting = false;
  }
 }

 async function startWatching(conn: FolderConnectionRecord, stored: StoredConnectionHandleRecord) {
  const rt = getRuntime(conn._id);
  rt.watchSequence++;
  rt.watcher?.stop();
  rt.watcher = null;
  if (stored.kind !== 'folder' || !stored.directoryHandle) return;
  const watchSequence = rt.watchSequence;
  const obs = await observeDirectory(
   stored.directoryHandle,
   () => {
    if (!active(conn._id, rt) || watchSequence !== rt.watchSequence) return;
    if (rt.scanning) rt.rescanPending = true;
    else if (rt.state === 'connected') {
     void scanAndSync(conn, stored, { autoWatch: false });
    }
   },
   1200,
   () => {
    if (!active(conn._id, rt) || watchSequence !== rt.watchSequence) return;
    enterDriveDisconnected(conn, 'Filesystem watch interrupted — drive may be disconnected.');
   }
  );
  if (!active(conn._id, rt) || watchSequence !== rt.watchSequence) {
   obs.stop();
   return;
  }
  rt.watcher = obs;
 }

 async function scanAndSync(
  conn: FolderConnectionRecord,
  stored: StoredConnectionHandleRecord,
  options: { autoWatch?: boolean } = {}
 ) {
  const rt = getRuntime(conn._id);
  if (rt.scanning) return;
  const owner = organizationId;
  const targetProof = proofId;
  rt.scanning = true;
  rt.scannedCount = 0;
  rt.currentPath = '';
  rt.controller?.abort();
  const controller = new AbortController();
  rt.controller = controller;
  error = '';
  bump();

  try {
   const scanResult = stored.kind === 'folder' && stored.directoryHandle
    ? await scanDirectory(stored.directoryHandle, {
       cache: rt.cache,
       signal: controller.signal,
       onProgress: ({ scannedCount, currentPath }) => {
        if (!active(conn._id, rt) || controller.signal.aborted) return;
        rt.scannedCount = scannedCount;
        rt.currentPath = currentPath;
        bump();
       }
      })
    : await scanFileHandles(stored.fileHandles || [], conn.label, {
       cache: rt.cache,
       signal: controller.signal,
       onProgress: ({ scannedCount, currentPath }) => {
        if (!active(conn._id, rt) || controller.signal.aborted) return;
        rt.scannedCount = scannedCount;
        rt.currentPath = currentPath;
        bump();
       }
      });

   if (!active(conn._id, rt) || owner !== organizationId || targetProof !== proofId) return;
   if (controller.signal.aborted) {
    if (rt.state === 'connecting') rt.state = 'connected';
    return;
   }

   if (scanResult.rootInaccessible) {
    if (scanResult.errorKind === 'permission_denied') {
     rt.state = 'needs_permission';
     rt.reason = scanResult.errorMessage || 'Read permission is needed.';
    } else {
     enterDriveDisconnected(conn, scanResult.errorMessage);
    }
    return;
   }

   rt.state = 'connected';
   rt.reason = '';
   bump();

   const partial = !scanResult.complete || scanResult.directoryErrors > 0 || scanResult.fileErrors > 0;
   try {
    pendingConnectionIds.delete(conn._id);
    await api(`folder-connections/${encodeURIComponent(conn._id)}/sync`, 'POST', {
     rootLabel: conn.label,
     partial,
     entries: scanResult.entries.map((entry) => ({
      relativePath: entry.relativePath,
      size: entry.size,
      lastModified: entry.lastModified,
      mimeType: entry.mimeType,
      fingerprint: entry.fingerprint
     }))
    });
    if (!active(conn._id, rt)) return;
    await onRefresh();
    if (!active(conn._id, rt)) return;
   } catch (syncErr) {
    if (!active(conn._id, rt)) return;
    if (!isTransientConnectivityError(syncErr)) {
     error = (syncErr as Error).message || 'Could not sync scanned files.';
    }
   }

   if (options.autoWatch && rt.state === 'connected') {
    await startWatching(conn, stored);
   }
  } catch (cause) {
   if (!active(conn._id, rt)) return;
   const errObj = cause as { name?: string; message?: string };
   if (errObj?.name === 'NotAllowedError') {
    rt.state = 'needs_permission';
    rt.reason = 'Read permission is required.';
   } else {
    error = errObj?.message || 'Could not scan files.';
   }
  } finally {
   if (rt.state === 'connecting') rt.state = rt.stored ? 'connected' : 'disconnected';
   rt.scanning = false;
   rt.currentPath = '';
   rt.controller = null;
   if (active(conn._id, rt)) {
    bump();
    if (rt.rescanPending && rt.state === 'connected' && !controller.signal.aborted) {
     void scanAndSync(conn, stored);
    }
    rt.rescanPending = false;
   }
  }
 }

 // Once the sync POST starts, its outcome may be unknown even if we navigate away.
 async function discardPendingConnection(id: string, owner: string) {
  if (!pendingConnectionIds.delete(id)) return;
  const rt = runtimes.get(id);
  if (rt) stopRuntime(rt);
  runtimes.delete(id);
  await removeConnectionHandle(owner, id);
  await api('folder-connections/' + encodeURIComponent(id), 'DELETE', {}).catch(() => {});
  if (!destroyed && organizationId === owner) await onRefresh().catch(() => {});
 }

 export async function connectFolder(existingConn?: FolderConnectionRecord) {
  if (adding || readOnly || destroyed) return;
  const targetProof = proofId;
  const owner = organizationId;
  let createdId: string | undefined;
  const existingRuntime = existingConn && runtimes.get(existingConn._id);
  const stale = () => destroyed || owner !== organizationId || targetProof !== proofId || (existingConn && (!existingRuntime || !active(existingConn._id, existingRuntime)));
  error = '';
  if (!isFileSystemAccessSupported()) {
   error = 'Connecting local folders requires Chrome, Edge, or another Chromium browser.';
   return;
  }
  let dirHandle;
  try {
   dirHandle = await pickReadOnlyDirectory();
  } catch (cause) {
   if ((cause as { name?: string })?.name === 'AbortError') return;
   error = (cause as Error).message || 'Could not open folder picker.';
   return;
  }
  if (stale() || !dirHandle) return;

  adding = true;
  try {
   const label = (dirHandle.name || 'Connected folder').replace(/[\\/]/g, '_').slice(0, 120);
   const conn: FolderConnectionRecord = existingConn
    ? existingConn
    : await api('folder-connections', 'POST', { projectId, proofId, label, kind: 'folder' });
   if (!existingConn) {
    createdId = conn._id;
    pendingConnectionIds.add(createdId);
   }
   if (stale()) return;
   const rt = getRuntime(conn._id);
   const stored = await saveConnectionHandle(organizationId, conn._id, {
    kind: 'folder',
    label: conn.label,
    directoryHandle: dirHandle
   });
   if (stale() || !active(conn._id, rt)) return;
   rt.stored = stored;
   rt.state = 'connecting';
   bump();

   const perm = await queryHandlePermission(dirHandle);
   if (stale() || !active(conn._id, rt)) return;
   const granted = perm === 'granted' ? 'granted' : await requestHandlePermission(dirHandle);
   if (stale() || !active(conn._id, rt)) return;
   if (granted !== 'granted') {
    rt.state = granted === 'prompt' ? 'needs_permission' : 'denied';
    bump();
    await onRefresh();
    if (!stale() && active(conn._id, rt)) pendingConnectionIds.delete(conn._id);
    return;
   }
   await onRefresh();
   if (stale() || !active(conn._id, rt)) return;
   await scanAndSync(conn, stored, { autoWatch: true });
  } catch (cause) {
   if (stale()) return;
   error = (cause as Error).message || 'Could not connect folder.';
  } finally {
   if (createdId) await discardPendingConnection(createdId, owner);
   adding = false;
  }
 }

 export async function connectFiles(existingConn?: FolderConnectionRecord) {
  if (adding || readOnly || destroyed) return;
  const targetProof = proofId;
  const owner = organizationId;
  let createdId: string | undefined;
  const existingRuntime = existingConn && runtimes.get(existingConn._id);
  const stale = () => destroyed || owner !== organizationId || targetProof !== proofId || (existingConn && (!existingRuntime || !active(existingConn._id, existingRuntime)));
  error = '';
  if (!isFilePickerSupported()) {
   error = 'Connecting local files requires Chrome, Edge, or another Chromium browser.';
   return;
  }
  let handles: FileSystemFileHandle[];
  try {
   handles = await pickReadOnlyFiles();
  } catch (cause) {
   if ((cause as { name?: string })?.name === 'AbortError') return;
   error = (cause as Error).message || 'Could not open file picker.';
   return;
  }
  if (stale() || !handles.length) return;

  adding = true;
  try {
   const first = (handles[0].name || 'Local file').replace(/[\\/]/g, '_');
   const label = (handles.length === 1 ? first : `${first} (+${handles.length - 1} more)`).slice(0, 120);
   const conn: FolderConnectionRecord = existingConn
    ? existingConn
    : await api('folder-connections', 'POST', { projectId, proofId, label, kind: 'files' });
   if (!existingConn) {
    createdId = conn._id;
    pendingConnectionIds.add(createdId);
   }
   if (stale()) return;
   const rt = getRuntime(conn._id);
   const stored = await saveConnectionHandle(organizationId, conn._id, {
    kind: 'files',
    label: conn.label,
    fileHandles: handles
   });
   if (stale() || !active(conn._id, rt)) return;
   rt.stored = stored;
   rt.state = 'connecting';
   bump();

   const perm = await queryHandlePermission(handles[0]);
   if (stale() || !active(conn._id, rt)) return;
   const granted = perm === 'granted' ? 'granted' : await requestConnectionPermission(stored);
   if (stale() || !active(conn._id, rt)) return;
   if (granted !== 'granted') {
    rt.state = granted === 'prompt' ? 'needs_permission' : 'denied';
    bump();
    await onRefresh();
    if (!stale() && active(conn._id, rt)) pendingConnectionIds.delete(conn._id);
    return;
   }
   await onRefresh();
   if (stale() || !active(conn._id, rt)) return;
   await scanAndSync(conn, stored, { autoWatch: false });
  } catch (cause) {
   if (stale()) return;
   error = (cause as Error).message || 'Could not connect files.';
  } finally {
   if (createdId) await discardPendingConnection(createdId, owner);
   adding = false;
  }
 }

 async function grantAccess(conn: FolderConnectionRecord) {
  const rt = getRuntime(conn._id);
  if (!rt.stored) {
   if (conn.kind === 'files') await connectFiles(conn);
   else await connectFolder(conn);
   return;
  }
  const perm = await requestConnectionPermission(rt.stored);
  if (!active(conn._id, rt)) return;
  if (perm === 'granted') {
   await scanAndSync(conn, rt.stored, { autoWatch: true });
  } else {
   rt.state = perm === 'prompt' ? 'needs_permission' : 'denied';
   bump();
  }
 }

 async function removeConnection(conn: FolderConnectionRecord) {
  const key = conn._id;
  const rt = runtimes.get(key);
  if (!rt || destroyed || removing.has(key) || readOnly) return;
  removing = new Set(removing).add(key);
  try {
   const ok = await ask({
    title: `Remove "${conn.label}" from this proof?`,
    message: 'Original files are never modified. Any files that already have feedback pins stay archived.',
    label: 'Remove'
   });
   if (!ok || !active(conn._id, rt)) return;
   error = '';
   const owner = organizationId;
   await api(`folder-connections/${encodeURIComponent(key)}`, 'DELETE', {});
   if (active(key, rt)) {
    stopRuntime(rt);
    runtimes.delete(key);
   }
   await removeConnectionHandle(owner, key);
   if (destroyed || owner !== organizationId) return;
   await onRefresh();
   if (!destroyed) bump();
  } catch (cause) {
   if (!destroyed) error = (cause as Error).message || 'Could not remove connection.';
  } finally {
   removing.delete(key);
   removing = new Set(removing);
  }
 }

 function cancelScan(connId: string) {
  const rt = runtimes.get(connId);
  rt?.controller?.abort();
 }

 function handleVisibilityChange() {
  if (document.hidden) {
   for (const rt of runtimes.values()) clearTimeout(rt.reconnectTimer);
   return;
  }
  for (const conn of connections) {
   if (runtimes.get(conn._id)?.state === 'drive_disconnected') void retryReconnect(conn, true);
  }
 }

 onMount(() => {
  mounted = true;
  document.addEventListener('visibilitychange', handleVisibilityChange);
  if (organizationId && connections.length) {
   void syncRuntimes(connections);
  }
 });

 onDestroy(() => {
  destroyed = true;
  if (mounted) document.removeEventListener('visibilitychange', handleVisibilityChange);
  for (const rt of runtimes.values()) stopRuntime(rt);
  runtimes.clear();
 });
</script>

<FormMessages {error} />

{#if connections.length || orphanFiles.length}
 <div class="connected-groups" id="connected-files">
  {#each connections as conn (conn._id)}
   {@const rt = runtimeOf(conn._id, tickCount)}
   {@const state = rt?.state ?? 'disconnected'}
   {@const connFiles = filesByConnection.get(conn._id) || []}
   {@const showGroupHeader = conn.kind === 'folder' || connFiles.length !== 1 || rt?.scanning || state !== 'connected'}

   <div class="connected-group">
    {#if showGroupHeader}
     <div class="conn-row">
      <div class="conn-label">
       {#if rt?.scanning}
        <span class="scan-spinner" aria-hidden="true"></span>
       {:else}
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
       {/if}
       <span class="conn-name">{conn.label}</span>
       {#if rt?.scanning}
        <span class="scan-text" role="status">
         Scanning{rt.scannedCount ? ` (${rt.scannedCount} ${rt.scannedCount === 1 ? 'file' : 'files'})` : '…'}
        </span>
       {:else}
        <ConnectionStatus {state} />
       {/if}
      </div>

      <div class="conn-actions">
       {#if rt?.scanning}
        <button type="button" class="link-btn" onclick={() => cancelScan(conn._id)}>Cancel</button>
       {:else if state === 'connected' && rt?.stored}
        <button type="button" class="link-btn" onclick={() => void scanAndSync(conn, rt.stored!, { autoWatch: true })}>Rescan</button>
       {:else if state === 'drive_disconnected'}
        <button type="button" class="link-btn" onclick={() => void retryReconnect(conn, false)}>Retry</button>
       {:else if state === 'needs_permission' || state === 'denied'}
        <button type="button" class="link-btn" onclick={() => void grantAccess(conn)}>Grant access</button>
       {:else if state === 'disconnected'}
        <button type="button" class="link-btn" onclick={() => void (conn.kind === 'files' ? connectFiles(conn) : connectFolder(conn))}>Connect local copy</button>
       {/if}
       {#if !readOnly}
        <button
         type="button"
         class="page-remove-btn"
         aria-label={'Remove ' + conn.label}
         title="Remove connection from proof"
         disabled={removing.has(conn._id)} onclick={() => void removeConnection(conn)}
        >
         ×
        </button>
       {/if}
      </div>
     </div>
    {/if}

    {#if connFiles.length}
     <ul class="page-list connected-file-list" class:nested={showGroupHeader}>
      {#each connFiles as file (file._id)}
       {@const filterKey = 'file:' + file._id}
       {@const activeFilter = pageFilter === filterKey}
       {@const count = (issuesByTarget.get(filterKey) ?? []).filter((i) => i.status !== 'resolved').length}
       <li class:filtered={activeFilter} class:deleted-file={file.status === 'deleted'}>
        <a class="page-target" href={fileViewerUrl(file._id)}>
         {#if file.mediaKind === 'image'}
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
         {:else}
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>
         {/if}
         <span>{file.relativePath}</span>
         {#if file.currentRevision > 1}
          <span class="file-tag">v{file.currentRevision}</span>
         {/if}
         {#if file.status === 'deleted'}
          <span class="file-tag deleted">Removed</span>
         {/if}
        </a>
        <div class="page-row-actions">
         {@render revisions(file._id, file.relativePath)}
         <button
          type="button"
          class="page-count-btn"
          class:active={activeFilter}
          onclick={() => onFilterFile(activeFilter ? '' : filterKey)}
         >
          {count} open {count === 1 ? 'issue' : 'issues'}
         </button>
         {#if !showGroupHeader && !readOnly}
          <button
           type="button"
           class="page-remove-btn"
           aria-label={'Remove ' + file.name}
           title="Remove from proof"
           disabled={removing.has(conn._id)} onclick={() => void removeConnection(conn)}
          >
           ×
          </button>
         {/if}
        </div>
       </li>
      {/each}
     </ul>
    {/if}
   </div>
  {/each}

  {#if orphanFiles.length}
   <ul class="page-list connected-file-list">
    {#each orphanFiles as file (file._id)}
     {@const filterKey = 'file:' + file._id}
     {@const activeFilter = pageFilter === filterKey}
     {@const count = (issuesByTarget.get(filterKey) ?? []).filter((i) => i.status !== 'resolved').length}
     <li class:filtered={activeFilter} class:deleted-file={file.status === 'deleted'}>
      <a class="page-target" href={fileViewerUrl(file._id)}>
       <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>
       <span>{file.relativePath}</span>
       {#if file.status === 'deleted'}<span class="file-tag deleted">Archived</span>{/if}
      </a>
      <div class="page-row-actions">
       {@render revisions(file._id, file.relativePath)}
       <button
        type="button"
        class="page-count-btn"
        class:active={activeFilter}
        onclick={() => onFilterFile(activeFilter ? '' : filterKey)}
       >
        {count} open {count === 1 ? 'issue' : 'issues'}
       </button>
      </div>
     </li>
    {/each}
   </ul>
  {/if}
 </div>
{/if}

<style>
 .connected-groups {
  display: grid;
  gap: 8px;
  margin-top: 8px;
 }
 .connected-group {
  display: grid;
  gap: 6px;
 }
 .conn-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 10px;
  border-radius: var(--fn-radius);
  background: var(--fn-canvas);
  border: 1px solid var(--fn-border);
  font-size: 13px;
 }
 .conn-label {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--fn-ink);
 }
 .conn-label svg {
  flex: none;
  color: var(--fn-muted);
 }
 .conn-name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
 }
 .scan-spinner {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  border: 2px solid color-mix(in srgb, var(--fn-accent) 25%, transparent);
  border-top-color: var(--fn-accent);
  animation: spin 0.75s linear infinite;
  flex: none;
 }
 @keyframes spin {
  to {
   transform: rotate(360deg);
  }
 }
 .scan-text {
  font-size: 12px;
  color: var(--fn-accent-ink);
  white-space: nowrap;
 }
 .conn-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
 }
 .connected-file-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
 }
 .connected-file-list.nested {
  padding-left: 16px;
 }
 .connected-file-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--fn-border);
  border-radius: var(--fn-radius);
  background: var(--fn-surface);
 }
 .connected-file-list li.filtered {
  border-color: var(--fn-accent);
  background: var(--fn-soft);
 }
 .connected-file-list li.deleted-file {
  opacity: 0.7;
 }
 .connected-file-list .page-target {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--fn-ink);
  text-decoration: none;
  font-size: 14px;
 }
 .connected-file-list .page-target:hover {
  color: var(--fn-accent-ink);
  text-decoration: underline;
 }
 .connected-file-list .page-target svg {
  flex: none;
  color: var(--fn-muted);
 }
 .connected-file-list .page-target span:first-of-type {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
 }
 .file-tag {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--fn-soft);
  color: var(--fn-muted);
  flex: none;
 }
 .file-tag.deleted {
  background: color-mix(in srgb, #dc2626 14%, transparent);
  color: #b91c1c;
 }
 .page-row-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
 }
 .page-count-btn {
  padding: 4px 9px;
  font-size: 12px;
  border: 1px solid var(--fn-border);
  border-radius: var(--fn-radius);
  background: var(--fn-canvas);
  color: var(--fn-body);
  cursor: pointer;
 }
 .page-count-btn.active {
  border-color: var(--fn-accent);
  background: var(--fn-accent);
  color: var(--fn-accent-contrast, #fff);
 }
 .page-remove-btn {
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--fn-radius);
  background: transparent;
  color: var(--fn-muted);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
 }
 .page-remove-btn:hover {
  border-color: var(--fn-border);
  color: var(--fn-error-ink);
 }
 @media (max-width: 620px) {
  .connected-file-list li, .conn-row { flex-wrap: wrap; gap: 6px; }
  .page-row-actions, .conn-actions { margin-left: auto; }
 }
</style>
