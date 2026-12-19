<script lang="ts">
 import { afterUpdate, onDestroy, onMount, tick } from 'svelte';
 import { invalidate } from '$app/navigation';
 import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
 import BrandMark from '#lib/BrandMark.svelte';
 import ProfileMenu from '#lib/ProfileMenu.svelte';
 import UserAvatar from '#lib/UserAvatar.svelte';
 import CommentMarkdown from '#lib/CommentMarkdown.svelte';
 import PinRectangle from '#lib/PinRectangle.svelte';
 import AssigneePicker from '#lib/AssigneePicker.svelte';
 import CommentComposer from '#lib/app/CommentComposer.svelte';
 import RequestedChanges from '#lib/app/RequestedChanges.svelte';
 import StatusBadge from '#lib/app/StatusBadge.svelte';
 import { api, inboxUrl } from '#lib/app/api.ts';
 import {
  type CommentAction,
  assigneeIds,
  formatDate,
  pendingApproverIds,
  reportApprovals,
  requiredApproverIds,
  resolveBlockReason as resolveBlocker,
  statusLabels
 } from '#lib/app/feedback.ts';
 import { DEFAULT_BRANDING } from '#lib/branding.ts';
 import { peekPin } from '#lib/peek-pin.ts';
 import { selectArea, type PinPosition } from '#lib/pin-selection.ts';
 import {
  formatFileSize,
  formatTimestamp,
  shortFingerprint,
  type FilePin,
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
 import { mediaDescriptor } from '#lib/files/registry.ts';
 import {
  createOfflineId,
  defaultSyncExecutor,
  flushPendingFeedback,
  indexedDbFeedbackStorage,
  isTransientConnectivityError,
  pendingCreateToOptimisticReport,
  type PendingAddComment,
  type PendingCreateReport,
  type PendingFeedbackItem
 } from '#lib/files/offline-queue.ts';
 import LocalPdfPage from '#lib/files/components/LocalPdfPage.svelte';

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

 let mounted = false;
 let destroyed = false;
 let localState: LocalState = 'loading';
 let localReason = '';
 let storedConn: StoredConnectionHandleRecord | null = null;
 let legacyDirHandle: ReadableDirectoryHandle | null = null;
 let localFileHandle: FileSystemFileHandle | null = null;
 let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
 let reconnectAttempt = 0;

 // Viewer media state (100% local, never uploaded)
 let doc: PDFDocumentProxy | undefined;
 let pdfLoadTask: PDFDocumentLoadingTask | undefined;
 let canvases: Record<number, HTMLCanvasElement> = {};
 const visibility = new Map<number, number>();
 let pageNumber = 1;
 let jumpPage: number | undefined = 1;
 let zoom = 1;
 let mediaUrl = '';
 let imgWidth = 0;
 let imgHeight = 0;
 let imageSheetEl: HTMLDivElement | null = null;
 let imgEl: HTMLImageElement | null = null;
 let videoEl: HTMLVideoElement | null = null;
 let audioEl: HTMLAudioElement | null = null;
 let mediaLoading = false;
 let mediaError = '';
 let loadedFileKey = '';

 // Extension-style review sidebar state
 let sidebar: HTMLElement;
 let workspaceEl: HTMLElement;
 let versionMenuEl: HTMLDivElement | null = null;
 let versionMenuOpen = false;
 let placing = false;
 let pinsVisible = true;
 let showResolved = false;
 let versionFilter = 'all';
 let draft: FilePin | null = null;
 let title = '';
 let description = '';
 let busy = false;
 let error = '';
 let notice = '';

 // Selected feedback & inline thread cache (preserves content during smooth collapse transitions)
 let selectedId = '';
 let detailsById: Record<string, Record<string, any>> = {};
 let loadingDetailId = '';
 let detailReqSeq = 0;
 let showAssigneesForId = '';
 let readyOverflowId = '';
 let overflowTimer: ReturnType<typeof setTimeout> | undefined;
 let headerStuck = false;
 let highlightedCommentId = '';
 let highlightTimer: ReturnType<typeof setTimeout> | undefined;
 let replyingTo: { reportId: string; comment: Record<string, any> } | null = null;

 // Offline queue
 let pendingItems: PendingFeedbackItem[] = [];
 let syncingPending = false;
 let pendingTimer: ReturnType<typeof setInterval> | undefined;

 // Curved SVG pin connector (follows moving rows during expand/collapse)
 let connector = '';
 let frame = 0;
 let peekUntil = 0;

 $: branding = data.branding ?? DEFAULT_BRANDING;
 $: organizationId = data.organization?.id || '';
 $: file = data.file as ProjectFileRecord;
 $: projectId = file.projectId;
 $: proof = data.proof as { _id: string; title: string; proofNumber: number; status: string } | null;
 $: connection = data.connection as Record<string, any> | null;
 $: users = (data.users || []) as Record<string, any>[];
 $: descriptor = mediaDescriptor(file.mediaKind);
 $: backHref = proof ? `/proofs/${proof._id}` : '/folders';
 $: backLabel = proof ? `Proof #${proof.proofNumber}` : 'Files';
 $: jumpPage = pageNumber;

 $: pendingCreates = pendingItems.filter(
  (item): item is PendingCreateReport => item.kind === 'create_report' && item.fileId === file._id
 );
 $: reports = [
  ...pendingCreates.map((item) =>
   pendingCreateToOptimisticReport(item, data.user?._id || '', file.mediaKind, file.mimeType)
  ),
  ...((data.reports || []) as Record<string, any>[])
 ];
 $: resolvedCount = reports.filter((r) => r.status === 'resolved').length;
 $: revisionNumbers = (() => {
  const nums = new Set<number>([file.currentRevision]);
  for (const rev of file.revisions || []) nums.add(rev.revision);
  for (const r of reports) nums.add(r.fileFeedback?.revisionNumber ?? 1);
  return [...nums].sort((a, b) => b - a);
 })();

 $: visibleReports = reports.filter((r) => {
  if (!showResolved && r.status === 'resolved') return false;
  if (versionFilter !== 'all' && String(r.fileFeedback?.revisionNumber ?? 1) !== versionFilter) return false;
  return true;
 });

 $: spatialPins = pinsVisible && !placing
  ? visibleReports.filter((r) => {
     const pin = r.fileFeedback?.pin as FilePin | undefined;
     return pin && typeof pin.x === 'number' && typeof pin.y === 'number';
    })
  : [];

 $: selectedDetail = selectedId ? (detailsById[selectedId] ?? null) : null;
 $: selectedReport = selectedId
  ? (selectedDetail?.report ?? reports.find((r) => r._id === selectedId) ?? null)
  : null;
 $: assignableUsers = users.filter((u) => !u.reviewer);
 $: activeMemberIds = new Set(assignableUsers.filter((u) => !u.guest).map((u) => u._id));

 function reportRecordFor(report: Record<string, any>, cache: Record<string, Record<string, any>>) {
  return cache[report._id]?.report ?? report;
 }

 function commentsFor(report: Record<string, any>, cache: Record<string, Record<string, any>>) {
  return (cache[report._id]?.activity || []).filter((item: any) => !item.kind && !item.deletedAt);
 }

 function commentThreadsFor(report: Record<string, any>, cache: Record<string, Record<string, any>>) {
  const items = (cache[report._id]?.activity || []).filter((item: any) => !item.kind);
  const repliesByParent = new Map<string, Record<string, any>[]>();
  for (const item of items) {
   if (!item.parentId || item.deletedAt) continue;
   const list = repliesByParent.get(item.parentId) ?? [];
   list.push(item);
   repliesByParent.set(item.parentId, list);
  }
  return items
   .filter((item: any) => !item.parentId && (!item.deletedAt || (repliesByParent.get(item._id)?.length ?? 0) > 0))
   .map((root: any) => ({
    root,
    replies: repliesByParent.get(root._id) ?? []
   }));
 }

 function commentAuthorsFor(report: Record<string, any>, cache: Record<string, Record<string, any>>) {
  const items = (cache[report._id]?.activity || []).filter((item: any) => !item.kind);
  return new Map<string, string>(items.map((item: any) => [item._id, item.authorId]));
 }

 function pendingThreadRootId(
  replyToId: string | undefined,
  report: Record<string, any>,
  cache: Record<string, Record<string, any>>
 ) {
  if (!replyToId) return '';
  const items = (cache[report._id]?.activity || []).filter((item: any) => !item.kind);
  const target = items.find((item: any) => item._id === replyToId);
  return target ? (target.parentId ?? target._id) : '';
 }

 function requestedChangesFor(report: Record<string, any>, cache: Record<string, Record<string, any>>) {
  return cache[report._id]?.requestedChanges || [];
 }

 function mentionableFor(report: Record<string, any>, cache: Record<string, Record<string, any>>) {
  return cache[report._id]?.mentionable || data.mentionable || [];
 }

 function pendingCommentsFor(reportId: string, items: PendingFeedbackItem[]) {
  return items.filter((i): i is PendingAddComment => i.kind === 'add_comment' && i.reportId === reportId);
 }

 function resolveBlockReasonFor(report: Record<string, any>, cache: Record<string, Record<string, any>>) {
  const rec = reportRecordFor(report, cache);
  const reqChanges = requestedChangesFor(report, cache);
  const openChanges = reqChanges.filter((i: any) => !i.changeResolvedAt).length;
  const pendingApprovers = pendingApproverIds(rec);
  return resolveBlocker(openChanges, pendingApprovers.length);
 }

 function commentCountFor(
  report: Record<string, any>,
  cache: Record<string, Record<string, any>>,
  items: PendingFeedbackItem[]
 ) {
  const queued = pendingCommentsFor(report._id, items).length;
  if (cache[report._id]) return commentsFor(report, cache).length + queued;
  return (typeof report.commentCount === 'number' ? report.commentCount : 0) + queued;
 }

 function assigneeSummary(ids: string[]) {
  if (!ids.length) return 'Assign';
  const first = userById(ids[0]);
  const label = (first?.firstName || first?.name || first?.username || first?.email || 'Assigned').split(/\s+/)[0];
  return ids.length > 1 ? `${label} +${ids.length - 1}` : label;
 }

 const userById = (id: string) => users.find((u) => u._id === id) || null;
 const person = (id: string) => {
  const found = userById(id);
  return found?.guest
   ? (found.name || 'Guest') + ' · Visitor'
   : found?.name || found?.username || found?.email || 'Unknown user';
 };

 function feedbackNumber(report: Record<string, any>) {
  return report.feedbackNumber ?? '–';
 }

 // --- Curved SVG connector (follows moving inline rows smoothly) ---
 function followConnector(ms = 440) {
  peekUntil = Math.max(peekUntil, performance.now() + ms);
  scheduleConnector();
 }

 function peek() {
  followConnector(320);
 }

 function updateConnector() {
  frame = 0;
  if (performance.now() < peekUntil) scheduleConnector();
  if (typeof document === 'undefined') return;
  const aside = sidebar;
  const pickedEntry = document.querySelector('.viewer-shell .entry.picked');
  headerStuck = Boolean(
   aside &&
    pickedEntry &&
    pickedEntry.getBoundingClientRect().top < aside.getBoundingClientRect().top - 1
  );
  const pin = document.querySelector('.viewer-shell .pin.active');
  const anchor = pickedEntry?.querySelector('.num') ?? null;
  const ws = workspaceEl;
  if (!pin || !anchor || !ws || !aside || aside.offsetTop > ws.offsetTop) {
   connector = '';
   return;
  }
  const p = pin.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  const w = ws.getBoundingClientRect();
  const side = aside.getBoundingClientRect();
  const x = p.right - 1;
  const y = p.y + p.height / 2;
  const endX = a.left + 1;
  const endY = a.y + a.height / 2;
  if (
   p.x + p.width / 2 < w.left ||
   p.x + p.width / 2 > w.right ||
   y < Math.max(0, w.top) ||
   y > Math.min(window.innerHeight, w.bottom) ||
   endY < Math.max(0, side.top) ||
   endY > Math.min(window.innerHeight, side.bottom)
  ) {
   connector = '';
   return;
  }
  const bend = Math.max(40, Math.abs(endX - x) * 0.52);
  connector = `M ${x} ${y} C ${x + bend} ${y}, ${endX - bend} ${endY}, ${endX} ${endY}`;
 }

 function scheduleConnector() {
  if (typeof requestAnimationFrame === 'undefined') return;
  if (!frame) frame = requestAnimationFrame(updateConnector);
 }

 function setExpandedId(id: string) {
  selectedId = id;
  showAssigneesForId = '';
  replyingTo = null;
  clearTimeout(overflowTimer);
  clearTimeout(highlightTimer);
  highlightedCommentId = '';
  readyOverflowId = '';
  if (id) {
   overflowTimer = setTimeout(() => {
    if (selectedId === id) readyOverflowId = id;
   }, 330);
  }
  followConnector(450);
 }

 function jumpToComment(commentId: string) {
  const el = document.getElementById('comment-' + commentId);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  highlightedCommentId = commentId;
  clearTimeout(highlightTimer);
  highlightTimer = setTimeout(() => {
   if (highlightedCommentId === commentId) highlightedCommentId = '';
  }, 1400);
 }

 afterUpdate(scheduleConnector);

 // --- Fast local FileSystemFileHandle resolution from IndexedDB ---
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
    // Handle deduplicated names like 1_cover.png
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

 function enterDriveDisconnected(reason?: string) {
  localState = 'drive_disconnected';
  localReason = reason || 'The connected folder or drive is currently unreachable.';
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
  mediaError = '';
  if (file.status === 'deleted') {
   localState = 'missing';
   localReason = 'This file was removed from the connected folder. Existing feedback and history are preserved.';
   return;
  }
  if (!isFileSystemAccessSupported()) {
   localState = 'unsupported';
   localReason = 'Viewing local files directly requires Chrome, Edge, or another browser supporting the File System Access API.';
   return;
  }

  localState = 'loading';
  try {
   if (file.connectionId) {
    storedConn = await loadConnectionHandle(organizationId, file.connectionId);
    if (!storedConn) {
     localState = 'disconnected';
     localReason = 'Connect your local or shared copy of this folder/file to view it directly.';
     return;
    }
    const primaryHandle = storedConn.kind === 'folder' ? storedConn.directoryHandle : storedConn.fileHandles?.[0];
    if (!primaryHandle) {
     localState = 'disconnected';
     return;
    }
    const perm = await queryHandlePermission(primaryHandle);
    if (perm === 'denied') {
     localState = 'denied';
     localReason = 'Browser read permission was denied.';
     return;
    }
    if (perm !== 'granted') {
     localState = 'needs_permission';
     localReason = 'Click below to renew read-only access to this folder or file.';
     return;
    }
    const probe = await probeConnectionAccess(storedConn);
    if (!probe.ok) {
     if (probe.state === 'needs_permission' || probe.state === 'denied') {
      localState = probe.state;
      localReason = probe.reason || '';
     } else {
      enterDriveDisconnected(probe.reason);
     }
     return;
    }
   } else {
    const storedLegacy = await loadDirectoryHandle(organizationId, file.projectId);
    if (!storedLegacy) {
     localState = 'disconnected';
     localReason = 'Connect your local copy of the project folder to view this file.';
     return;
    }
    legacyDirHandle = storedLegacy.handle;
    const perm = await queryHandlePermission(storedLegacy.handle);
    if (perm === 'denied') {
     localState = 'denied';
     return;
    }
    if (perm !== 'granted') {
     localState = 'needs_permission';
     return;
    }
    const probe = await probeDirectoryAccess(storedLegacy.handle);
    if (!probe.ok) {
     if (probe.state === 'needs_permission' || probe.state === 'denied') {
      localState = probe.state;
      localReason = probe.reason || '';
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
    localState = 'needs_permission';
   } else {
    enterDriveDisconnected((cause as Error)?.message);
   }
  }
 }

 async function openResolvedHandle() {
  try {
   const handle = await resolveFileHandleFromStored();
   if (!handle) {
    localState = 'missing';
    localReason = `Could not find "${file.relativePath}" in the connected folder.`;
    return;
   }
   localFileHandle = handle;
   localState = 'connected';
   localReason = '';
   await loadLocalMedia(handle);
  } catch (cause) {
   const err = cause as { name?: string; message?: string };
   if (err?.name === 'NotFoundError') {
    localState = 'missing';
    localReason = `Could not find "${file.relativePath}" in the connected folder. It may have been moved or renamed.`;
   } else if (err?.name === 'NotAllowedError') {
    localState = 'needs_permission';
    localReason = 'Read permission is needed to open this file.';
   } else {
    enterDriveDisconnected(err?.message || 'Could not read the local file.');
   }
  }
 }

 async function grantAccess() {
  error = '';
  try {
   if (file.connectionId && storedConn) {
    const perm = await requestConnectionPermission(storedConn);
    if (perm === 'granted') {
     await hydrateLocalHandle();
    } else {
     localState = 'denied';
    }
   } else if (legacyDirHandle) {
    const perm = await requestHandlePermission(legacyDirHandle);
    if (perm === 'granted') {
     await hydrateLocalHandle();
    } else {
     localState = 'denied';
    }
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
  const probe = file.connectionId && storedConn
   ? await probeConnectionAccess(storedConn)
   : legacyDirHandle
     ? await probeDirectoryAccess(legacyDirHandle)
     : null;
  if (!probe) {
   localState = 'disconnected';
   return;
  }
  if (!probe.ok) {
   if (probe.state === 'needs_permission' || probe.state === 'denied') {
    clearReconnectTimer();
    localState = probe.state;
    localReason = probe.reason || '';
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

 // --- Local Media Loading (PDF continuous scroll, Image, Video, Audio) ---
 function disposeMedia() {
  if (mediaUrl) {
   URL.revokeObjectURL(mediaUrl);
   mediaUrl = '';
  }
  if (pdfLoadTask) {
   void pdfLoadTask.destroy().catch(() => {});
   pdfLoadTask = undefined;
  }
  doc = undefined;
  canvases = {};
  visibility.clear();
  imgWidth = 0;
  imgHeight = 0;
 }

 async function loadLocalMedia(handle: FileSystemFileHandle) {
  const key = `${file._id}:${file.currentFingerprint}:${file.relativePath}`;
  if (key === loadedFileKey && (doc || mediaUrl)) return;
  loadedFileKey = key;
  disposeMedia();
  mediaLoading = true;
  mediaError = '';
  try {
   const localFile = await handle.getFile();
   if (destroyed || key !== loadedFileKey) return;

   if (file.mediaKind === 'pdf') {
    const [{ getDocument, GlobalWorkerOptions }, workerMod] = await Promise.all([
     import('pdfjs-dist/legacy/build/pdf.mjs'),
     import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
    ]);
    if (destroyed || key !== loadedFileKey) return;
    GlobalWorkerOptions.workerSrc = workerMod.default;
    const assets = new URL('/pdf-assets/', window.location.origin).href;
    const bytes = new Uint8Array(await localFile.arrayBuffer());
    if (destroyed || key !== loadedFileKey) return;
    pdfLoadTask = getDocument({
     data: bytes,
     wasmUrl: assets + 'wasm/',
     cMapUrl: assets + 'cmaps/',
     cMapPacked: true,
     standardFontDataUrl: assets + 'standard_fonts/'
    });
    const loadedDoc = await pdfLoadTask.promise;
    if (destroyed || key !== loadedFileKey) {
     void pdfLoadTask.destroy().catch(() => {});
     return;
    }
    doc = loadedDoc;
    pageNumber = 1;
    void syncFileMeta({ pageCount: loadedDoc.numPages });
    await tick();
    if (data.initialPinId) {
     const target = reports.find((r) => r._id === data.initialPinId);
     if (target) {
      if (target.status === 'resolved') showResolved = true;
      await selectReport(target, true);
     }
    }
   } else if (file.mediaKind === 'image' || file.mediaKind === 'video' || file.mediaKind === 'audio') {
    mediaUrl = URL.createObjectURL(localFile);
    await tick();
    if (data.initialPinId) {
     const target = reports.find((r) => r._id === data.initialPinId);
     if (target) {
      if (target.status === 'resolved') showResolved = true;
      await selectReport(target, true);
     }
    }
   }
  } catch (cause) {
   if (!destroyed) {
    mediaError = (cause as Error)?.message || 'Could not load this file locally.';
   }
  } finally {
   if (!destroyed) mediaLoading = false;
  }
 }

 async function syncFileMeta(meta: ProjectFileMeta) {
  const existing = file.meta || {};
  if (
   (meta.width === undefined || existing.width === meta.width) &&
   (meta.height === undefined || existing.height === meta.height) &&
   (meta.pageCount === undefined || existing.pageCount === meta.pageCount) &&
   (meta.duration === undefined || existing.duration === meta.duration)
  ) return;
  try {
   await api(`projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(file._id)}`, 'PATCH', { meta });
  } catch {
   // Best-effort metadata update.
  }
 }

 // --- PDF & Image navigation / zoom / pinning ---
 function ready(number: number, canvas: HTMLCanvasElement | null) {
  if (canvas) canvases[number] = canvas;
  else delete canvases[number];
  canvases = { ...canvases };
 }

 function visible(number: number, ratio: number) {
  visibility.set(number, ratio);
  const best = [...visibility].sort((a, b) => b[1] - a[1])[0];
  if (best?.[1] > 0) pageNumber = best[0];
 }

 async function navigate(next: number) {
  if (!doc || !Number.isInteger(next) || next < 1 || next > doc.numPages) return;
  pageNumber = next;
  await tick();
  document.getElementById('pdf-page-' + next)?.scrollIntoView({ block: 'start', behavior: 'instant' });
 }

 function resize(amount: number) {
  zoom = Math.max(0.5, Math.min(2, Math.round((zoom + amount) * 100) / 100));
 }

 function placePdfPin(position: PinPosition, number: number) {
  if (!placing || busy) return;
  draft = { ...position, pageNumber: number };
  placing = false;
  setExpandedId('');
  notice = '';
  sidebar?.scrollTo(0, 0);
 }

 function placeImagePin(position: PinPosition) {
  if (!placing || busy) return;
  draft = { ...position };
  placing = false;
  setExpandedId('');
  notice = '';
  sidebar?.scrollTo(0, 0);
 }

 function imagePicker(node: HTMLElement, _active: boolean) {
  const selection = selectArea(
   node,
   node,
   () => placing && Boolean(mediaUrl),
   (_, area) => placeImagePin(area),
   'var(--fn-accent)'
  );
  return {
   update(enabled: boolean) {
    if (!enabled) selection.cancel();
   },
   destroy: selection.destroy
  };
 }

 function handleImageClick(event: MouseEvent) {
  if (!placing || !imageSheetEl) return;
  const rect = imageSheetEl.getBoundingClientRect();
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  placeImagePin({
   x: clamp((event.clientX - rect.left) / rect.width),
   y: clamp((event.clientY - rect.top) / rect.height)
  });
 }

 function handleImageLoad(event: Event) {
  const img = event.currentTarget as HTMLImageElement;
  imgWidth = img.naturalWidth || 800;
  imgHeight = img.naturalHeight || 600;
  // Auto-fit very wide images cleanly on initial open
  if (workspaceEl && imgWidth > 0) {
   const available = Math.max(320, workspaceEl.clientWidth - 64);
   if (imgWidth > available) {
    zoom = Math.max(0.5, Math.min(1, Math.round((available / imgWidth) * 20) / 20));
   }
  }
  void syncFileMeta({ width: img.naturalWidth, height: img.naturalHeight });
 }

 function toggleDropPin() {
  if (localState === 'connected' && descriptor.supportsSpatialPins && (doc || mediaUrl)) {
   placing = !placing;
   if (placing) {
    setExpandedId('');
    notice = '';
    sidebar?.scrollTo(0, 0);
   }
   return;
  }
  // Non-spatial / timestamped / offline note
  const ts = file.mediaKind === 'video'
   ? videoEl?.currentTime
   : file.mediaKind === 'audio'
     ? audioEl?.currentTime
     : undefined;
  draft = {
   x: 0.5,
   y: 0.5,
   ...(file.mediaKind === 'pdf' ? { pageNumber } : {}),
   ...(typeof ts === 'number' && Number.isFinite(ts) ? { timestamp: Math.round(ts * 10) / 10 } : {})
  };
  placing = false;
  setExpandedId('');
  sidebar?.scrollTo(0, 0);
 }

 // --- Screenshot capture (matches extension/src/PdfReview.svelte) ---
 function encodeCanvasScreenshot(
  source: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement,
  srcW: number,
  srcH: number
 ): string | undefined {
  if (!srcW || !srcH) return undefined;
  const shot = document.createElement('canvas');
  for (const limit of [1400, 1000, 700]) {
   const ratio = Math.min(1, limit / Math.max(srcW, srcH));
   shot.width = Math.max(1, Math.round(srcW * ratio));
   shot.height = Math.max(1, Math.round(srcH * ratio));
   const ctx = shot.getContext('2d');
   if (!ctx) return undefined;
   ctx.fillStyle = '#ffffff';
   ctx.fillRect(0, 0, shot.width, shot.height);
   ctx.drawImage(source, 0, 0, shot.width, shot.height);
   const data = shot.toDataURL('image/png');
   if (data.length < 2700000) return data;
  }
  return undefined;
 }

 function captureScreenshotForPin(pin: FilePin | null): string | undefined {
  if (localState !== 'connected') return undefined;
  try {
   if (file.mediaKind === 'pdf') {
    const targetPage = pin?.pageNumber ?? pageNumber;
    const canvas = canvases[targetPage];
    if (!canvas || !canvas.width || !canvas.height) return undefined;
    return encodeCanvasScreenshot(canvas, canvas.width, canvas.height);
   }
   if (file.mediaKind === 'image' && imgEl && imgEl.complete && imgEl.naturalWidth) {
    return encodeCanvasScreenshot(imgEl, imgEl.naturalWidth, imgEl.naturalHeight);
   }
   if (file.mediaKind === 'video' && videoEl && videoEl.videoWidth && videoEl.videoHeight) {
    return encodeCanvasScreenshot(videoEl, videoEl.videoWidth, videoEl.videoHeight);
   }
  } catch {
   return undefined;
  }
  return undefined;
 }

 async function updateSelectedScreenshot(targetReport?: Record<string, any>) {
  const report = targetReport ?? selectedReport;
  if (busy || !report || report._id.startsWith('offline:')) return;
  const existingPin = (report.fileFeedback?.pin as FilePin | undefined) ?? null;
  const screenshot = captureScreenshotForPin(existingPin);
  if (!screenshot) {
   error = file.mediaKind === 'pdf'
    ? 'Wait for this PDF page to finish rendering before updating the screenshot.'
    : 'Wait for this file to finish loading before updating the screenshot.';
   return;
  }
  const sameVersion = report.fileFeedback?.fingerprint === file.currentFingerprint;
  const screenshotPin = sameVersion && existingPin && typeof existingPin.x === 'number' && typeof existingPin.y === 'number'
   ? {
      x: existingPin.x,
      y: existingPin.y,
      ...(existingPin.width !== undefined && existingPin.height !== undefined
       ? { width: existingPin.width, height: existingPin.height }
       : {})
     }
   : undefined;
  busy = true;
  error = '';
  notice = '';
  try {
   await api(`reports/${encodeURIComponent(report._id)}/screenshot`, 'POST', {
    screenshot,
    ...(screenshotPin ? { screenshotPin } : {})
   });
   notice = 'Screenshot saved. View its history in the inbox.';
   await Promise.all([
    fetchReportDetail(report._id),
    invalidate('app:file-viewer'),
    invalidate('app:workspace')
   ]);
  } catch (cause) {
   error = (cause as Error).message || 'Could not update screenshot.';
  } finally {
   busy = false;
  }
 }

 // --- Feedback CRUD + Offline Queue ---
 async function saveDraft(event: SubmitEvent) {
  event.preventDefault();
  if (busy || !title.trim() || !draft) return;
  busy = true;
  error = '';
  notice = '';
  const clientMutationId = createOfflineId('report');
  const screenshot = captureScreenshotForPin(draft);
  const screenshotPin = screenshot
   ? {
      x: draft.x,
      y: draft.y,
      ...(draft.width !== undefined && draft.height !== undefined
       ? { width: draft.width, height: draft.height }
       : {})
     }
   : undefined;
  const payload = {
   projectId,
   ...(file.proofId ? { proofId: file.proofId } : {}),
   title: title.trim(),
   description: description.trim(),
   environment: 'files',
   clientMutationId,
   ...(screenshot ? { screenshot, screenshotPin } : {}),
   fileFeedback: {
    fileId: file._id,
    relativePath: file.relativePath,
    revisionNumber: file.currentRevision,
    fingerprint: file.currentFingerprint,
    pin: draft
   }
  };
  try {
   const result = await defaultSyncExecutor('reports', 'POST', payload);
   if (result.ok) {
    draft = null;
    title = '';
    description = '';
    pinsVisible = true;
    notice = 'Feedback saved.';
    await Promise.all([invalidate('app:file-viewer'), invalidate('app:workspace')]);
    await selectReport(result.data, false, false);
   } else if (isTransientConnectivityError(new Error(result.error), result.status)) {
    const queued: PendingCreateReport = {
     id: clientMutationId,
     organizationId,
     projectId,
     fileId: file._id,
     kind: 'create_report',
     payload,
     createdAt: new Date().toISOString(),
     status: 'pending',
     retryCount: 0,
     lastError: result.error
    };
    await indexedDbFeedbackStorage.put(queued);
    draft = null;
    title = '';
    description = '';
    pinsVisible = true;
    await loadPendingQueue();
    notice = 'Offline — feedback saved locally and will sync automatically when online.';
   } else {
    throw new Error(result.error);
   }
  } catch (cause) {
   error = (cause as Error).message || 'Could not save feedback.';
  } finally {
   busy = false;
  }
 }

 async function fetchReportDetail(reportId: string) {
  if (!reportId || reportId.startsWith('offline:')) return;
  const seq = ++detailReqSeq;
  loadingDetailId = reportId;
  try {
   const res = await api(`reports/${encodeURIComponent(reportId)}?activity=1`);
   if (destroyed) return;
   detailsById = { ...detailsById, [reportId]: res };
   await tick();
   followConnector(360);
  } catch (cause) {
   if (seq === detailReqSeq) error = (cause as Error).message || 'Could not load feedback thread.';
  } finally {
   if (seq === detailReqSeq && loadingDetailId === reportId) loadingDetailId = '';
  }
 }

 async function selectReport(report: Record<string, any>, fromList = false, allowCollapse = false) {
  if (draft) return;
  if (allowCollapse && selectedId === report._id) {
   setExpandedId('');
   return;
  }
  error = '';
  notice = '';
  placing = false;
  setExpandedId(report._id);

  const pin = report.fileFeedback?.pin as FilePin | undefined;
  if (fromList && pin) {
   pinsVisible = true;
   if (file.mediaKind === 'pdf' && pin.pageNumber && doc) {
    await navigate(pin.pageNumber);
   }
  }

  const detailPromise = report._id.startsWith('offline:')
   ? Promise.resolve()
   : fetchReportDetail(report._id);

  await tick();
  if (fromList) {
   document.querySelector('.viewer-shell .pin.active')?.scrollIntoView({
    block: 'center',
    inline: 'center',
    behavior: 'instant'
   });
  } else {
   document.querySelector('.viewer-shell .entry.picked')?.scrollIntoView({
    block: 'nearest',
    behavior: 'smooth'
   });
  }
  followConnector(460);
  await detailPromise;
  if (selectedId === report._id) {
   await tick();
   document.querySelector('.viewer-shell .entry.picked')?.scrollIntoView({
    block: 'nearest',
    behavior: 'smooth'
   });
   followConnector(320);
  }
 }

 async function updateReportById(report: Record<string, any>, values: Record<string, unknown>) {
  if (!report || report._id.startsWith('offline:')) return;
  busy = true;
  error = '';
  try {
   const res = await defaultSyncExecutor('reports/' + report._id, 'PATCH', values);
   if (res.ok) {
    if (values.status === 'resolved' && !showResolved && selectedId === report._id) {
     setExpandedId('');
    }
    await Promise.all([
     fetchReportDetail(report._id),
     invalidate('app:file-viewer'),
     invalidate('app:workspace')
    ]);
   } else if (isTransientConnectivityError(new Error(res.error), res.status)) {
    await indexedDbFeedbackStorage.put({
     id: createOfflineId('update'),
     organizationId,
     projectId,
     fileId: file._id,
     reportId: report._id,
     kind: 'update_report',
     payload: values,
     createdAt: new Date().toISOString(),
     status: 'pending',
     retryCount: 0,
     lastError: res.error
    });
    await loadPendingQueue();
    notice = 'Update saved locally and will sync when online.';
   } else {
    throw new Error(res.error);
   }
  } catch (cause) {
   error = (cause as Error).message || 'Could not update feedback.';
  } finally {
   busy = false;
  }
 }

 async function postCommentFor(
  report: Record<string, any>,
  body: string,
  replyToId?: string,
  commentAction?: CommentAction
 ) {
  if (!report) return;
  if (report._id.startsWith('offline:')) {
   await indexedDbFeedbackStorage.put({
    id: createOfflineId('comment'),
    organizationId,
    projectId,
    fileId: file._id,
    reportId: report._id,
    kind: 'add_comment',
    payload: { body, replyToId, action: commentAction },
    createdAt: new Date().toISOString(),
    status: 'pending',
    retryCount: 0
   });
   await loadPendingQueue();
   notice = 'Reply queued locally.';
   followConnector(320);
   return;
  }
  const res = await defaultSyncExecutor(`reports/${encodeURIComponent(report._id)}/comments`, 'POST', {
   body,
   replyToId,
   action: commentAction
  });
  if (res.ok) {
   if (replyToId && replyingTo?.comment._id === replyToId) replyingTo = null;
   await Promise.all([
    fetchReportDetail(report._id),
    invalidate('app:file-viewer'),
    invalidate('app:workspace')
   ]);
   if (res.data?._id) {
    await tick();
    document.getElementById('comment-' + res.data._id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
   }
  } else if (isTransientConnectivityError(new Error(res.error), res.status)) {
   await indexedDbFeedbackStorage.put({
    id: createOfflineId('comment'),
    organizationId,
    projectId,
    fileId: file._id,
    reportId: report._id,
    kind: 'add_comment',
    payload: { body, replyToId, action: commentAction },
    createdAt: new Date().toISOString(),
    status: 'pending',
    retryCount: 0,
    lastError: res.error
   });
   if (replyToId && replyingTo?.comment._id === replyToId) replyingTo = null;
   await loadPendingQueue();
   notice = 'Offline — reply saved locally and will sync automatically.';
   followConnector(320);
  } else {
   throw new Error(res.error);
  }
 }

 async function toggleRequestedChangeFor(report: Record<string, any>, commentId: string, done: boolean) {
  if (!report || report._id.startsWith('offline:')) return;
  try {
   await api(`reports/${encodeURIComponent(report._id)}/comments/${encodeURIComponent(commentId)}/change`, 'POST', { done });
   await Promise.all([fetchReportDetail(report._id), invalidate('app:file-viewer')]);
  } catch (cause) {
   error = (cause as Error).message || 'Could not update requested change.';
  }
 }

 async function loadPendingQueue() {
  if (!organizationId || !projectId) return;
  pendingItems = await indexedDbFeedbackStorage.list(organizationId, projectId);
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
    if (selectedId && outcome.createdReportMap[selectedId]) {
     const mappedId = outcome.createdReportMap[selectedId];
     setExpandedId(mappedId);
     void fetchReportDetail(mappedId);
    }
    notice = `Synced ${outcome.synced} locally saved ${outcome.synced === 1 ? 'item' : 'items'}.`;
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
  mounted = true;
  void hydrateLocalHandle();
  void loadPendingQueue().then(() => retryPendingSync(false));

  document.addEventListener('pin-peek', peek);
  document.addEventListener('scroll', scheduleConnector, true);
  window.addEventListener('resize', scheduleConnector);
  window.addEventListener('online', handleWindowOnline);
  const ro = new ResizeObserver(scheduleConnector);
  if (workspaceEl) ro.observe(workspaceEl);
  if (sidebar) ro.observe(sidebar);

  pendingTimer = setInterval(() => {
   if (pendingItems.some((i) => i.status === 'pending')) void retryPendingSync(false);
  }, 15000);

  return () => {
   document.removeEventListener('pin-peek', peek);
   document.removeEventListener('scroll', scheduleConnector, true);
   window.removeEventListener('resize', scheduleConnector);
   window.removeEventListener('online', handleWindowOnline);
   ro.disconnect();
   cancelAnimationFrame(frame);
  };
 });

 onDestroy(() => {
  destroyed = true;
  clearReconnectTimer();
  clearTimeout(overflowTimer);
  clearTimeout(highlightTimer);
  clearInterval(pendingTimer);
  disposeMedia();
 });
</script>

<svelte:head>
 <title>{file.name} · {branding.appName}</title>
</svelte:head>

<svelte:window
 onkeydown={(event) => {
  if (event.key === 'Escape') {
   if (versionMenuOpen) versionMenuOpen = false;
   else if (placing) placing = false;
   else if (replyingTo) replyingTo = null;
   else if (showAssigneesForId) showAssigneesForId = '';
   else if (selectedId && !draft) setExpandedId('');
  }
 }}
 onpointerdown={(event) => {
  if (versionMenuOpen && versionMenuEl && !versionMenuEl.contains(event.target as Node)) {
   versionMenuOpen = false;
  }
 }}
/>

<div class="viewer-shell">
 <header class="extension-header">
  <div class="file-info">
   <a class="back-link" href={backHref} title={'Back to ' + backLabel}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
    <span>{backLabel}</span>
   </a>
   <div class="extension-brand"><BrandMark {branding} size="sm" /></div>
   <b title={file.relativePath}>{file.name}</b>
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
  </div>

  {#if doc}
   <nav aria-label="PDF controls">
    <form class="page-jump" onsubmit={(event) => { event.preventDefault(); if (jumpPage !== undefined) void navigate(jumpPage); }}>
     <label>
      Page
      <input aria-label="Page number" type="number" inputmode="numeric" min="1" max={doc.numPages} step="1" required bind:value={jumpPage} />
     </label>
     <span>of {doc.numPages}</span>
    </form>
    <button type="button" class="secondary" aria-label="Zoom out" disabled={busy || zoom <= 0.5} onclick={() => resize(-0.25)}>
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>
    </button>
    <span>{Math.round(zoom * 100)}%</span>
    <button type="button" class="secondary" aria-label="Zoom in" disabled={busy || zoom >= 2} onclick={() => resize(0.25)}>
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
    </button>
   </nav>
  {:else if file.mediaKind === 'image' && mediaUrl}
   <nav aria-label="Image controls">
    <button type="button" class="secondary" aria-label="Zoom out" disabled={busy || zoom <= 0.5} onclick={() => resize(-0.25)}>
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>
    </button>
    <span>{Math.round(zoom * 100)}%</span>
    <button type="button" class="secondary" aria-label="Zoom in" disabled={busy || zoom >= 2} onclick={() => resize(0.25)}>
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
    </button>
   </nav>
  {/if}

  <div class="header-right">
   {#if localState === 'needs_permission' || localState === 'denied'}
    <button type="button" class="secondary small-action" onclick={grantAccess}>Grant access</button>
   {:else if localState === 'drive_disconnected'}
    <button type="button" class="secondary small-action" onclick={() => void retryReconnect(false)}>Retry drive</button>
   {:else if localState === 'disconnected'}
    <button type="button" class="secondary small-action" onclick={connectLocalCopy}>Connect local copy</button>
   {/if}
   {#if data.user}
    <ProfileMenu user={data.user} siteOwner={data.siteOwner} />
   {/if}
  </div>
 </header>

 {#if error}<p class="top-error" role="alert">{error}</p>{/if}

 <div class="viewer-main">
  <div class="workspace" bind:this={workspaceEl}>
   {#if localState === 'loading' || mediaLoading}
    <section class="load panel">
     <p role="status">Loading {file.name}…</p>
    </section>
   {:else if localState === 'connected' && !mediaError}
    {#if file.mediaKind === 'pdf' && doc}
     {#each Array(doc.numPages) as _, index}
      <LocalPdfPage
       {doc}
       number={index + 1}
       retain={draft?.pageNumber === index + 1}
       {zoom}
       {placing}
       {ready}
       {visible}
       place={placePdfPin}
       failed={(msg) => (error = msg)}
      >
       {#each spatialPins.filter((r) => (r.fileFeedback?.pin?.pageNumber ?? 1) === index + 1) as report (report._id)}
        <PinRectangle position={report.fileFeedback.pin} />
        <button
         type="button"
         use:peekPin
         disabled={Boolean(draft)}
         title="Drag aside to peek underneath"
         class="pin"
         class:active={selectedId === report._id}
         aria-pressed={selectedId === report._id}
         style:left={report.fileFeedback.pin.x * 100 + '%'}
         style:top={report.fileFeedback.pin.y * 100 + '%'}
         aria-label={'Open feedback: ' + report.title}
         onclick={(event) => {
          event.stopPropagation();
          void selectReport(report, false, true);
         }}
        >
         {feedbackNumber(report)}
        </button>
       {/each}
       {#if draft?.pageNumber === index + 1}
        <PinRectangle position={draft} />
        <span class="pin draft" style:left={draft.x * 100 + '%'} style:top={draft.y * 100 + '%'}>+</span>
       {/if}
      </LocalPdfPage>
     {/each}
    {:else if file.mediaKind === 'image' && mediaUrl}
     <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
     <div
      bind:this={imageSheetEl}
      class="sheet image-sheet"
      class:placing
      style:width={imgWidth ? imgWidth * zoom + 'px' : 'auto'}
      use:imagePicker={placing}
      onclick={handleImageClick}
     >
      <img bind:this={imgEl} src={mediaUrl} alt={file.name} onload={handleImageLoad} draggable="false" />
      {#each spatialPins as report (report._id)}
       <PinRectangle position={report.fileFeedback.pin} />
       <button
        type="button"
        use:peekPin
        disabled={Boolean(draft)}
        title="Drag aside to peek underneath"
        class="pin"
        class:active={selectedId === report._id}
        aria-pressed={selectedId === report._id}
        style:left={report.fileFeedback.pin.x * 100 + '%'}
        style:top={report.fileFeedback.pin.y * 100 + '%'}
        aria-label={'Open feedback: ' + report.title}
        onclick={(event) => {
         event.stopPropagation();
         void selectReport(report, false, true);
        }}
       >
        {feedbackNumber(report)}
       </button>
      {/each}
      {#if draft}
       <PinRectangle position={draft} />
       <span class="pin draft" style:left={draft.x * 100 + '%'} style:top={draft.y * 100 + '%'}>+</span>
      {/if}
     </div>
    {:else if file.mediaKind === 'video' && mediaUrl}
     <div class="sheet media-sheet">
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={videoEl} src={mediaUrl} controls></video>
     </div>
    {:else if file.mediaKind === 'audio' && mediaUrl}
     <div class="sheet media-sheet audio-sheet">
      <h3>{file.name}</h3>
      <audio bind:this={audioEl} src={mediaUrl} controls></audio>
     </div>
    {:else}
     <section class="load panel">
      <h1>{file.name}</h1>
      <p class="muted">{file.relativePath} · {formatFileSize(file.size)} · {file.mimeType}</p>
      <p>Inline preview isn’t available for this file format, but you can still add and track feedback in the sidebar.</p>
     </section>
    {/if}
   {:else}
    <section class="load panel">
     {#if localState === 'needs_permission' || localState === 'denied'}
      <h1>Renew local file access</h1>
      <p><code>{file.relativePath}</code></p>
      <p>The file stays on your computer or shared drive — Pindrop only requests read-only permission to display it here.</p>
      <button type="button" onclick={grantAccess}>Grant read-only access</button>
     {:else if localState === 'drive_disconnected'}
      <h1>Drive temporarily disconnected</h1>
      <p><code>{file.relativePath}</code></p>
      <p>{localReason || 'The connected drive or network share is unreachable right now. All feedback and history are preserved.'}</p>
      <button type="button" onclick={() => void retryReconnect(false)}>Retry connection</button>
     {:else if localState === 'disconnected'}
      <h1>Open the local file</h1>
      <p><code>{file.relativePath}</code></p>
      <p>Original files stay local and are never uploaded. Connect your local or shared copy of {file.connectionLabel ? `"${file.connectionLabel}"` : 'this folder'} to view and drop pins.</p>
      <button type="button" onclick={connectLocalCopy}>Connect local {connection?.kind === 'files' ? 'file' : 'folder'}</button>
     {:else if localState === 'missing'}
      <h1>File not found at this path</h1>
      <p><code>{file.relativePath}</code></p>
      <p>{localReason || 'This file was removed or renamed. All previous feedback and revision history remain accessible in the sidebar.'}</p>
      <button type="button" class="secondary" onclick={connectLocalCopy}>Reconnect local copy</button>
     {:else if mediaError}
      <h1>Could not display file</h1>
      <p>{mediaError}</p>
      <button type="button" class="secondary" onclick={() => void hydrateLocalHandle()}>Try again</button>
     {:else}
      <h1>Browser does not support local folder access</h1>
      <p>{localReason}</p>
      <p>You can still review all existing feedback, comments, and revision history in the sidebar.</p>
     {/if}
    </section>
   {/if}
  </div>

  <aside bind:this={sidebar} aria-label="File feedback">
   <div class="ashead">
    <h2>Feedback</h2>
    {#if resolvedCount}
     <label class="showdone">
      <input
       type="checkbox"
       checked={showResolved}
       onchange={(event) => {
        showResolved = event.currentTarget.checked;
        if (!showResolved && selectedReport?.status === 'resolved') {
         setExpandedId('');
        } else {
         followConnector(320);
        }
       }}
      />
      <span>Show resolved ({resolvedCount})</span>
     </label>
    {/if}
   </div>

   {#if pendingItems.filter((i) => i.fileId === file._id).length > 0}
    <div class="offline-box">
     <span>{pendingItems.filter((i) => i.fileId === file._id).length} queued locally</span>
     <button type="button" class="secondary" disabled={syncingPending} onclick={() => void retryPendingSync(true)}>
      {syncingPending ? 'Syncing…' : 'Retry sync'}
     </button>
    </div>
   {/if}

   {#if !draft}
    <div class="pin-actions">
     <button type="button" class="pin-action-btn" disabled={busy} onclick={toggleDropPin}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
       <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0z" />
       <circle cx="12" cy="10" r="2.75" />
      </svg>
      <span>{placing ? 'Cancel pin' : (localState === 'connected' && descriptor.supportsSpatialPins ? 'Drop pin' : 'Add note')}</span>
     </button>
     <button
      type="button"
      class="secondary pin-action-btn"
      disabled={busy || placing || !descriptor.supportsSpatialPins}
      onclick={() => {
       pinsVisible = !pinsVisible;
       followConnector(240);
      }}
     >
      {#if pinsVisible}
       <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 3l18 18M9 5.6A12 12 0 0 1 12 5c6.5 0 10 7 10 7a19 19 0 0 1-3 4M6.2 7C3.4 8.9 2 12 2 12s3.5 7 10 7c1.7 0 3.2-.4 4.5-1M9.8 9.8a3.1 3.1 0 0 0 4.4 4.4" />
       </svg>
       <span>Hide pins</span>
      {:else}
       <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
        <circle cx="12" cy="12" r="3" />
       </svg>
       <span>Show pins</span>
      {/if}
     </button>
    </div>
   {/if}

   {#if notice}<p class="notice" role="status">{notice}</p>{/if}
   {#if placing}<p class="info" role="status">Click to drop a pin or drag to select an area.</p>{/if}

   {#if draft}
    <small class="local-note">The original file stays local. Saved pins include a screenshot of the pinned page or image.</small>
    <form class="draft-form" onsubmit={saveDraft}>
     <h3>
      New pin{#if draft.pageNumber} · Page {draft.pageNumber}{/if}{#if typeof draft.timestamp === 'number'} · {formatTimestamp(draft.timestamp)}{/if}
     </h3>
     <label>
      Title
      <input bind:value={title} required maxlength="200" disabled={busy} />
     </label>
     <label>
      Details
      <textarea bind:value={description} rows="4" maxlength="10000" disabled={busy}></textarea>
     </label>
     <div class="form-actions">
      <button type="submit" disabled={busy || !title.trim()}>{busy ? 'Saving…' : 'Save feedback'}</button>
      <button type="button" class="secondary" disabled={busy} onclick={() => (draft = null)}>Cancel</button>
     </div>
    </form>
   {/if}

   {#snippet storyComment(
    entry: Record<string, any>,
    reportId: string,
    isOffline: boolean,
    authors: Map<string, string>,
    nested: boolean
   )}
    <div
     class="story"
     class:nested
     class:flash={highlightedCommentId === entry._id}
     id={'comment-' + entry._id}
    >
     <span class="story-avatar"><UserAvatar user={userById(entry.authorId)} size={nested ? 22 : 26} /></span>
     <div class="story-head">
      <b>{person(entry.authorId)}</b>
      {#if entry.replyToId && entry.replyToId !== entry.parentId && authors.has(entry.replyToId)}
       <button type="button" class="reply-ref" onclick={() => jumpToComment(entry.replyToId)}>
        to {person(authors.get(entry.replyToId) || '')}
       </button>
      {/if}
      <span class="tiny">{formatDate(entry.createdAt)}{#if entry.editedAt} · edited{/if}</span>
      {#if !isOffline}
       <button
        type="button"
        class="story-reply-btn"
        title="Reply"
        aria-label={'Reply to ' + person(entry.authorId)}
        aria-expanded={replyingTo?.reportId === reportId && replyingTo?.comment._id === entry._id}
        onclick={() => {
         replyingTo =
          replyingTo?.reportId === reportId && replyingTo?.comment._id === entry._id
           ? null
           : { reportId, comment: entry };
         followConnector(320);
        }}
       >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
         <path d="m9 5-7 7 7 7M2 12h11a8 8 0 0 1 8 8" />
        </svg>
       </button>
      {/if}
     </div>
     <div class="msg">
      <CommentMarkdown
       linkImages={Boolean(entry.apiSubmitted)}
       docId={entry._id}
       body={entry.body}
       mentions={entry.mentions || []}
      />
     </div>
    </div>
   {/snippet}

   <div class="items">
    {#each visibleReports as report (report._id)}
     {@const isExpanded = selectedId === report._id}
     {@const isOffline = report._id.startsWith('offline:')}
     {@const rec = reportRecordFor(report, detailsById)}
     {@const repThreads = commentThreadsFor(report, detailsById)}
     {@const repAuthors = commentAuthorsFor(report, detailsById)}
     {@const repReqChanges = requestedChangesFor(report, detailsById)}
     {@const repPendingComments = pendingCommentsFor(report._id, pendingItems)}
     {@const repRootPending = repPendingComments.filter((p) => !pendingThreadRootId(p.payload.replyToId, report, detailsById))}
     {@const repMentionable = mentionableFor(report, detailsById)}
     {@const repAssigneeIds = assigneeIds(rec)}
     {@const repRequiredIds = requiredApproverIds(rec)}
     {@const repApprovals = reportApprovals(rec)}
     {@const repBlockReason = resolveBlockReasonFor(report, detailsById)}
     {@const repResolveBlocked = Boolean(repBlockReason)}
     {@const repCommentCount = commentCountFor(report, detailsById, pendingItems)}
     {@const firstAssignee = repAssigneeIds.length ? userById(repAssigneeIds[0]) : null}

     <article class="entry" class:picked={isExpanded} data-report-id={report._id}>
      <button
       type="button"
       class="trigger"
       class:stuck={isExpanded && headerStuck}
       id={`fb-${report._id}-head`}
       aria-expanded={isExpanded}
       aria-controls={`fb-${report._id}-detail`}
       disabled={Boolean(draft)}
       onclick={() => void selectReport(report, true, true)}
      >
       <span class="num">{feedbackNumber(rec)}</span>
       <span class="tt">{rec.title}</span>
       <span class="carat" aria-hidden="true">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
       </span>
       <span class="labelgrid">
        <span>
         <span class="meta">
          <span class="meta-badge"><StatusBadge status={rec.status} /></span>
          <span>
           {#if rec.fileFeedback?.pin?.pageNumber}
            Page {rec.fileFeedback.pin.pageNumber}
           {:else if typeof rec.fileFeedback?.pin?.timestamp === 'number'}
            {formatTimestamp(rec.fileFeedback.pin.timestamp)}
           {:else if rec.fileFeedback?.pin}
            v{rec.fileFeedback.revisionNumber ?? 1}
           {:else}
            File note
           {/if}
          </span>
          <span class="replies">
           <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a9 9 0 0 1-13 8L3 21l1.65-5a9 9 0 1 1 16.35-4.5Z" /></svg>
           <span>{repCommentCount}</span>
          </span>
         </span>
        </span>
       </span>
      </button>

      <div
       class="bodywrap"
       id={`fb-${report._id}-detail`}
       role="region"
       aria-labelledby={`fb-${report._id}-head`}
       inert={!isExpanded}
      >
       <div class="crop" class:ready={readyOverflowId === report._id}>
        <div class="pane">
         <div class="toolbar">
          {#if !isOffline}
           <label class="chooser">
            <span class="status-pill" data-status={rec.status}>
             <span>{statusLabels[rec.status] || rec.status.replace('_', ' ')}</span>
             <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </span>
            <select
             aria-label="Status"
             value={rec.status}
             disabled={busy}
             onchange={(e) => void updateReportById(rec, { status: e.currentTarget.value })}
            >
             {#each Object.entries(statusLabels) as [value, label]}
              <option {value} disabled={value === 'resolved' && repResolveBlocked}>{label}</option>
             {/each}
            </select>
           </label>

           <button
            type="button"
            class="choice-btn"
            class:open={showAssigneesForId === report._id}
            aria-expanded={showAssigneesForId === report._id}
            onclick={() => {
             showAssigneesForId = showAssigneesForId === report._id ? '' : report._id;
             followConnector(300);
            }}
           >
            {#if firstAssignee}
             <UserAvatar user={firstAssignee} size={19} />
            {:else}
             <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="10" cy="7" r="4" />
              <path d="M2 21a8 8 0 0 1 16 0M19 7v6m-3-3h6" />
             </svg>
            {/if}
            <span>{assigneeSummary(repAssigneeIds)}</span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
           </button>

           <a class="quietbtn hot ml" href={inboxUrl(report._id)}>
            <span>Inbox</span>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 18 18 6M7 6h11v11" /></svg>
           </a>
          {:else}
           <span class="tiny">Pending local sync…</span>
          {/if}
         </div>

         {#if repResolveBlocked && repBlockReason}
          <small class="block-hint">{repBlockReason}</small>
         {/if}

         {#if showAssigneesForId === report._id && !isOffline}
          <div class="assignee-box">
           <AssigneePicker
            users={assignableUsers}
            selectedIds={repAssigneeIds}
            requiredApproverIds={repRequiredIds}
            approvals={repApprovals}
            disabled={busy}
            onChange={(ids) => void updateReportById(rec, { assigneeIds: ids })}
            onToggleRequired={(uid, req) => {
             if (req && !activeMemberIds.has(uid)) return;
             const activeReq = repRequiredIds.filter((id) => activeMemberIds.has(id));
             const next = req ? (activeReq.includes(uid) ? activeReq : [...activeReq, uid]) : activeReq.filter((id) => id !== uid);
             void updateReportById(rec, { requiredApproverIds: next });
            }}
           />
          </div>
         {/if}

         {#if rec.description}
          <div class="copy">
           <CommentMarkdown
            linkImages={Boolean(rec.apiSubmitted || rec.visitorSubmitted)}
            docId={'report-' + report._id}
            body={rec.description}
           />
          </div>
         {/if}

         {#if localState === 'connected' && !isOffline}
          {#if file.mediaKind === 'pdf' && doc && rec.fileFeedback?.pin?.pageNumber && rec.fileFeedback.pin.pageNumber <= doc.numPages}
           {@const targetPage = rec.fileFeedback.pin.pageNumber}
           <div class="recapture-row">
            {#if pageNumber === targetPage}
             <button
              type="button"
              class="quietbtn photoaction"
              disabled={busy || !canvases[targetPage]}
              title={rec.fileFeedback.fingerprint === file.currentFingerprint ? `Captures page ${targetPage}. Earlier screenshots stay in the inbox.` : `Captures page ${targetPage}. This file has changed, so the original marker will be omitted.`}
              onclick={() => void updateSelectedScreenshot(rec)}
             >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
               <path d="M9 4h6l1.7 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3.3z" />
               <circle cx="12" cy="13" r="3.5" />
              </svg>
              <span>Update screenshot</span>
             </button>
            {:else}
             <button
              type="button"
              class="quietbtn photoaction"
              disabled={busy}
              onclick={() => void navigate(targetPage)}
             >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
               <path d="M9 4h6l1.7 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3.3z" />
               <circle cx="12" cy="13" r="3.5" />
              </svg>
              <span>Go to page {targetPage} to update screenshot</span>
             </button>
            {/if}
           </div>
          {:else if (file.mediaKind === 'image' && mediaUrl) || (file.mediaKind === 'video' && mediaUrl)}
           <div class="recapture-row">
            <button
             type="button"
             class="quietbtn photoaction"
             disabled={busy}
             title={rec.fileFeedback?.fingerprint === file.currentFingerprint ? 'Earlier screenshots stay in the inbox.' : 'This file has changed, so the original marker will be omitted.'}
             onclick={() => void updateSelectedScreenshot(rec)}
            >
             <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M9 4h6l1.7 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3.3z" />
              <circle cx="12" cy="13" r="3.5" />
             </svg>
             <span>Update screenshot</span>
            </button>
           </div>
          {/if}
         {/if}

         {#if repReqChanges.length}
          <div class="changes-wrap">
           <RequestedChanges
            items={repReqChanges}
            {person}
            disabled={busy}
            onToggle={(commentId, done) => toggleRequestedChangeFor(rec, commentId, done)}
            onJump={jumpToComment}
           />
          </div>
         {/if}

         {#if loadingDetailId === report._id && !detailsById[report._id]}
          <p class="tiny loading-replies">Loading comments…</p>
         {:else}
          <div class="replyset">
           {#each repThreads as thread (thread.root._id)}
            {@const threadPending = repPendingComments.filter((p) => pendingThreadRootId(p.payload.replyToId, report, detailsById) === thread.root._id)}
            {@const replyActive = Boolean(replyingTo && replyingTo.reportId === report._id && (replyingTo.comment.parentId ?? replyingTo.comment._id) === thread.root._id)}
            <div class="story-thread">
             {#if thread.root.deletedAt}
              <small class="deleted-comment">Comment deleted</small>
             {:else}
              {@render storyComment(thread.root, report._id, isOffline, repAuthors, false)}
             {/if}
             {#if thread.replies.length || threadPending.length || replyActive}
              <div class="story-replies">
               {#each thread.replies as reply (reply._id)}
                {@render storyComment(reply, report._id, isOffline, repAuthors, true)}
               {/each}
               {#each threadPending as pending (pending.id)}
                <div class="story nested pending-comment">
                 <span class="story-avatar"><UserAvatar user={data.user} size={22} /></span>
                 <div class="story-head">
                  <b>{data.user?.name || 'You'}</b>
                  <span class="tiny">Queued · {formatDate(pending.createdAt)}</span>
                 </div>
                 <div class="msg"><p>{pending.payload.body}</p></div>
                </div>
               {/each}
               {#if replyActive && replyingTo}
                {@const target = replyingTo.comment}
                {#key target._id}
                 <div class="inline-reply-composer">
                  <CommentComposer
                   reportId={report._id}
                   mentionable={repMentionable}
                   replyingTo={person(target.authorId)}
                   allowApproval={false}
                   allowChanges={false}
                   cancel={() => {
                    replyingTo = null;
                    followConnector(320);
                   }}
                   submit={(body) => postCommentFor(rec, body, target._id)}
                  />
                 </div>
                {/key}
               {/if}
              </div>
             {/if}
            </div>
           {/each}
           {#each repRootPending as pending (pending.id)}
            <div class="story-thread">
             <div class="story pending-comment">
              <span class="story-avatar"><UserAvatar user={data.user} size={26} /></span>
              <div class="story-head">
               <b>{data.user?.name || 'You'}</b>
               <span class="tiny">Queued · {formatDate(pending.createdAt)}</span>
              </div>
              <div class="msg"><p>{pending.payload.body}</p></div>
             </div>
            </div>
           {/each}
          </div>

          {#if isExpanded || Boolean(detailsById[report._id])}
           <div class="reply-wrap">
            <CommentComposer
             reportId={report._id}
             mentionable={repMentionable}
             allowApproval={false}
             allowChanges={!isOffline}
             submit={(body, commentAction) => postCommentFor(rec, body, undefined, commentAction)}
            />
           </div>
          {/if}
         {/if}
        </div>
       </div>
      </div>
     </article>
    {:else}
     {#if !draft && !placing}
      <p class="empty-msg">
       {resolvedCount ? 'All feedback on this file is resolved.' : 'No feedback yet. Choose Drop pin to start.'}
      </p>
     {/if}
    {/each}
   </div>
  </aside>
 </div>
</div>

{#if connector}
 <svg class="pin-connector" aria-hidden="true">
  <path class="connector-halo" d={connector} />
  <path class="connector-line" d={connector} />
 </svg>
{/if}

<style>
 .viewer-shell {
  display: flex;
  flex-direction: column;
  height: 100dvh;
  background: var(--fn-canvas);
  color: var(--fn-ink);
 }
 header.extension-header {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  gap: 16px;
  align-items: center;
  min-height: 60px;
  padding: 10px 24px;
  background: var(--fn-surface);
  flex: none;
 }
 header.extension-header::after {
  position: absolute;
  content: '';
  inset: auto 0 0;
  height: 1.5px;
  background: repeating-linear-gradient(to right, var(--fn-border) 0 10px, transparent 10px 16px);
 }
 .file-info {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
 }
 .back-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  border-radius: var(--fn-radius);
  color: var(--fn-body);
  text-decoration: none;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  flex: none;
 }
 .back-link:hover {
  background: var(--fn-soft);
  color: var(--fn-ink);
 }
 .extension-brand {
  display: inline-flex;
  align-items: center;
  flex: none;
 }
 .file-info b {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 500;
 }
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
 nav,
 .page-jump,
 .page-jump label {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
 }
 nav {
  justify-content: center;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
 }
 nav button {
  display: inline-grid;
  place-items: center;
  height: 36px;
  padding: 0 10px;
 }
 nav > span {
  min-width: 46px;
  text-align: center;
  font-size: 14px;
 }
 .page-jump {
  padding-right: 16px;
  margin-right: 8px;
  border-right: 1px solid var(--fn-border);
 }
 .page-jump input {
  width: 68px;
  padding: 5px 8px;
  font-size: 15px;
 }
 .header-right {
  grid-column: 3;
  justify-self: end;
  display: flex;
  align-items: center;
  gap: 8px;
 }
 .small-action {
  padding: 7px 12px;
  font-size: 13px;
 }
 .top-error {
  margin: 10px 20px 0;
  color: var(--fn-error-ink);
  font-size: 14px;
 }
 .viewer-main {
  display: grid;
  position: relative;
  grid-template-columns: minmax(0, 1fr) 360px;
  grid-template-rows: minmax(0, 1fr);
  min-height: 0;
  flex: 1;
 }
 .workspace {
  overflow: auto;
  padding: 32px;
 }
 .sheet {
  position: relative;
  margin: 0 auto 24px;
  background: white;
  box-shadow: 0 3px 18px #0003;
  flex-shrink: 0;
 }
 .image-sheet {
  width: fit-content;
  max-width: none;
 }
 .image-sheet img {
  display: block;
  width: 100%;
  height: auto;
  user-select: none;
 }
 .image-sheet.placing {
  cursor: crosshair;
  touch-action: none;
 }
 .media-sheet {
  width: min(880px, 100%);
  padding: 20px;
  border-radius: var(--fn-radius);
 }
 .media-sheet video {
  display: block;
  width: 100%;
  max-height: 75dvh;
  background: #000;
 }
 .audio-sheet audio {
  width: 100%;
  margin-top: 12px;
 }
 .load {
  width: min(650px, calc(100% - 32px));
  margin: 40px auto;
  padding: 24px;
 }
 .load h1 {
  margin-top: 0;
  font-size: 20px;
 }
 aside {
  --fb-speed: 310ms;
  --fb-ease: cubic-bezier(0.23, 0.75, 0.24, 1);
  --aside-pad: 18px;
  padding: 0 var(--aside-pad) var(--aside-pad);
  overflow: auto;
  background: var(--fn-surface);
  border-left: 1px solid var(--fn-border);
 }
 .ashead {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: var(--aside-pad);
  margin-bottom: 12px;
 }
 .ashead h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.025em;
  line-height: 1.3;
 }
 .showdone {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: 12px;
  font-weight: 450;
  color: var(--fn-muted);
  cursor: pointer;
  white-space: nowrap;
 }
 .showdone input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--fn-accent);
 }
 .offline-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  margin-bottom: 12px;
  border-radius: var(--fn-radius);
  border: 1px solid var(--fn-border);
  background: var(--fn-soft);
  font-size: 13px;
 }
 .offline-box button {
  padding: 4px 8px;
  font-size: 12px;
 }
 .pin-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  padding-bottom: 16px;
  margin-bottom: 14px;
  border-bottom: 1px solid var(--fn-border);
 }
 .pin-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 10px;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
 }
 .notice {
  margin: 0 0 10px;
  font-size: 12.5px;
  color: var(--fn-success-ink, #15803d);
  line-height: 1.45;
 }
 .info {
  margin: 0 0 10px;
  font-size: 12.5px;
  color: var(--fn-accent-ink);
  line-height: 1.45;
 }
 .local-note {
  display: block;
  margin: 0 0 10px;
  color: var(--fn-muted);
 }
 .draft-form {
  margin: 0 0 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--fn-border);
 }
 .draft-form h3 {
  margin: 0 0 10px;
  font-size: 15px;
 }
 .draft-form label {
  display: block;
  margin-bottom: 10px;
  font-size: 13px;
  font-weight: 600;
 }
 .draft-form input,
 .draft-form textarea {
  margin-top: 4px;
  width: 100%;
  box-sizing: border-box;
 }
 .form-actions {
  display: flex;
  gap: 8px;
 }
 .items {
  min-width: 0;
 }
 .entry {
  min-width: 0;
  position: relative;
 }
 .entry + .entry {
  margin-top: 10px;
 }
 .trigger {
  display: grid;
  width: 100%;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0 10px;
  text-align: left;
  padding: 11px;
  border: 1px solid var(--fn-border);
  background: var(--fn-surface);
  color: var(--fn-ink);
  border-radius: var(--fn-radius);
  box-shadow: none;
  cursor: pointer;
  transition:
   border-color 0.18s ease,
   background 0.18s ease,
   padding var(--fb-speed) var(--fb-ease);
 }
 .entry:not(.picked) .trigger:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--fn-border) 65%, var(--fn-muted));
  background: var(--fn-soft);
 }
 .entry.picked .trigger {
  position: sticky;
  top: 0;
  z-index: 4;
  border-color: transparent;
  border-radius: 0;
  background: var(--fn-surface);
  padding-inline: 2px;
  box-shadow:
   calc(var(--aside-pad) * -1) 0 0 var(--fn-surface),
   var(--aside-pad) 0 0 var(--fn-surface);
 }
 .entry.picked .trigger.stuck {
  border-bottom-color: var(--fn-border);
  box-shadow:
   calc(var(--aside-pad) * -1) 0 0 var(--fn-surface),
   var(--aside-pad) 0 0 var(--fn-surface),
   0 6px 14px -10px rgba(0, 0, 0, 0.35);
 }
 .trigger:disabled {
  cursor: default;
  opacity: 0.6;
 }
 .num {
  display: inline-grid;
  place-items: center;
  min-width: 24px;
  height: 24px;
  padding: 0 5px;
  border-radius: 50%;
  font: 600 12px/1 var(--fn-font-body, system-ui);
  font-variant-numeric: tabular-nums;
  color: var(--fn-accent-ink);
  background: color-mix(in srgb, var(--fn-accent) 12%, var(--fn-surface));
  flex: none;
  position: relative;
  z-index: 2;
  transition: color 0.2s ease, background 0.2s ease;
 }
 .entry.picked .num {
  color: var(--fn-accent-contrast, #fff);
  background: var(--fn-accent);
 }
 .tt {
  min-width: 0;
  font-weight: 550;
  font-size: 13.5px;
  letter-spacing: -0.02em;
  line-height: 1.35;
  overflow-wrap: anywhere;
 }
 .carat {
  color: var(--fn-muted);
  display: inline-flex;
  transition: transform var(--fb-speed) var(--fb-ease), color 0.2s ease;
 }
 .entry.picked .carat {
  transform: rotate(-180deg);
  color: var(--fn-ink);
 }
 .labelgrid {
  min-width: 0;
  display: grid;
  grid-template-rows: 1fr;
  grid-column: 2 / 4;
 }
 .labelgrid > span {
  min-height: 0;
  overflow: hidden;
 }
 .meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--fn-muted);
  font-weight: 400;
  font-size: 11.5px;
  line-height: 1.3;
  padding-top: 5px;
  transition: padding var(--fb-speed) var(--fb-ease);
 }
 .entry.picked .meta {
  padding-top: 3px;
 }
 .meta-badge {
  display: inline-flex;
  align-items: center;
  overflow: hidden;
  max-width: 135px;
  max-height: 24px;
  transition:
   max-width var(--fb-speed) var(--fb-ease),
   max-height var(--fb-speed) var(--fb-ease),
   opacity 0.13s ease,
   margin var(--fb-speed) var(--fb-ease);
 }
 .entry.picked .meta-badge {
  max-width: 0;
  max-height: 0;
  opacity: 0;
  margin-right: -8px;
 }
 .replies {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-variant-numeric: tabular-nums;
 }
 .bodywrap {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
   grid-template-rows var(--fb-speed) var(--fb-ease),
   opacity 0.14s ease;
 }
 .entry.picked .bodywrap {
  grid-template-rows: 1fr;
  opacity: 1;
  transition:
   grid-template-rows var(--fb-speed) var(--fb-ease),
   opacity 0.21s ease 0.055s;
 }
 .bodywrap > .crop {
  min-height: 0;
  overflow: hidden;
 }
 .entry.picked .crop.ready {
  overflow: visible;
 }
 .pane {
  padding: 2px 3px 12px;
  transform: translateY(-8px);
  transition: transform var(--fb-speed) var(--fb-ease);
  font-size: 13px;
  color: var(--fn-body);
 }
 .entry.picked .pane {
  transform: none;
 }
 .toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
 }
 .chooser {
  position: relative;
  display: inline-flex;
  align-items: center;
  margin: 0;
  border-radius: 7px;
  flex: none;
  cursor: pointer;
 }
 .chooser select {
  opacity: 0;
  width: 100%;
  height: 100%;
  position: absolute;
  inset: 0;
  appearance: none;
  cursor: pointer;
  margin: 0;
  padding: 0;
 }
 .chooser:focus-within {
  outline: 2px solid var(--fn-accent);
  outline-offset: 1px;
 }
 .status-pill {
  --st-color: var(--fn-muted);
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 26px;
  padding: 3px 8px;
  border-radius: 7px;
  font-size: 11.5px;
  font-weight: 550;
  line-height: 1.3;
  white-space: nowrap;
  color: var(--st-color);
  background: color-mix(in srgb, var(--st-color) 11%, var(--fn-surface));
 }
 .status-pill::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  flex: none;
 }
 .status-pill[data-status='open'] {
  --st-color: var(--fn-warning-ink);
 }
 .status-pill[data-status='in_progress'] {
  --st-color: var(--fn-info-ink);
 }
 .status-pill[data-status='changes_required'] {
  --st-color: var(--fn-error-ink);
 }
 .status-pill[data-status='resolved'] {
  --st-color: var(--fn-success-ink);
 }
 .choice-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 26px;
  padding: 3px 7px 3px 5px;
  border: 0;
  border-radius: 7px;
  background: var(--fn-soft);
  color: var(--fn-ink);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.3;
  white-space: nowrap;
  cursor: pointer;
 }
 .choice-btn:hover,
 .choice-btn.open {
  background: color-mix(in srgb, var(--fn-border) 55%, var(--fn-soft));
 }
 .quietbtn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 6px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--fn-muted);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.4;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
 }
 .quietbtn:hover:not(:disabled) {
  color: var(--fn-ink);
  background: var(--fn-soft);
 }
 .quietbtn.hot {
  color: var(--fn-accent-ink);
 }
 .quietbtn.hot:hover {
  color: var(--fn-accent-ink);
  background: color-mix(in srgb, var(--fn-accent) 10%, transparent);
 }
 .ml {
  margin-left: auto;
 }
 .tiny {
  font-size: 11.5px;
  color: var(--fn-muted);
 }
 .block-hint {
  display: block;
  margin-top: 6px;
  font-size: 11.5px;
  color: var(--fn-muted);
 }
 .assignee-box {
  margin: 10px 0 6px;
 }
 .copy {
  margin: 11px 0 6px;
  color: var(--fn-body);
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  --fn-markdown-surface: var(--fn-canvas);
 }
 .copy :global(p:first-child) {
  margin-top: 0;
 }
 .copy :global(p:last-child) {
  margin-bottom: 0;
 }
 .recapture-row {
  margin: 4px 0 2px;
 }
 .quietbtn.photoaction {
  margin-left: -6px;
 }
 .changes-wrap {
  margin-top: 10px;
 }
 .loading-replies {
  margin: 10px 0 0;
 }
 .replyset {
  min-width: 0;
 }
 .story-thread {
  margin-top: 13px;
 }
 .story-thread:first-child {
  border-top: 1px solid var(--fn-border);
  padding-top: 12px;
  margin-top: 10px;
 }
 .story-replies {
  margin: 8px 0 0 12px;
  padding-left: 12px;
  border-left: 2px solid var(--fn-border);
  display: grid;
  gap: 10px;
 }
 .deleted-comment {
  display: block;
  font-size: 12px;
  color: var(--fn-muted);
  font-style: italic;
 }
 .story {
  display: grid;
  grid-template-columns: 26px minmax(0, 1fr);
  gap: 2px 9px;
  align-items: center;
  border-radius: 6px;
  scroll-margin-top: 76px;
  color: var(--fn-body);
  --fn-markdown-surface: var(--fn-canvas);
  transition: background 0.35s ease, box-shadow 0.35s ease;
 }
 .story.nested {
  grid-template-columns: 22px minmax(0, 1fr);
  gap: 2px 8px;
 }
 .story.flash {
  background: color-mix(in srgb, var(--fn-focus) 20%, var(--fn-surface));
  box-shadow:
   0 0 0 6px color-mix(in srgb, var(--fn-focus) 20%, var(--fn-surface)),
   0 0 0 8px var(--fn-focus);
 }
 .story-avatar {
  grid-row: 1 / 3;
  align-self: start;
  margin-top: 1px;
  display: inline-flex;
 }
 .story-head {
  display: flex;
  align-items: center;
  gap: 4px 6px;
  min-width: 0;
  flex-wrap: wrap;
  line-height: 1.45;
 }
 .story-head b {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--fn-ink);
 }
 .reply-ref {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--fn-muted);
  font-size: 11.5px;
  font-weight: 450;
  cursor: pointer;
  line-height: 1.3;
 }
 .reply-ref:hover {
  color: var(--fn-ink);
  text-decoration: underline;
 }
 .story-reply-btn {
  display: inline-grid;
  place-items: center;
  margin-left: auto;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--fn-muted);
  opacity: 0.65;
  cursor: pointer;
  flex: none;
  transition: opacity 0.14s ease, background 0.14s ease, color 0.14s ease;
 }
 .story:hover .story-reply-btn,
 .story-reply-btn:hover,
 .story-reply-btn:focus-visible,
 .story-reply-btn[aria-expanded='true'] {
  opacity: 1;
 }
 .story-reply-btn:hover,
 .story-reply-btn[aria-expanded='true'] {
  background: var(--fn-soft);
  color: var(--fn-ink);
 }
 .inline-reply-composer {
  margin-top: 2px;
 }
 .story .msg {
  grid-column: 2;
  font-size: 12.5px;
  line-height: 1.48;
  overflow-wrap: anywhere;
 }
 .story .msg :global(p:first-child) {
  margin-top: 0;
 }
 .story .msg :global(p:last-child) {
  margin-bottom: 0;
 }
 .pending-comment {
  opacity: 0.75;
 }
 .reply-wrap {
  margin-top: 14px;
 }
 .empty-msg {
  font-size: 13px;
  color: var(--fn-muted);
 }
 .pin-connector {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 10;
  overflow: visible;
 }
 .pin-connector .connector-halo {
  fill: none;
  stroke: color-mix(in srgb, var(--fn-surface) 68%, transparent);
  stroke-width: 3.4;
  stroke-linecap: round;
 }
 .pin-connector .connector-line {
  fill: none;
  stroke: var(--fn-accent);
  stroke-width: 1.7;
  stroke-linecap: round;
  opacity: 0.9;
 }
 .pin {
  position: absolute;
  display: inline-grid;
  place-items: center;
  transform: translate(-50%, -50%);
  min-width: 28px;
  height: 28px;
  padding: 0 5px;
  border-radius: 50%;
  background: var(--fn-accent);
  color: var(--fn-accent-contrast, #fff);
  font: 600 12px/1 var(--fn-font-body, system-ui);
  font-variant-numeric: tabular-nums;
  border: 2px solid var(--fn-accent-contrast, #fff);
  box-shadow: 0 1px 6px #0008;
  cursor: pointer;
  transition: box-shadow 0.2s ease, transform 0.2s ease;
 }
 .pin.active {
  box-shadow:
   0 0 0 2px var(--fn-accent-contrast, #fff),
   0 0 0 7px color-mix(in srgb, var(--fn-accent) 26%, transparent),
   0 2px 6px #0008;
  transform: translate(-50%, -50%) scale(1.08);
 }
 .draft {
  pointer-events: none;
 }
 @media (prefers-reduced-motion: reduce) {
  aside *,
  .pin {
   animation: none !important;
   transition: none !important;
  }
 }
 @media (max-width: 960px) {
  header.extension-header {
   grid-template-columns: minmax(0, 1fr) auto;
   gap: 10px;
  }
  .header-right {
   grid-column: 2;
  }
  nav {
   grid-column: 1 / -1;
   grid-row: 2;
  }
  .viewer-main {
   grid-template-columns: minmax(0, 1fr) 300px;
  }
 }
 @media (max-width: 720px) {
  .viewer-main {
   grid-template-columns: minmax(0, 1fr);
   grid-template-rows: minmax(0, 3fr) minmax(0, 2fr);
  }
  .workspace {
   padding: 16px;
  }
  aside {
   --aside-pad: 16px;
   border: 0;
   border-top: 1px solid var(--fn-border);
   padding: 0 var(--aside-pad) var(--aside-pad);
  }
  .pin-connector {
   display: none;
  }
 }
</style>
