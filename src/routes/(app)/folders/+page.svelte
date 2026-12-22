<script lang="ts">
 import { onDestroy, onMount } from 'svelte';
 import { invalidate } from '$app/navigation';
 import { useConfirmation } from '#lib/app/ConfirmationDialog.svelte';
 import { api } from '#lib/app/api.ts';
 import EmptyState from '#lib/app/EmptyState.svelte';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import FileThumbnail from '#lib/files/components/FileThumbnail.svelte';
 import {
  fileViewerUrl,
  formatFileSize,
  type FolderConnectionRecord,
  type ProjectFileRecord,
  type SyncSummary
 } from '#lib/file-feedback.ts';
 import {
  isFilePickerSupported,
  isFileSystemAccessSupported,
  loadConnectionHandle,
  loadDirectoryHandle,
  pickReadOnlyDirectory,
  pickReadOnlyFiles,
  probeConnectionAccess,
  probeDirectoryAccess,
  resolveFileFromDirectory,
  removeConnectionHandle,
  removeDirectoryHandle,
  requestConnectionPermission,
  requestHandlePermission,
  saveConnectionHandle,
  saveDirectoryHandle,
  type ReadableDirectoryHandle,
  type StoredConnectionHandleRecord
 } from '#lib/files/handles-db.ts';
 import {
  observeDirectory,
  pickedFilePaths,
  scanDirectory,
  scanFileHandles,
  type DirectoryWatcher,
  type FingerprintCache
 } from '#lib/files/scanner.ts';
 import { isTransientConnectivityError } from '#lib/files/offline-queue.ts';
 import { LocalThumbnailCache } from '#lib/files/thumbnails.ts';

 const ask = useConfirmation();

 export let data;

 type ConnLocalState =
  | 'unsupported'
  | 'disconnected'
  | 'connecting'
  | 'drive_disconnected'
  | 'needs_permission'
  | 'denied'
  | 'connected';

 type SourceSummary = {
  key: string;
  isLegacy: boolean;
  connectionId: string | null;
  projectId: string;
  projectName: string;
  proofId: string | null;
  proofTitle: string | null;
  proofNumber: number | null;
  label: string;
  kind: 'folder' | 'files';
  activeFileCount: number;
  deletedFileCount: number;
  openFeedbackCount: number;
  totalFeedbackCount: number;
  lastSyncedAt?: string | null;
 };

 type ConnectionRuntime = {
  state: ConnLocalState;
  stored: StoredConnectionHandleRecord | null;
  legacyHandle: ReadableDirectoryHandle | null;
  handlesByPath: Map<string, FileSystemFileHandle>;
  handlesByFingerprint: Map<string, FileSystemFileHandle>;
  cache: FingerprintCache;
  watcher: DirectoryWatcher | null;
  watchMode: 'observer' | 'manual';
  scanning: boolean;
  rescanPending: boolean;
  watchSequence: number;
  reason: string;
  controller: AbortController | null;
  reconnectTimer?: ReturnType<typeof setTimeout>;
  reconnectAttempt: number;
  reconnecting: boolean;
 };

 const PAGE_SIZE = 12;

 let mounted = false;
 let destroyed = false;
 let removing = new Set<string>();

 function active(key: string, rt: ConnectionRuntime) {
  return !destroyed && runtimes.get(key) === rt;
 }
 const pendingConnectionIds = new Set<string>();
 let runtimes = new Map<string, ConnectionRuntime>();
 let runtimeTick = 0;
 let notice = '';
 let error = '';
 let addingConnection = false;

 // Gallery-style navigation state (sidebar rail + search + pagination — no filters/grid toggle)
 type NavView = 'all' | 'pinned' | 'removed' | 'source';
 let navView: NavView = data.initialConnectionId ? 'source' : 'all';
 let selectedSourceKey = data.initialConnectionId || '';
 let searchQuery = '';
 let pageIndex = 0;

 // Dialog state
 type DialogKind = '' | 'connect' | 'manage' | 'mobile_rail';
 let dialog: DialogKind = '';
 let connectProjectId = data.initialProjectId || data.projects?.[0]?._id || '';
 let connectProofId = data.initialProofId || '';

 const thumbnails = new LocalThumbnailCache();

 function bump() {
  runtimeTick += 1;
 }

 $: organizationId = data.organization?.id || '';
 $: projects = (data.projects || []) as Record<string, any>[];
 $: proofsList = (data.proofs || []) as Record<string, any>[];
 $: connections = (data.connections || []) as FolderConnectionRecord[];
 $: allFiles = (data.files || []) as ProjectFileRecord[];

 $: routeSelection = JSON.stringify([data.initialProjectId, data.initialProofId, data.initialConnectionId]);
 $: syncRouteSelection(routeSelection);
 function syncRouteSelection(_route: string) {
  selectedSourceKey = data.initialConnectionId || '';
  navView = selectedSourceKey ? 'source' : 'all';
  pageIndex = 0;
  connectProjectId = data.initialProjectId || data.projects?.[0]?._id || '';
  connectProofId = data.initialProofId || '';
 }
 $: if (!projects.some(project => project._id === connectProjectId)) connectProjectId = projects[0]?._id || '';
 $: canConnect = mounted && !data.user.guest && (isFileSystemAccessSupported() || isFilePickerSupported());
 $: proofsForConnectProject = proofsList.filter(
  (p) => p.projectId === connectProjectId && p.status !== 'resolved'
 );
 $: if (connectProofId && !proofsForConnectProject.some((p) => p._id === connectProofId)) {
  connectProofId = '';
 }

 $: sources = buildSources(connections, allFiles, projects);

 function buildSources(
  conns: FolderConnectionRecord[],
  filesList: ProjectFileRecord[],
  projectsList: Record<string, any>[]
 ): SourceSummary[] {
  const list: SourceSummary[] = conns.map((c) => ({
   key: c._id,
   isLegacy: false,
   connectionId: c._id,
   projectId: c.projectId,
   projectName: c.projectName || projectsList.find((p) => p._id === c.projectId)?.name || 'Project',
   proofId: c.proofId ?? null,
   proofTitle: c.proofTitle ?? null,
   proofNumber: c.proofNumber ?? null,
   label: c.label,
   kind: c.kind === 'files' ? 'files' : 'folder',
   activeFileCount: c.activeFileCount ?? c.fileCount ?? 0,
   deletedFileCount: c.deletedFileCount ?? 0,
   openFeedbackCount: c.openFeedbackCount ?? 0,
   totalFeedbackCount: c.totalFeedbackCount ?? 0,
   lastSyncedAt: c.lastSyncedAt ?? null
  }));

  const legacyByProject = new Map<string, ProjectFileRecord[]>();
  for (const f of filesList) {
   if (!f.connectionId && !f.proofId && !f.connectionDeleted) {
    const arr = legacyByProject.get(f.projectId) ?? [];
    arr.push(f);
    legacyByProject.set(f.projectId, arr);
   }
  }
  for (const [projId, projFiles] of legacyByProject.entries()) {
   const proj = projectsList.find((p) => p._id === projId);
   let active = 0;
   let deleted = 0;
   let open = 0;
   let total = 0;
   for (const f of projFiles) {
    if (f.status === 'deleted') deleted++;
    else active++;
    open += f.openFeedbackCount ?? 0;
    total += f.totalFeedbackCount ?? 0;
   }
   list.push({
    key: `legacy:${projId}`,
    isLegacy: true,
    connectionId: null,
    projectId: projId,
    projectName: proj?.name || projFiles[0]?.projectName || 'Project',
    proofId: null,
    proofTitle: null,
    proofNumber: null,
    label: proj?.folderMeta?.rootLabel || `${proj?.name || 'Project'} folder`,
    kind: 'folder',
    activeFileCount: active,
    deletedFileCount: deleted,
    openFeedbackCount: open,
    totalFeedbackCount: total,
    lastSyncedAt: proj?.folderMeta?.lastSyncedAt ?? null
   });
  }
  return list;
 }

 function sourceKeyForFile(file: ProjectFileRecord): string {
  if (file.connectionId) return file.connectionId;
  if (file.proofId || file.connectionDeleted) return '';
  return `legacy:${file.projectId}`;
 }

 $: activeCount = allFiles.filter((f) => f.status !== 'deleted').length;
 $: pinnedCount = allFiles.filter((f) => f.status !== 'deleted' && (f.openFeedbackCount ?? 0) > 0).length;
 $: removedCount = allFiles.filter((f) => f.status === 'deleted').length;
 $: if (navView === 'source' && selectedSourceKey && !sources.some((s) => s.key === selectedSourceKey)) {
  navView = 'all';
  selectedSourceKey = '';
 }
 $: selectedSource = selectedSourceKey ? (sources.find((s) => s.key === selectedSourceKey) ?? null) : null;

 $: panelTitle =
  navView === 'source' && selectedSource
   ? selectedSource.label
   : navView === 'pinned'
     ? 'With open pins'
     : navView === 'removed'
       ? 'Removed'
       : 'All files';

 $: visibleFiles = allFiles.filter((file) => {
  if (navView === 'removed') {
   if (file.status !== 'deleted') return false;
  } else {
   if (file.status === 'deleted') return false;
  }
  if (navView === 'pinned' && (file.openFeedbackCount ?? 0) <= 0) return false;
  if (navView === 'source' && selectedSourceKey && sourceKeyForFile(file) !== selectedSourceKey) return false;

  if (searchQuery.trim()) {
   const q = searchQuery.trim().toLowerCase();
   const hay = [
    file.name,
    file.relativePath,
    file.connectionLabel,
    file.proofTitle,
    file.proofNumber ? `#${file.proofNumber}` : '',
    file.projectName
   ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
   if (!hay.includes(q)) return false;
  }
  return true;
 });

 $: totalPages = Math.max(1, Math.ceil(visibleFiles.length / PAGE_SIZE));
 $: if (pageIndex >= totalPages) pageIndex = Math.max(0, totalPages - 1);
 $: pagedFiles = visibleFiles.slice(pageIndex * PAGE_SIZE, (pageIndex + 1) * PAGE_SIZE);

 $: if (mounted && organizationId && sources) {
  void syncRuntimesWithSources(sources);
 }

 function selectView(view: NavView, sourceKey = '') {
  if (view === 'source' && navView === 'source' && selectedSourceKey === sourceKey) {
   navView = 'all';
   selectedSourceKey = '';
  } else {
   navView = view;
   selectedSourceKey = view === 'source' ? sourceKey : '';
  }
  pageIndex = 0;
  if (dialog === 'mobile_rail') dialog = '';
 }

 function ensureRuntime(key: string): ConnectionRuntime {
  let rt = runtimes.get(key);
  if (!rt) {
   rt = {
    state: isFileSystemAccessSupported() ? 'disconnected' : 'unsupported',
    stored: null,
    legacyHandle: null,
    handlesByPath: new Map(),
    handlesByFingerprint: new Map(),
    cache: new Map(),
    watcher: null,
    watchMode: 'manual',
    scanning: false,
    rescanPending: false,
    watchSequence: 0,
    reason: '',
    controller: null,
    reconnecting: false,
    reconnectAttempt: 0
   };
   runtimes.set(key, rt);
  }
  return rt;
 }

 function stopRuntime(rt: ConnectionRuntime) {
  rt.watchSequence++;
  rt.watcher?.stop();
  rt.watcher = null;
  rt.watchMode = 'manual';
  rt.controller?.abort();
  rt.controller = null;
  clearTimeout(rt.reconnectTimer);
  rt.reconnectTimer = undefined;
 }

 async function syncRuntimesWithSources(list: SourceSummary[]) {
  const validKeys = new Set(list.map((s) => s.key));
  for (const [key, rt] of runtimes.entries()) {
   if (!validKeys.has(key) && !pendingConnectionIds.has(key)) {
    stopRuntime(rt);
    runtimes.delete(key);
   }
  }
  for (const src of list) {
   if (!runtimes.has(src.key)) {
    ensureRuntime(src.key);
    void hydrateSource(src);
   }
  }
  bump();
 }

 async function hydrateSource(src: SourceSummary) {
  const rt = ensureRuntime(src.key);
  if (src.kind === 'files' ? !isFilePickerSupported() : !isFileSystemAccessSupported()) {
   rt.state = 'unsupported';
   bump();
   return;
  }

  if (src.isLegacy) {
   const stored = await loadDirectoryHandle(organizationId, src.projectId);
   if (!active(src.key, rt)) return;
   rt.legacyHandle = stored?.handle ?? null;
  } else {
   const stored = await loadConnectionHandle(organizationId, src.key);
   if (!active(src.key, rt)) return;
   rt.stored = stored;
  }
  if (!rt.legacyHandle && !rt.stored) {
   rt.state = 'disconnected';
   bump();
   return;
  }
  await retryReconnect(src, { silent: true, initial: true });
 }

 function enterDriveDisconnected(src: SourceSummary, reason?: string) {
  const rt = ensureRuntime(src.key);
  rt.watchSequence++;
  rt.watcher?.stop();
  rt.watcher = null;
  rt.watchMode = 'manual';
  rt.state = 'drive_disconnected';
  rt.reason = reason || 'The connected folder or drive is currently unreachable.';
  bump();
  scheduleReconnect(src);
 }

 function scheduleReconnect(src: SourceSummary) {
  const rt = ensureRuntime(src.key);
  clearTimeout(rt.reconnectTimer);
  if (document.hidden) return;
  const delays = [5000, 10000, 15000, 30000];
  const delay = delays[Math.min(rt.reconnectAttempt, delays.length - 1)];
  rt.reconnectTimer = setTimeout(() => {
   if (!active(src.key, rt) || rt.state !== 'drive_disconnected') return;
   if (document.hidden) return;
   void retryReconnect(src, { silent: true });
  }, delay);
 }

 async function retryReconnect(src: SourceSummary, options: { silent?: boolean; initial?: boolean } = {}) {
  const rt = ensureRuntime(src.key);
  if (rt.reconnecting || rt.scanning || (!options.initial && document.hidden)) return;
  rt.reconnecting = true;
  try {
   rt.reconnectAttempt += 1;
   const { legacyHandle, stored } = rt;
   const probe = src.isLegacy
    ? (rt.legacyHandle ? await probeDirectoryAccess(rt.legacyHandle) : { ok: false as const, state: 'drive_disconnected' as const, reason: 'No local folder saved.' })
    : (rt.stored ? await probeConnectionAccess(rt.stored) : { ok: false as const, state: 'drive_disconnected' as const, reason: 'No local handle saved.' });

   if (!active(src.key, rt) || rt.stored !== stored || rt.legacyHandle !== legacyHandle) return;
   if (!probe.ok) {
    const reason = probe.reason || 'The connected drive is currently unreachable.';
    if (probe.state === 'needs_permission' || probe.state === 'denied') {
     clearTimeout(rt.reconnectTimer);
     rt.state = probe.state;
     rt.reason = probe.reason || 'Read permission is required.';
     bump();
     return;
    }
    if (!options.silent) error = reason;
    enterDriveDisconnected(src, reason);
    return;
   }

   clearTimeout(rt.reconnectTimer);
   rt.reconnectAttempt = 0;
   rt.state = 'connected';
   rt.reason = '';
   if (!options.silent) notice = `Reconnected "${src.label}".`;
   bump();
   if (options.initial && src.lastSyncedAt) {
    if (rt.stored?.fileHandles) rt.handlesByPath = pickedFilePaths(rt.stored.fileHandles);
    loadVisibleHandles(pagedFiles.filter(file => sourceKeyForFile(file) === src.key));
    await startWatcher(src);
   } else {
    await scanAndSyncSource(src, { silent: options.silent, autoWatch: true });
   }
  } finally {
   rt.reconnecting = false;
  }
 }

 async function startWatcher(src: SourceSummary) {
  const rt = ensureRuntime(src.key);
  rt.watchSequence++;
  rt.watcher?.stop();
  rt.watcher = null;
  const dirHandle = src.isLegacy ? rt.legacyHandle : (rt.stored?.kind === 'folder' ? rt.stored.directoryHandle : null);
  if (!dirHandle) {
   rt.watchMode = 'manual';
   return;
  }
  const watchSequence = rt.watchSequence;
  const obs = await observeDirectory(
   dirHandle,
   () => {
    if (!active(src.key, rt) || watchSequence !== rt.watchSequence) return;
    if (rt.scanning) rt.rescanPending = true;
    else if (rt.state === 'connected') {
     void scanAndSyncSource(src, { silent: true, autoWatch: false });
    }
   },
   1200,
   () => {
    if (!active(src.key, rt) || watchSequence !== rt.watchSequence) return;
    enterDriveDisconnected(src, 'Filesystem observation was interrupted — drive may be disconnected.');
   }
  );
  if (!active(src.key, rt) || watchSequence !== rt.watchSequence) {
   obs.stop();
   return;
  }
  rt.watcher = obs;
  rt.watchMode = obs.mode;
  bump();
 }

 function formatSummary(summary: SyncSummary): string {
  const parts: string[] = [];
  if (summary.added) parts.push(`${summary.added} added`);
  if (summary.modified) parts.push(`${summary.modified} updated`);
  if (summary.renamed) parts.push(`${summary.renamed} renamed`);
  if (summary.restored) parts.push(`${summary.restored} restored`);
  if (summary.deleted) parts.push(`${summary.deleted} removed`);
  return parts.length ? `Synced: ${parts.join(', ')}.` : 'Up to date.';
 }

 async function scanAndSyncSource(
  src: SourceSummary,
  options: { silent?: boolean; autoWatch?: boolean; confirmEmpty?: boolean } = {}
 ) {
  const rt = runtimes.get(src.key);
  if (!rt || destroyed || rt.scanning) return;

  const owner = organizationId;
  const existingFiles = allFiles.filter((f) => sourceKeyForFile(f) === src.key);
  rt.scanning = true;
  rt.controller?.abort();
  const controller = new AbortController();
  rt.controller = controller;
  if (!options.silent) {
   error = '';
   notice = '';
  }
  bump();

  try {
   let scanResult;
   if (src.isLegacy) {
    if (!rt.legacyHandle) return;
    scanResult = await scanDirectory(rt.legacyHandle, {
     cache: rt.cache,
     signal: controller.signal
    });
   } else if (rt.stored?.kind === 'folder' && rt.stored.directoryHandle) {
    scanResult = await scanDirectory(rt.stored.directoryHandle, {
     cache: rt.cache,
     signal: controller.signal
    });
   } else if (rt.stored?.kind === 'files' && rt.stored.fileHandles?.length) {
    scanResult = await scanFileHandles(rt.stored.fileHandles, src.label, {
     cache: rt.cache,
     signal: controller.signal
    });
   } else {
    return;
   }

   if (!active(src.key, rt) || owner !== organizationId) return;
   if (controller.signal.aborted) {
    if (rt.state === 'connecting') rt.state = 'connected';
    return;
   }

   if (scanResult.rootInaccessible) {
    if (scanResult.errorKind === 'permission_denied') {
     rt.state = 'needs_permission';
     rt.reason = scanResult.errorMessage || 'Permission is required to read these files.';
    } else {
     enterDriveDisconnected(src, scanResult.errorMessage);
    }
    if (!options.silent && scanResult.errorMessage) error = scanResult.errorMessage;
    return;
   }

   const byPath = new Map<string, FileSystemFileHandle>();
   const byFp = new Map<string, FileSystemFileHandle>();
   for (const entry of scanResult.entries) {
    byPath.set(entry.relativePath, entry.handle);
    byFp.set(entry.fingerprint, entry.handle);
   }
   rt.handlesByPath = byPath;
   rt.handlesByFingerprint = byFp;
   rt.state = 'connected';
   rt.reason = '';
   bump();

   const partial = !scanResult.complete || scanResult.directoryErrors > 0 || scanResult.fileErrors > 0;
   const payload = {
    rootLabel: src.label,
    partial,
    confirmEmpty: Boolean(options.confirmEmpty),
    entries: scanResult.entries.map((entry) => ({
     relativePath: entry.relativePath,
     size: entry.size,
     lastModified: entry.lastModified,
     mimeType: entry.mimeType,
     fingerprint: entry.fingerprint
    }))
   };

   try {
    pendingConnectionIds.delete(src.key);
    const res = src.isLegacy
     ? await api(`projects/${encodeURIComponent(src.projectId)}/files/sync`, 'POST', payload)
     : await api(`folder-connections/${encodeURIComponent(src.key)}/sync`, 'POST', payload);

    if (!active(src.key, rt)) return;
    await invalidate('app:folders');
    if (!active(src.key, rt)) return;

    if (res.requiresEmptyConfirmation && existingFiles.length > 0 && !options.silent) {
     notice = `"${src.label}" scanned empty. Existing files and feedback were preserved.`;
    } else if (!options.silent) {
     notice = `"${src.label}" — ${formatSummary(res.summary)}`;
    }
   } catch (syncErr) {
    if (!active(src.key, rt)) return;
    if (isTransientConnectivityError(syncErr)) {
     if (!options.silent) {
      notice = `Local files ready for "${src.label}", but server is offline.`;
     }
    } else {
     throw syncErr;
    }
   }

   if (options.autoWatch) await startWatcher(src);
  } catch (cause) {
   if (!active(src.key, rt)) return;
   const errObj = cause as { name?: string; message?: string };
   if (errObj?.name === 'NotAllowedError') {
    rt.state = 'needs_permission';
    rt.reason = 'Permission was revoked. Click Grant to reconnect.';
   } else if (!options.silent) {
    error = errObj?.message || 'Could not scan files.';
   }
  } finally {
   if (rt.state === 'connecting') rt.state = rt.stored || rt.legacyHandle ? 'connected' : 'disconnected';
   rt.scanning = false;
   rt.controller = null;
   if (active(src.key, rt)) {
    bump();
    if (rt.rescanPending && rt.state === 'connected' && !controller.signal.aborted) {
     void scanAndSyncSource(src, { silent: true });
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
  if (!destroyed && organizationId === owner) await invalidate('app:folders').catch(() => {});
 }

 async function connectNewSource(kind: 'folder' | 'files') {
  if (data.user.guest || !connectProjectId || addingConnection) return;
  const target = organizationId;
  let createdId: string | undefined;
  const stale = () => destroyed || target !== organizationId;
  error = '';
  notice = '';
  try {
   if (kind === 'folder') {
    const dirHandle = await pickReadOnlyDirectory();
    if (stale() || !dirHandle) return;
    dialog = '';
    addingConnection = true;
    const label = (dirHandle.name || 'Connected folder').replace(/[\\/]/g, '_').slice(0, 120);
    const created = (await api('folder-connections', 'POST', {
     projectId: connectProjectId,
     ...(connectProofId ? { proofId: connectProofId } : {}),
     label,
     kind: 'folder'
    })) as FolderConnectionRecord;
    createdId = created._id;
    pendingConnectionIds.add(createdId);
    if (stale()) return;
    const rt = ensureRuntime(created._id);
    const stored = await saveConnectionHandle(organizationId, created._id, {
     kind: 'folder',
     label: created.label,
     directoryHandle: dirHandle
    });
    if (stale() || !active(created._id, rt)) return;
    rt.stored = stored;
    rt.state = 'connected';
    bump();
    await invalidate('app:folders');
    if (stale() || !active(created._id, rt)) return;
    const createdSrc: SourceSummary = {
     key: created._id,
     isLegacy: false,
     connectionId: created._id,
     projectId: created.projectId,
     projectName: projects.find((p) => p._id === created.projectId)?.name || 'Project',
     proofId: created.proofId ?? null,
     proofTitle: null,
     proofNumber: null,
     label: created.label,
     kind: 'folder',
     activeFileCount: 0,
     deletedFileCount: 0,
     openFeedbackCount: 0,
     totalFeedbackCount: 0
    };
    await scanAndSyncSource(createdSrc, { silent: false, autoWatch: true });
   } else {
    const fileHandles = await pickReadOnlyFiles();
    if (stale() || !fileHandles || !fileHandles.length) return;
    dialog = '';
    addingConnection = true;
    const first = (fileHandles[0].name || 'Local file').replace(/[\\/]/g, '_');
    const label = (fileHandles.length === 1 ? first : `${first} (+${fileHandles.length - 1} more)`).slice(0, 120);
    const created = (await api('folder-connections', 'POST', {
     projectId: connectProjectId,
     ...(connectProofId ? { proofId: connectProofId } : {}),
     label,
     kind: 'files'
    })) as FolderConnectionRecord;
    createdId = created._id;
    pendingConnectionIds.add(createdId);
    if (stale()) return;
    const rt = ensureRuntime(created._id);
    const stored = await saveConnectionHandle(organizationId, created._id, {
     kind: 'files',
     label: created.label,
     fileHandles
    });
    if (stale() || !active(created._id, rt)) return;
    rt.stored = stored;
    rt.state = 'connected';
    bump();
    await invalidate('app:folders');
    if (stale() || !active(created._id, rt)) return;
    const createdSrc: SourceSummary = {
     key: created._id,
     isLegacy: false,
     connectionId: created._id,
     projectId: created.projectId,
     projectName: projects.find((p) => p._id === created.projectId)?.name || 'Project',
     proofId: created.proofId ?? null,
     proofTitle: null,
     proofNumber: null,
     label: created.label,
     kind: 'files',
     activeFileCount: 0,
     deletedFileCount: 0,
     openFeedbackCount: 0,
     totalFeedbackCount: 0
    };
    await scanAndSyncSource(createdSrc, { silent: false, autoWatch: false });
   }
  } catch (cause) {
   if (stale()) return;
   if ((cause as { name?: string })?.name === 'AbortError') return;
   error = (cause as Error).message || 'Could not connect files.';
  } finally {
   if (createdId) await discardPendingConnection(createdId, target);
   addingConnection = false;
  }
 }

 async function grantAccess(src: SourceSummary) {
  const rt = ensureRuntime(src.key);
  error = '';
  if (!rt.legacyHandle && !rt.stored) return bindLocalCopy(src);
  const perm = rt.legacyHandle ? await requestHandlePermission(rt.legacyHandle) : await requestConnectionPermission(rt.stored!);
  if (!active(src.key, rt)) return;
  if (perm === 'granted') await retryReconnect(src);
  else {
   rt.state = perm === 'prompt' ? 'needs_permission' : 'denied';
   bump();
  }
 }

 async function bindLocalCopy(src: SourceSummary) {
  const rt = ensureRuntime(src.key);
  error = '';
  notice = '';
  try {
   if (src.isLegacy) {
    const dirHandle = await pickReadOnlyDirectory();
    if (!active(src.key, rt)) return;
    if (!dirHandle) return;
    await saveDirectoryHandle(organizationId, src.projectId, dirHandle);
    if (!active(src.key, rt)) return;
    rt.legacyHandle = dirHandle;
    rt.state = 'connecting';
    bump();
    await scanAndSyncSource(src, { silent: false, autoWatch: true });
    return;
   }

   if (src.kind === 'folder') {
    const dirHandle = await pickReadOnlyDirectory();
    if (!active(src.key, rt)) return;
    if (!dirHandle) return;
    const stored = await saveConnectionHandle(organizationId, src.key, {
     kind: 'folder',
     label: src.label,
     directoryHandle: dirHandle
    });
    if (!active(src.key, rt)) return;
    rt.stored = stored;
    rt.state = 'connecting';
    bump();
    await scanAndSyncSource(src, { silent: false, autoWatch: true });
   } else {
    const fileHandles = await pickReadOnlyFiles();
    if (!active(src.key, rt)) return;
    if (!fileHandles || !fileHandles.length) return;
    const stored = await saveConnectionHandle(organizationId, src.key, {
     kind: 'files',
     label: src.label,
     fileHandles
    });
    if (!active(src.key, rt)) return;
    rt.stored = stored;
    rt.state = 'connecting';
    bump();
    await scanAndSyncSource(src, { silent: false, autoWatch: false });
   }
  } catch (cause) {
   if (!active(src.key, rt)) return;
   if ((cause as { name?: string })?.name === 'AbortError') return;
   error = (cause as Error).message || 'Could not connect local copy.';
  }
 }

 async function removeConnection(src: SourceSummary) {
  const key = src.key;
  const rt = runtimes.get(key);
  if (!rt || destroyed || removing.has(key) || data.user.guest) return;
  removing = new Set(removing).add(key);
  try {
   if (src.isLegacy) {
    const ok = await ask({
     title: `Disconnect "${src.label}" on this browser?`,
     message: 'Original files are never modified. Saved metadata and feedback remain in Pindrop.',
     label: 'Disconnect'
    });
    if (!ok || !active(src.key, rt)) return;
    stopRuntime(rt);
    runtimes.delete(src.key);
    const replacement = ensureRuntime(src.key);
    await removeDirectoryHandle(organizationId, src.projectId);
    if (!active(src.key, replacement)) return;
    bump();
    notice = `Disconnected "${src.label}" from this browser.`;
    return;
   }

   const ok = await ask({
    title: `Remove "${src.label}"?`,
    message: 'Original files on your computer or shared drive are never modified. Files with feedback pins remain archived.',
    label: 'Remove connection'
   });
   if (!ok || !active(src.key, rt)) return;
   error = '';
   const owner = organizationId;
   await api(`folder-connections/${encodeURIComponent(key)}`, 'DELETE', {});
   if (active(key, rt)) {
    stopRuntime(rt);
    runtimes.delete(key);
   }
   await removeConnectionHandle(owner, key);
   if (destroyed || owner !== organizationId) return;
   if (selectedSourceKey === src.key) {
    navView = 'all';
    selectedSourceKey = '';
   }
   await Promise.all([invalidate('app:folders'), invalidate('app:workspace')]);
   if (destroyed) return;
   notice = `Removed "${src.label}".`;
   bump();
  } catch (cause) {
   if (!destroyed) error = (cause as Error).message || 'Could not remove connection.';
  } finally {
   removing.delete(key);
   removing = new Set(removing);
  }
 }

 function cancelScan(key: string) {
  runtimes.get(key)?.controller?.abort();
 }

 function runtimeFor(key: string, _tick: number): ConnectionRuntime | undefined {
  return runtimes.get(key);
 }

 // Reopen only visible thumbnails when the manifest is already synced.
 $: if (mounted) loadVisibleHandles(pagedFiles);

 function loadVisibleHandles(files: ProjectFileRecord[]) {
  for (const file of files) {
   const key = sourceKeyForFile(file);
   const rt = runtimes.get(key);
   const dir = rt?.legacyHandle ?? rt?.stored?.directoryHandle;
   if (!rt || !dir || rt.state !== 'connected' || file.status === 'deleted' || rt.handlesByPath.has(file.relativePath)) continue;
   const paths = rt.handlesByPath;
   void resolveFileFromDirectory(dir, file.relativePath).then(handle => {
    if (!handle || !active(key, rt) || paths !== rt.handlesByPath) return;
    paths.set(file.relativePath, handle);
    bump();
   }).catch(() => {});
  }
 }

 function localHandleFor(file: ProjectFileRecord, _tick: number): FileSystemFileHandle | undefined {
  const rt = runtimes.get(sourceKeyForFile(file));
  if (!rt) return undefined;
  return rt.handlesByPath.get(file.relativePath) ?? rt.handlesByFingerprint.get(file.currentFingerprint) ?? undefined;
 }

 function isFileOffline(file: ProjectFileRecord, _tick: number): boolean {
  const rt = runtimes.get(sourceKeyForFile(file));
  return rt?.state === 'drive_disconnected';
 }

 function stateText(state: ConnLocalState, scanning: boolean): string {
  if (scanning) return 'Scanning…';
  switch (state) {
   case 'connected': return 'Connected';
   case 'connecting': return 'Scanning…';
   case 'drive_disconnected': return 'Offline';
   case 'needs_permission': return 'Permission needed';
   case 'denied': return 'Access denied';
   case 'unsupported': return 'Browser unsupported';
   default: return 'Not connected here';
  }
 }

 function handleVisibilityChange() {
  if (document.hidden) {
   for (const rt of runtimes.values()) clearTimeout(rt.reconnectTimer);
  } else handleWindowOnline();
 }

 function handleWindowOnline() {
  for (const src of sources) {
   const rt = runtimes.get(src.key);
   if (rt?.state === 'drive_disconnected') {
    void retryReconnect(src, { silent: true });
   }
  }
 }

 onMount(() => {
  mounted = true;
  document.addEventListener('visibilitychange', handleVisibilityChange);
  if (organizationId && sources.length) {
   void syncRuntimesWithSources(sources);
  }
  if (typeof window !== 'undefined') {
   window.addEventListener('online', handleWindowOnline);
  }
 });

 onDestroy(() => {
  destroyed = true;
  if (mounted) document.removeEventListener('visibilitychange', handleVisibilityChange);
  if (typeof window !== 'undefined') {
   window.removeEventListener('online', handleWindowOnline);
  }
  for (const rt of runtimes.values()) stopRuntime(rt);
  runtimes.clear();
  thumbnails.dispose();
 });
</script>

<svelte:head>
 <title>Connected files · {data.branding?.appName || 'pindrop'}</title>
</svelte:head>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && dialog) dialog = ''; }} />

{#if !projects.length}
 <EmptyState title="No projects yet" body="Create a project first to connect local folders or files." showGlyph={!data.branding?.logoUrl} />
{:else}
 <div class="files-shell">
  <!-- Narrow left sidebar rail (Gallery mockup) -->
  <aside class="rail" aria-label="Browse files">
   <button type="button" class="side" aria-pressed={navView === 'all'} onclick={() => selectView('all')}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
    <span class="clip">All files</span>
    <span class="end">{activeCount}</span>
   </button>

   <button type="button" class="side" aria-pressed={navView === 'pinned'} onclick={() => selectView('pinned')}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.75"/></svg>
    <span class="clip">With open pins</span>
    <span class="end">{pinnedCount}</span>
   </button>

   <button type="button" class="side" aria-pressed={navView === 'removed'} onclick={() => selectView('removed')}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5.5 6l1 13a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7"/></svg>
    <span class="clip">Removed</span>
    <span class="end">{removedCount}</span>
   </button>

   <div class="side-title">
    <span class="cap">Connections</span>
    <span class="total">{sources.length}</span>
   </div>

   <div class="rail-sources">
    {#each sources as src (src.key)}
     {@const rt = runtimeFor(src.key, runtimeTick)}
     {@const state = rt?.state ?? 'disconnected'}
     <button
      type="button"
      class="side source"
      aria-pressed={navView === 'source' && selectedSourceKey === src.key}
      title={src.proofId ? `${src.label} · ${src.projectName} · Proof #${src.proofNumber}` : `${src.label} · ${src.projectName}`}
      onclick={() => selectView('source', src.key)}
     >
      {#if src.kind === 'folder'}
       <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6a2 2 0 0 1 2-2h5l2.5 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/></svg>
      {:else}
       <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 17H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/><path d="M10 7h6l5 5v8a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z"/><path d="M16 7v5h5"/></svg>
      {/if}
      <span class="clip">{src.label}</span>
      <span class="end">
       {#if rt?.scanning}
        <svg class="spin mut" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-label="Scanning"><path d="M21 12a9 9 0 1 1-9-9"/></svg>
       {:else if state === 'drive_disconnected'}
        <svg class="warn" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-label="Drive offline"><path d="M3 3l18 18m-2-5a4.5 4.5 0 0 0-2.5-8A7 7 0 0 0 9 4M5 6a7 7 0 0 0-1 5 4.3 4.3 0 0 0 2 8h10"/></svg>
       {:else if state === 'needs_permission' || state === 'denied'}
        <svg class="warn" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-label="Permission needed"><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 4h.1"/></svg>
       {/if}
      </span>
     </button>
     {#if rt?.scanning}
      <div class="rail-note scanning">
       Scanning… <button type="button" onclick={() => cancelScan(src.key)}>Cancel</button>
      </div>
     {:else if state === 'drive_disconnected'}
      <div class="rail-note warn">
       Offline · <button type="button" onclick={() => void retryReconnect(src, { silent: false })}>Retry</button>
      </div>
     {:else if state === 'needs_permission' || state === 'denied'}
      <div class="rail-note warn">
       Permission · <button type="button" onclick={() => void grantAccess(src)}>Grant</button>
      </div>
     {/if}
    {/each}
   </div>

   <div class="rail-spacer"></div>

   <button type="button" class="side bottom" onclick={() => (dialog = 'manage')}>
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.5.5l3-3A5 5 0 1 0 13.5 3.5L12 5M14 11a5 5 0 0 0-7.5-.5l-3 3A5 5 0 0 0 10.5 20.5L12 19"/></svg>
    <span class="clip">Manage sources</span>
   </button>
  </aside>

  <!-- Main right pane (Rows only, no grid/row toggle, no Filters button) -->
  <section class="gallery" aria-label="Connected files">
   <header class="head">
    <button
     type="button"
     class="icon-btn mob"
     aria-label="Show folders and connections"
     onclick={() => (dialog = 'mobile_rail')}
    >
     <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 4v16M6 8h1m-1 4h1"/></svg>
    </button>

    <div class="head-title">
     <h1>{panelTitle}</h1>
     <span class="count">{visibleFiles.length}</span>
    </div>

    {#if !data.user.guest}
    <button
     type="button"
     class="cta-btn"
     disabled={addingConnection || !canConnect}
     onclick={() => (dialog = 'connect')}
    >
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg>
     <span>Connect</span>
    </button>
    {/if}
   </header>

   <div class="tools">
    <label class="search">
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/></svg>
     <input
      type="search"
      placeholder="Search files…"
      aria-label="Search files, folders and proofs"
      bind:value={searchQuery}
      oninput={() => (pageIndex = 0)}
     />
    </label>
   </div>

   {#if mounted && !isFileSystemAccessSupported()}
    <p class="browser-note">
     Local folder access requires Chrome or Edge. You can still browse connected metadata and open existing feedback here.
    </p>
   {/if}

   <FormMessages {error} {notice} />

   <div class="body">
    {#if !pagedFiles.length}
     <div class="empty">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/></svg>
      {#if allFiles.length === 0}
       <b>No connected files yet</b>
       <p class="mut">Connect a local or shared folder here or directly from any Proof.</p>
       {#if canConnect}
        <button type="button" class="action-btn" onclick={() => (dialog = 'connect')}>+ Connect folder or files</button>
       {/if}
      {:else}
       <b>No matching files</b>
       <button
        type="button"
        class="action-btn"
        onclick={() => {
         searchQuery = '';
         navView = 'all';
         selectedSourceKey = '';
         pageIndex = 0;
        }}
       >
        Show all files
       </button>
      {/if}
     </div>
    {:else}
     <div class="rows">
      {#each pagedFiles as file (file._id)}
       {@const handle = localHandleFor(file, runtimeTick)}
       {@const offline = isFileOffline(file, runtimeTick)}
       {@const removed = file.status === 'deleted'}
       {@const viewable = !offline && !removed}
       <div class="row" class:dimmed={removed}>
        <a class="labeled" href={fileViewerUrl(file._id)}>
         <span class="thumb">
          {#if viewable}
           <FileThumbnail
            fingerprint={file.currentFingerprint}
            mediaKind={file.mediaKind}
            name={file.name}
            localHandle={handle}
            {thumbnails}
            compact
           />
          {:else}
           <span class="thumb-fallback" class:warn={offline}>
            {#if offline}
             <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18m-2-5a4.5 4.5 0 0 0-2.5-8A7 7 0 0 0 9 4M5 6a7 7 0 0 0-1 5 4.3 4.3 0 0 0 2 8h10"/></svg>
            {:else}
             <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5.5 6l1 13a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7"/></svg>
            {/if}
           </span>
          {/if}
         </span>
         <span class="file-copy">
          <span class="name clip" title={file.relativePath}>{file.name}</span>
          <span class="sub clip" class:warn={offline}>
           {#if removed}
            Removed · v{file.currentRevision}
           {:else if offline}
            Drive offline · v{file.currentRevision}
           {:else}
            v{file.currentRevision} · {formatFileSize(file.size)}{file.folder ? ` · ${file.folder}` : ''}
           {/if}
          </span>
         </span>
        </a>

        <div class="place">
         <div class="place-source">
          {#if file.connectionKind === 'files'}
           <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 17H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/><path d="M10 7h6l5 5v8a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z"/><path d="M16 7v5h5"/></svg>
          {:else}
           <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6a2 2 0 0 1 2-2h5l2.5 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/></svg>
          {/if}
          <span class="clip">{file.connectionLabel || file.projectName || 'Project folder'}</span>
         </div>
         {#if file.proofId}
          <a class="proof-link clip" href={`/proofs/${file.proofId}`} title={file.proofTitle || undefined}>
           {file.projectName || 'Project'} · #{file.proofNumber}
          </a>
         {:else}
          <span class="place-project clip">{file.projectName || 'Project'}</span>
         {/if}
        </div>

        <div class="right">
         {#if (file.openFeedbackCount ?? 0) > 0}
          <a class="pins" href={fileViewerUrl(file._id)} aria-label={`${file.openFeedbackCount} open pins`}>
           <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.75"/></svg>
           <span>{file.openFeedbackCount}</span>
           <span class="desktop-word">open</span>
          </a>
         {:else}
          <span class="quiet">—</span>
         {/if}
        </div>

        <a class="icon-btn open-btn" href={fileViewerUrl(file._id)} aria-label={`Open ${file.name} in viewer`} title="Open in viewer">
         <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 18 18 6M7 6h11v11"/></svg>
        </a>
       </div>
      {/each}
     </div>
    {/if}
   </div>

   {#if visibleFiles.length > 0}
    <footer class="pager">
     <span class="start" aria-live="polite">
      {#if visibleFiles.length > PAGE_SIZE}
       {1 + pageIndex * PAGE_SIZE}–{Math.min((pageIndex + 1) * PAGE_SIZE, visibleFiles.length)} of {visibleFiles.length} files
      {:else}
       {visibleFiles.length} {visibleFiles.length === 1 ? 'file' : 'files'}
      {/if}
     </span>
     {#if totalPages > 1}
      <button
       type="button"
       class="icon-btn pager-btn"
       aria-label="Previous files"
       disabled={pageIndex === 0}
       onclick={() => (pageIndex = Math.max(0, pageIndex - 1))}
      >
       <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>
      </button>
      <button
       type="button"
       class="icon-btn pager-btn"
       aria-label="Next files"
       disabled={pageIndex + 1 >= totalPages}
       onclick={() => (pageIndex = Math.min(totalPages - 1, pageIndex + 1))}
      >
       <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
      </button>
     {/if}
    </footer>
   {/if}
  </section>
 </div>

 <!-- Dialog overlays (Connect, Manage sources, Mobile rail) -->
 {#if dialog}
  <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
  <div class="mask" onclick={(e) => { if (e.target === e.currentTarget) dialog = ''; }}>
   {#if dialog === 'connect'}
    <div role="dialog" aria-modal="true" aria-label="Connect folder or files" class="dialog">
     <header class="dialog-head">
      <h2>Connect</h2>
      <button type="button" class="icon-btn" aria-label="Close" onclick={() => (dialog = '')}>
       <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
      </button>
     </header>

     <div class="dialog-fields">
      <label>
       Project
       <select bind:value={connectProjectId}>
        {#each projects as proj (proj._id)}
         <option value={proj._id}>{proj.name}</option>
        {/each}
       </select>
      </label>
      <label>
       Proof (optional)
       <select bind:value={connectProofId}>
        <option value="">Project folder (no proof)</option>
        {#each proofsForConnectProject as proof (proof._id)}
         <option value={proof._id}>#{proof.proofNumber} · {proof.title}</option>
        {/each}
       </select>
      </label>
     </div>

     {#if isFileSystemAccessSupported()}
      <button type="button" class="row-action" disabled={addingConnection || !connectProjectId} onclick={() => void connectNewSource('folder')}>
       <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6a2 2 0 0 1 2-2h5l2.5 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/></svg>
       <span class="grow">
        <b>Connect folder</b>
        <span class="mut">Browse a local or shared folder.</span>
       </span>
       <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
      </button>
     {/if}

     {#if isFilePickerSupported()}
      <button type="button" class="row-action" disabled={addingConnection || !connectProjectId} onclick={() => void connectNewSource('files')}>
       <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 17H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/><path d="M10 7h6l5 5v8a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z"/><path d="M16 7v5h5"/></svg>
       <span class="grow">
        <b>Connect files</b>
        <span class="mut">Choose individual images or PDFs.</span>
       </span>
       <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>
      </button>
     {/if}

     <div class="hint">Read-only access. Original files stay on your drive.</div>
    </div>
   {:else if dialog === 'manage'}
    <div role="dialog" aria-modal="true" aria-label="Connections" class="dialog dialog-wide">
     <header class="dialog-head">
      <h2>Connections</h2>
      <button type="button" class="icon-btn" aria-label="Close" onclick={() => (dialog = '')}>
       <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
      </button>
     </header>

     {#if !sources.length}
      <p class="mut">No folders or files connected yet.</p>
     {:else}
      <div class="manage-list">
       {#each sources as src (src.key)}
        {@const rt = runtimeFor(src.key, runtimeTick)}
        {@const state = rt?.state ?? 'disconnected'}
        <div class="row-action static">
         {#if src.kind === 'folder'}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6a2 2 0 0 1 2-2h5l2.5 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z"/></svg>
         {:else}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 17H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/><path d="M10 7h6l5 5v8a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z"/><path d="M16 7v5h5"/></svg>
         {/if}
         <div class="grow">
          <b>{src.label}</b>
          <span class="mut">
           {src.projectName}
           {#if src.proofId} · <a href={`/proofs/${src.proofId}`}>#{src.proofNumber}</a>{/if}
           · <span class:warn={state === 'drive_disconnected' || state === 'needs_permission' || state === 'denied'} class:good={state === 'connected' && !rt?.scanning}>{stateText(state, Boolean(rt?.scanning))}</span>
          </span>
         </div>
         <div class="manage-btns">
          {#if rt?.scanning}
           <button type="button" class="action-btn" onclick={() => cancelScan(src.key)}>Cancel</button>
          {:else if state === 'connected'}
           <button type="button" class="action-btn" onclick={() => void scanAndSyncSource(src, { silent: false, autoWatch: true })}>Rescan</button>
          {:else if state === 'drive_disconnected'}
           <button type="button" class="action-btn" onclick={() => void retryReconnect(src, { silent: false })}>Retry</button>
          {:else if state === 'needs_permission' || state === 'denied'}
           <button type="button" class="action-btn" onclick={() => void grantAccess(src)}>Grant</button>
          {:else if state === 'disconnected' && !data.user.guest}
           <button type="button" class="action-btn" onclick={() => void bindLocalCopy(src)}>Connect</button>
          {/if}
          {#if !data.user.guest}
          <button type="button" class="action-btn danger" disabled={removing.has(src.key)} onclick={() => void removeConnection(src)}>
           {src.isLegacy ? 'Disconnect' : 'Remove'}
          </button>
          {/if}
         </div>
        </div>
       {/each}
      </div>
     {/if}

     <div class="hint">Disconnected drives keep their last file list and feedback. Pindrop retries automatically.</div>
    </div>
   {:else if dialog === 'mobile_rail'}
    <div role="dialog" aria-modal="true" aria-label="Browse files" class="dialog">
     <header class="dialog-head">
      <h2>Browse files</h2>
      <button type="button" class="icon-btn" aria-label="Close" onclick={() => (dialog = '')}>
       <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
      </button>
     </header>
     <button type="button" class="row-action" onclick={() => selectView('all')}>
      <span class="grow"><b>All files</b></span>
      <span class="mut">{activeCount}</span>
     </button>
     <button type="button" class="row-action" onclick={() => selectView('pinned')}>
      <span class="grow"><b>With open pins</b></span>
      <span class="mut">{pinnedCount}</span>
     </button>
     <button type="button" class="row-action" onclick={() => selectView('removed')}>
      <span class="grow"><b>Removed</b></span>
      <span class="mut">{removedCount}</span>
     </button>
     {#each sources as src (src.key)}
      <button type="button" class="row-action" onclick={() => selectView('source', src.key)}>
       <span class="grow">
        <b>{src.label}</b>
        <span class="mut">{src.projectName}{#if src.proofId} · #{src.proofNumber}{/if}</span>
       </span>
      </button>
     {/each}
     <button type="button" class="row-action" onclick={() => (dialog = 'manage')}>
      <span class="grow"><b>Manage sources</b></span>
     </button>
    </div>
   {/if}
  </div>
 {/if}
{/if}

<style>
 .files-shell {
  display: grid;
  grid-template-columns: clamp(190px, 23%, 230px) minmax(0, 1fr);
  min-height: 620px;
  border: 1px solid var(--fn-border);
  border-radius: 13px;
  background: var(--fn-surface);
  overflow: hidden;
  color: var(--fn-ink);
 }
 .clip {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  min-width: 0;
 }
 .mut {
  color: var(--fn-muted);
  font-size: 12px;
 }
 .warn {
  color: var(--fn-warning-ink, #b45309);
 }
 .good {
  color: var(--fn-success-ink, #15803d);
 }
 .quiet {
  color: var(--fn-muted);
  font-size: 12px;
 }
 .spin {
  animation: pdspin 2s linear infinite;
 }
 @keyframes pdspin {
  to {
   transform: rotate(360deg);
  }
 }
 @media (prefers-reduced-motion: reduce) {
  .spin {
   animation: none;
  }
 }

 /* Left sidebar rail */
 .rail {
  background: var(--fn-canvas);
  border-right: 1px solid var(--fn-border);
  padding: 20px 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
 }
 .rail-sources {
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
 }
 .rail-spacer {
  flex: 1;
 }
 .side {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 9px;
  width: 100%;
  min-height: 36px;
  padding: 6px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--fn-body);
  font-size: 13px;
  font-weight: 450;
  text-align: left;
  cursor: pointer;
  transition: background 0.14s ease, color 0.14s ease;
 }
 .side > svg {
  flex: none;
  color: var(--fn-muted);
 }
 .side .end {
  margin-left: auto;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
 }
 .side:hover {
  background: var(--fn-soft);
  color: var(--fn-ink);
 }
 .side[aria-pressed='true'] {
  background: color-mix(in srgb, var(--fn-accent) 11%, transparent);
  color: var(--fn-accent-ink);
  font-weight: 600;
 }
 .side[aria-pressed='true'] > svg {
  color: currentColor;
 }
 .side.source {
  color: var(--fn-ink);
  font-weight: 450;
 }
 .side.source[aria-pressed='true'] {
  color: var(--fn-accent-ink);
  font-weight: 600;
 }
 .side.bottom {
  margin-top: 12px;
  border-top: 1px solid var(--fn-border);
  padding-top: 12px;
  border-radius: 0;
 }
 .side.bottom:hover {
  border-radius: 7px;
 }
 .side-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 9px 4px;
  margin: 12px 0 2px;
  border-top: 1px solid var(--fn-border);
 }
 .cap {
  font-size: 10.5px;
  line-height: 1.5;
  letter-spacing: 0.08em;
  color: var(--fn-muted);
  font-weight: 600;
  text-transform: uppercase;
 }
 .total {
  font-size: 11px;
  color: var(--fn-muted);
 }
 .rail-note {
  padding: 0 4px 5px 34px;
  font-size: 11px;
  line-height: 1.45;
  color: var(--fn-muted);
 }
 .rail-note.warn {
  color: var(--fn-warning-ink, #b45309);
 }
 .rail-note button {
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
 }

 /* Main right pane */
 .gallery {
  padding: 0 clamp(18px, 3vw, 32px) 16px;
  display: flex;
  flex-direction: column;
  min-width: 0;
 }
 .head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 22px 0 18px;
 }
 .head-title {
  display: flex;
  align-items: center;
  gap: 9px;
  flex: 1;
  min-width: 0;
 }
 .head h1 {
  margin: 0;
  font-size: clamp(22px, 2.5vw, 28px);
  font-weight: 650;
  letter-spacing: -0.03em;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
 }
 .count {
  font-size: 12px;
  font-weight: 500;
  color: var(--fn-muted);
  background: var(--fn-soft);
  padding: 2px 8px;
  border-radius: 6px;
  font-variant-numeric: tabular-nums;
 }
 .cta-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 13px;
  border: 1px solid var(--fn-accent);
  border-radius: 8px;
  background: var(--fn-accent);
  color: var(--fn-accent-contrast, #fff);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  flex: none;
 }
 .cta-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
 }
 .tools {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 16px;
 }
 .search {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 11px;
  height: 36px;
  flex: 1;
  min-width: 0;
  border: 1px solid var(--fn-border);
  border-radius: 8px;
  background: var(--fn-surface);
  color: var(--fn-muted);
 }
 .search:focus-within {
  border-color: var(--fn-focus);
 }
 .search input {
  flex: 1;
  width: 100%;
  border: 0;
  background: transparent;
  padding: 0;
  margin: 0;
  color: var(--fn-ink);
  font-size: 13px;
  font-weight: 400;
  outline: none;
 }
 .browser-note {
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--fn-canvas);
  border: 1px solid var(--fn-border);
  color: var(--fn-muted);
  font-size: 12.5px;
 }
 .body {
  flex: 1;
 }
 .empty {
  min-height: 240px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--fn-muted);
  text-align: center;
 }
 .empty b {
  font-size: 14px;
  color: var(--fn-ink);
 }
 .empty p {
  margin: 0;
 }
 .action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 11px;
  border: 1px solid var(--fn-border);
  border-radius: 8px;
  background: var(--fn-surface);
  color: var(--fn-ink);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
 }
 .action-btn:hover {
  background: var(--fn-soft);
 }
 .action-btn.danger {
  color: var(--fn-error-ink, #b91c1c);
 }

 /* File rows (Gallery mockup row layout) */
 .rows {
  display: flex;
  flex-direction: column;
 }
 .row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(130px, 28%) 16% auto;
  gap: 12px;
  align-items: center;
  min-height: 66px;
  padding: 10px 0;
  color: var(--fn-muted);
  font-size: 12.5px;
 }
 .row + .row {
  border-top: 1px solid var(--fn-border);
 }
 .row.dimmed {
  opacity: 0.72;
 }
 .labeled {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  text-decoration: none;
  color: inherit;
 }
 .thumb {
  width: 56px;
  height: 40px;
  flex: none;
  border-radius: 6px;
  overflow: hidden;
  background: var(--fn-soft);
  border: 1px solid var(--fn-border);
  display: flex;
  align-items: center;
  justify-content: center;
 }
 .thumb-fallback {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  color: var(--fn-muted);
 }
 .file-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
 }
 .name {
  color: var(--fn-ink);
  font-size: 13.5px;
  font-weight: 550;
  line-height: 1.35;
 }
 .labeled:hover .name {
  color: var(--fn-accent-ink);
 }
 .sub {
  font-size: 12px;
  line-height: 1.4;
  margin-top: 2px;
  color: var(--fn-muted);
 }
 .place {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
 }
 .place-source {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--fn-body);
  font-size: 12.5px;
 }
 .place-source svg {
  flex: none;
  color: var(--fn-muted);
 }
 .proof-link {
  font-size: 11.5px;
  color: var(--fn-muted);
  text-decoration: none;
 }
 .proof-link:hover {
  color: var(--fn-accent-ink);
  text-decoration: underline;
 }
 .place-project {
  font-size: 11.5px;
  color: var(--fn-muted);
 }
 .right {
  justify-self: end;
 }
 .pins {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12.5px;
  font-weight: 550;
  color: var(--fn-accent-ink);
  text-decoration: none;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
 }
 .pins:hover {
  text-decoration: underline;
 }
 .icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--fn-muted);
  text-decoration: none;
  cursor: pointer;
  flex: none;
 }
 .icon-btn:hover:not(:disabled) {
  background: var(--fn-soft);
  color: var(--fn-ink);
 }
 .icon-btn:disabled {
  opacity: 0.35;
  cursor: default;
 }
 .pager {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 12px;
  margin-top: 14px;
  border-top: 1px solid var(--fn-border);
  color: var(--fn-muted);
  font-size: 12px;
 }
 .pager .start {
  margin-right: auto;
 }
 .pager-btn {
  border: 1px solid var(--fn-border);
  background: var(--fn-surface);
 }
 .mob {
  display: none;
 }

 /* Modals */
 .mask {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 80px 16px 24px;
  background: var(--fn-backdrop);
  backdrop-filter: blur(3px);
  z-index: 40;
 }
 .dialog {
  width: min(100%, 430px);
  border-radius: 13px;
  border: 1px solid var(--fn-border);
  background: var(--fn-surface);
  padding: 20px;
  box-shadow: 0 18px 60px rgba(0, 0, 0, 0.22);
 }
 .dialog-wide {
  width: min(100%, 540px);
 }
 .dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
 }
 .dialog-head h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
 }
 .dialog-fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-bottom: 12px;
 }
 .dialog-fields label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--fn-body);
 }
 .dialog-fields select {
  display: block;
  width: 100%;
  height: 36px;
  margin-top: 4px;
  padding: 0 8px;
  border: 1px solid var(--fn-border);
  border-radius: 7px;
  background: var(--fn-surface);
  color: var(--fn-ink);
  font-size: 12.5px;
  font-weight: 400;
 }
 .row-action {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 52px;
  padding: 10px 6px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--fn-ink);
  text-align: left;
  cursor: pointer;
 }
 .row-action:not(.static):hover:not(:disabled) {
  background: var(--fn-soft);
 }
 .row-action.static {
  cursor: default;
 }
 .row-action + .row-action {
  border-top: 1px solid var(--fn-border);
  border-radius: 0;
 }
 .row-action .grow {
  flex: 1;
  min-width: 0;
 }
 .row-action b {
  display: block;
  font-size: 13.5px;
  font-weight: 550;
 }
 .row-action .mut {
  display: block;
  margin-top: 2px;
 }
 .row-action .mut a {
  color: var(--fn-accent-ink);
  text-decoration: none;
 }
 .row-action .mut a:hover {
  text-decoration: underline;
 }
 .manage-list {
  max-height: 52dvh;
  overflow-y: auto;
 }
 .manage-btns {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
 }
 .hint {
  margin-top: 12px;
  padding: 11px 13px;
  border-radius: 8px;
  background: var(--fn-canvas);
  color: var(--fn-muted);
  font-size: 12px;
  line-height: 1.5;
 }

 @media (max-width: 720px) {
  .files-shell {
   grid-template-columns: 1fr;
  }
  .rail {
   display: none;
  }
  .mob {
   display: inline-flex;
  }
  .row {
   grid-template-columns: minmax(0, 1fr) auto auto;
   gap: 8px;
  }
  .place,
  .desktop-word {
   display: none;
  }
  .thumb {
   width: 44px;
   height: 34px;
  }
  .dialog-fields {
   grid-template-columns: 1fr;
  }
 }
</style>
