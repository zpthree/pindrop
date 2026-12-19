<script lang="ts">
 import { afterUpdate, onDestroy, onMount, tick } from 'svelte';
 import { invalidate } from '$app/navigation';
 import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
 import BrandMark from '#lib/BrandMark.svelte';
 import ProfileMenu from '#lib/ProfileMenu.svelte';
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

 // Selected feedback & thread detail
 let selectedId = '';
 let selectedDetail: Record<string, any> | null = null;
 let loadingDetail = false;
 let loadedDetailId = '';
 let detailReqSeq = 0;
 let showAssignees = false;

 // Offline queue
 let pendingItems: PendingFeedbackItem[] = [];
 let syncingPending = false;
 let pendingTimer: ReturnType<typeof setInterval> | undefined;

 // Curved SVG pin connector (matches extension/src/PdfReview.svelte)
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

 $: selectedReport = selectedId
  ? (selectedDetail?.report ?? reports.find((r) => r._id === selectedId) ?? null)
  : null;
 $: comments = (selectedDetail?.activity || []).filter((item: any) => !item.kind && !item.deletedAt);
 $: requestedChanges = selectedDetail?.requestedChanges || [];
 $: mentionable = selectedDetail?.mentionable || data.mentionable || [];
 $: pendingCommentsForSelected = selectedId
  ? pendingItems.filter((i): i is PendingAddComment => i.kind === 'add_comment' && i.reportId === selectedId)
  : [];
 $: openChangesCount = requestedChanges.filter((i: any) => !i.changeResolvedAt).length;
 $: selectedAssigneeIds = selectedReport ? assigneeIds(selectedReport) : [];
 $: selectedRequiredIds = selectedReport ? requiredApproverIds(selectedReport) : [];
 $: selectedApprovals = selectedReport ? reportApprovals(selectedReport) : [];
 $: pendingApprovers = selectedReport ? pendingApproverIds(selectedReport) : [];
 $: resolveBlockReason = resolveBlocker(openChangesCount, pendingApprovers.length);
 $: resolveBlocked = selectedReport ? selectedReport.status !== 'resolved' && Boolean(resolveBlockReason) : false;
 $: assignableUsers = users.filter((u) => !u.reviewer);
 $: activeMemberIds = new Set(assignableUsers.filter((u) => !u.guest).map((u) => u._id));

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

 // --- Curved SVG connector (exact port from extension/src/PdfReview.svelte) ---
 function peek() {
  peekUntil = performance.now() + 300;
  scheduleConnector();
 }

 function updateConnector() {
  frame = 0;
  if (performance.now() < peekUntil) scheduleConnector();
  if (typeof document === 'undefined') return;
  const pin = document.querySelector('.viewer-shell .pin.active');
  const anchor = document.querySelector('.viewer-shell .selected-feedback h3');
  const ws = workspaceEl;
  const aside = sidebar;
  if (!pin || !anchor || !ws || !aside || aside.offsetTop > ws.offsetTop) {
   connector = '';
   return;
  }
  const p = pin.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
  const w = ws.getBoundingClientRect();
  const side = aside.getBoundingClientRect();
  const x = p.x + p.width / 2;
  const y = p.y + p.height / 2;
  const endX = a.left;
  const endY = a.y + a.height / 2;
  if (
   x < w.left ||
   x > w.right ||
   y < Math.max(0, w.top) ||
   y > Math.min(window.innerHeight, w.bottom) ||
   endY < Math.max(0, side.top) ||
   endY > Math.min(window.innerHeight, side.bottom)
  ) {
   connector = '';
   return;
  }
  const bend = Math.max(40, Math.abs(endX - x) * 0.45);
  connector = `M ${x} ${y} C ${x + bend} ${y}, ${endX - bend} ${endY}, ${endX} ${endY}`;
 }

 function scheduleConnector() {
  if (typeof requestAnimationFrame === 'undefined') return;
  if (!frame) frame = requestAnimationFrame(updateConnector);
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
  selectedId = '';
  selectedDetail = null;
  notice = '';
  sidebar?.scrollTo(0, 0);
 }

 function placeImagePin(position: PinPosition) {
  if (!placing || busy) return;
  draft = { ...position };
  placing = false;
  selectedId = '';
  selectedDetail = null;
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
    selectedId = '';
    selectedDetail = null;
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
  selectedId = '';
  selectedDetail = null;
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

 async function updateSelectedScreenshot() {
  if (busy || !selectedReport || selectedReport._id.startsWith('offline:')) return;
  const existingPin = (selectedReport.fileFeedback?.pin as FilePin | undefined) ?? null;
  const screenshot = captureScreenshotForPin(existingPin);
  if (!screenshot) {
   error = file.mediaKind === 'pdf'
    ? 'Wait for this PDF page to finish rendering before updating the screenshot.'
    : 'Wait for this file to finish loading before updating the screenshot.';
   return;
  }
  const sameVersion = selectedReport.fileFeedback?.fingerprint === file.currentFingerprint;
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
   await api(`reports/${encodeURIComponent(selectedReport._id)}/screenshot`, 'POST', {
    screenshot,
    ...(screenshotPin ? { screenshotPin } : {})
   });
   notice = 'Screenshot saved. View its history in the inbox.';
   await Promise.all([
    selectReport(selectedReport, false),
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
    await selectReport(result.data, false);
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

 async function selectReport(report: Record<string, any>, fromList = false) {
  if (draft) return;
  const seq = ++detailReqSeq;
  error = '';
  notice = '';
  placing = false;
  showAssignees = false;
  selectedId = report._id;

  if (report._id.startsWith('offline:')) {
   selectedDetail = null;
   loadedDetailId = '';
   await tick();
   sidebar?.scrollTo(0, 0);
   scheduleConnector();
   return;
  }

  loadingDetail = true;
  loadedDetailId = report._id;
  try {
   const res = await api(`reports/${encodeURIComponent(report._id)}?activity=1`);
   if (seq !== detailReqSeq || selectedId !== report._id || draft || placing) return;
   selectedDetail = res;
   const pin = report.fileFeedback?.pin as FilePin | undefined;
   if (fromList && pin) {
    pinsVisible = true;
    if (file.mediaKind === 'pdf' && pin.pageNumber && doc) {
     await navigate(pin.pageNumber);
    }
   }
   await tick();
   sidebar?.scrollTo(0, 0);
   if (fromList) {
    document.querySelector('.viewer-shell .pin.active')?.scrollIntoView({
     block: 'center',
     inline: 'center',
     behavior: 'instant'
    });
   }
   scheduleConnector();
  } catch (cause) {
   if (seq === detailReqSeq) error = (cause as Error).message || 'Could not load feedback thread.';
  } finally {
   if (seq === detailReqSeq) loadingDetail = false;
  }
 }

 async function updateSelectedReport(values: Record<string, unknown>) {
  if (!selectedReport || selectedReport._id.startsWith('offline:')) return;
  busy = true;
  error = '';
  try {
   const res = await defaultSyncExecutor('reports/' + selectedReport._id, 'PATCH', values);
   if (res.ok) {
    await Promise.all([
     selectReport(selectedReport, false),
     invalidate('app:file-viewer'),
     invalidate('app:workspace')
    ]);
   } else if (isTransientConnectivityError(new Error(res.error), res.status)) {
    await indexedDbFeedbackStorage.put({
     id: createOfflineId('update'),
     organizationId,
     projectId,
     fileId: file._id,
     reportId: selectedReport._id,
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

 async function postComment(body: string, replyToId?: string, commentAction?: CommentAction) {
  if (!selectedReport) return;
  if (selectedReport._id.startsWith('offline:')) {
   await indexedDbFeedbackStorage.put({
    id: createOfflineId('comment'),
    organizationId,
    projectId,
    fileId: file._id,
    reportId: selectedReport._id,
    kind: 'add_comment',
    payload: { body, replyToId, action: commentAction },
    createdAt: new Date().toISOString(),
    status: 'pending',
    retryCount: 0
   });
   await loadPendingQueue();
   notice = 'Reply queued locally.';
   return;
  }
  const res = await defaultSyncExecutor(`reports/${encodeURIComponent(selectedReport._id)}/comments`, 'POST', {
   body,
   replyToId,
   action: commentAction
  });
  if (res.ok) {
   await Promise.all([
    selectReport(selectedReport, false),
    invalidate('app:file-viewer'),
    invalidate('app:workspace')
   ]);
  } else if (isTransientConnectivityError(new Error(res.error), res.status)) {
   await indexedDbFeedbackStorage.put({
    id: createOfflineId('comment'),
    organizationId,
    projectId,
    fileId: file._id,
    reportId: selectedReport._id,
    kind: 'add_comment',
    payload: { body, replyToId, action: commentAction },
    createdAt: new Date().toISOString(),
    status: 'pending',
    retryCount: 0,
    lastError: res.error
   });
   await loadPendingQueue();
   notice = 'Offline — reply saved locally and will sync automatically.';
  } else {
   throw new Error(res.error);
  }
 }

 async function toggleRequestedChange(commentId: string, done: boolean) {
  if (!selectedReport || selectedReport._id.startsWith('offline:')) return;
  try {
   await api(`reports/${encodeURIComponent(selectedReport._id)}/comments/${encodeURIComponent(commentId)}/change`, 'POST', { done });
   await Promise.all([selectReport(selectedReport, false), invalidate('app:file-viewer')]);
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
     selectedId = outcome.createdReportMap[selectedId];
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
         style:left={report.fileFeedback.pin.x * 100 + '%'}
         style:top={report.fileFeedback.pin.y * 100 + '%'}
         aria-label={'Open feedback: ' + report.title}
         onclick={(event) => {
          event.stopPropagation();
          void selectReport(report);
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
        style:left={report.fileFeedback.pin.x * 100 + '%'}
        style:top={report.fileFeedback.pin.y * 100 + '%'}
        aria-label={'Open feedback: ' + report.title}
        onclick={(event) => {
         event.stopPropagation();
         void selectReport(report);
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
   <div class="sidebar-heading">
    <h2>Feedback</h2>
    {#if selectedReport}
     <button type="button" class="secondary" onclick={() => { selectedId = ''; selectedDetail = null; }}>
      Close details
     </button>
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
      <button type="button" disabled={busy} onclick={toggleDropPin}>
       {placing ? 'Cancel pin' : (localState === 'connected' && descriptor.supportsSpatialPins ? 'Drop pin' : 'Add note')}
      </button>
      <button type="button" class="secondary" disabled={busy || placing || !descriptor.supportsSpatialPins} onclick={() => (pinsVisible = !pinsVisible)}>
       {pinsVisible ? 'Hide pins' : 'Show pins'}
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

    {#if selectedReport}
     <section class="selected-feedback">
      <h3><span class="feedback-number">{feedbackNumber(selectedReport)}</span> {selectedReport.title}</h3>
      <div class="selected-controls">
       {#if !selectedReport._id.startsWith('offline:')}
        <select
         aria-label="Status"
         value={selectedReport.status}
         disabled={busy}
         onchange={(e) => void updateSelectedReport({ status: e.currentTarget.value })}
        >
         {#each Object.entries(statusLabels) as [value, label]}
          <option {value} disabled={value === 'resolved' && resolveBlocked}>{label}</option>
         {/each}
        </select>
        <button type="button" class="secondary tiny-ctrl" onclick={() => (showAssignees = !showAssignees)}>
         Assignees ({selectedAssigneeIds.length})
        </button>
        <a class="inbox-link" href={inboxUrl(selectedReport._id)}>Inbox ↗</a>
       {:else}
        <span class="muted">Pending local sync…</span>
       {/if}
      </div>

      {#if resolveBlocked && resolveBlockReason}
       <small class="muted">{resolveBlockReason}</small>
      {/if}

      {#if showAssignees && !selectedReport._id.startsWith('offline:')}
       <div class="assignee-box">
        <AssigneePicker
         users={assignableUsers}
         selectedIds={selectedAssigneeIds}
         requiredApproverIds={selectedRequiredIds}
         approvals={selectedApprovals}
         disabled={busy}
         onChange={(ids) => void updateSelectedReport({ assigneeIds: ids })}
         onToggleRequired={(uid, req) => {
          if (req && !activeMemberIds.has(uid)) return;
          const activeReq = selectedRequiredIds.filter((id) => activeMemberIds.has(id));
          const next = req ? (activeReq.includes(uid) ? activeReq : [...activeReq, uid]) : activeReq.filter((id) => id !== uid);
          void updateSelectedReport({ requiredApproverIds: next });
         }}
        />
       </div>
      {/if}

      {#if selectedReport.description}
       <div class="description">
        <CommentMarkdown
         linkImages={Boolean(selectedReport.apiSubmitted || selectedReport.visitorSubmitted)}
         docId={'report-' + selectedReport._id}
         body={selectedReport.description}
        />
       </div>
      {/if}

      {#if localState === 'connected' && !selectedReport._id.startsWith('offline:')}
       {#if file.mediaKind === 'pdf' && doc && selectedReport.fileFeedback?.pin?.pageNumber && selectedReport.fileFeedback.pin.pageNumber <= doc.numPages}
        {@const targetPage = selectedReport.fileFeedback.pin.pageNumber}
        <div class="recapture-box">
         {#if pageNumber === targetPage}
          <button type="button" class="secondary" disabled={busy || !canvases[targetPage]} onclick={() => void updateSelectedScreenshot()}>
           Update screenshot
          </button>
          <small class="muted">
           Captures page {targetPage}. {selectedReport.fileFeedback.fingerprint === file.currentFingerprint ? 'Earlier screenshots stay in the inbox.' : 'This file has changed, so the original marker will be omitted.'}
          </small>
         {:else}
          <button type="button" class="secondary" disabled={busy} onclick={() => void navigate(targetPage)}>
           Go to page {targetPage} to update screenshot
          </button>
         {/if}
        </div>
       {:else if (file.mediaKind === 'image' && mediaUrl) || (file.mediaKind === 'video' && mediaUrl)}
        <div class="recapture-box">
         <button type="button" class="secondary" disabled={busy} onclick={() => void updateSelectedScreenshot()}>
          Update screenshot
         </button>
         <small class="muted">
          {selectedReport.fileFeedback?.fingerprint === file.currentFingerprint ? 'Earlier screenshots stay in the inbox.' : 'This file has changed, so the original marker will be omitted.'}
         </small>
        </div>
       {/if}
      {/if}

      {#if requestedChanges.length}
       <RequestedChanges
        items={requestedChanges}
        {person}
        disabled={busy}
        onToggle={toggleRequestedChange}
        onJump={() => {}}
       />
      {/if}

      {#if loadingDetail}
       <p class="muted">Loading comments…</p>
      {:else}
       {#each comments as entry (entry._id)}
        <div class="comment">
         <div class="comment-author">
          <strong>{person(entry.authorId)}</strong>
          <small class="muted">{formatDate(entry.createdAt)}</small>
         </div>
         <CommentMarkdown
          linkImages={Boolean(entry.apiSubmitted)}
          docId={entry._id}
          body={entry.body}
          mentions={entry.mentions || []}
         />
        </div>
       {/each}
       {#each pendingCommentsForSelected as pending (pending.id)}
        <div class="comment pending-comment">
         <small class="muted">Queued locally · {formatDate(pending.createdAt)}</small>
         <p>{pending.payload.body}</p>
        </div>
       {/each}

       <div class="reply-wrap">
        <CommentComposer
         reportId={selectedReport._id}
         {mentionable}
         allowApproval={false}
         allowChanges={!selectedReport._id.startsWith('offline:')}
         submit={(body, commentAction) => postComment(body, undefined, commentAction)}
        />
       </div>
      {/if}
     </section>
    {/if}

    {#if resolvedCount}
     <div class="list-filters">
      <label class="toggle">
       <input
        type="checkbox"
        checked={showResolved}
        onchange={(event) => {
         showResolved = event.currentTarget.checked;
         if (!showResolved && selectedReport?.status === 'resolved') {
          selectedId = '';
          selectedDetail = null;
         }
        }}
       />
       Show resolved ({resolvedCount})
      </label>
     </div>
    {/if}

    <div class="reports">
     {#each visibleReports as report (report._id)}
      <button
       type="button"
       class="report secondary"
       class:active={selectedId === report._id}
       aria-pressed={selectedId === report._id}
       disabled={busy || Boolean(draft)}
       onclick={() => void selectReport(report, true)}
      >
       <span class="feedback-number">{feedbackNumber(report)}</span>
       <span class="report-title">{report.title}</span>
       <span class="report-meta">
        <StatusBadge status={report.status} />
        <small>
         {#if report.fileFeedback?.pin?.pageNumber}
          Page {report.fileFeedback.pin.pageNumber}
         {:else if typeof report.fileFeedback?.pin?.timestamp === 'number'}
          {formatTimestamp(report.fileFeedback.pin.timestamp)}
         {:else if report.fileFeedback?.pin}
          v{report.fileFeedback.revisionNumber ?? 1}
         {:else}
          File note
         {/if}
        </small>
       </span>
      </button>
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

{#if connector}<svg class="pin-connector" aria-hidden="true"><path d={connector} /></svg>{/if}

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
  grid-template-columns: minmax(0, 1fr) 340px;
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
  padding: 20px;
  overflow: auto;
  background: var(--fn-surface);
  border-left: 1px solid var(--fn-border);
 }
 .sidebar-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
 }
 .sidebar-heading h2 {
  margin: 0;
  font-size: 18px;
 }
 .sidebar-heading button {
  font-size: 13px;
  padding: 6px 10px;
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
 }
 .pin-actions button {
  padding-inline: 6px;
 }
 .notice {
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--fn-success-ink, #15803d);
 }
 .info {
  margin: 10px 0 0;
  font-size: 13px;
  color: var(--fn-accent-ink);
 }
 .local-note {
  display: block;
  margin: 10px 0 0;
  color: var(--fn-muted);
 }
 .draft-form {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--fn-border);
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
 .selected-feedback,
 .reports {
  border-top: 1px solid var(--fn-border);
  margin-top: 16px;
  padding-top: 10px;
 }
 .selected-feedback h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 10px;
  font-size: 15px;
 }
 .selected-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
 }
 .selected-controls select {
  padding: 5px 8px;
  font-size: 13px;
 }
 .tiny-ctrl {
  padding: 5px 8px;
  font-size: 12px;
 }
 .inbox-link {
  margin-left: auto;
  font-size: 12px;
  color: var(--fn-accent-ink);
  text-decoration: none;
  font-weight: 500;
 }
 .inbox-link:hover {
  text-decoration: underline;
 }
 .assignee-box {
  margin: 8px 0 12px;
 }
 .description,
 .comment {
  color: var(--fn-body);
  --fn-markdown-surface: var(--fn-canvas);
 }
 .description {
  margin: 10px 0;
 }
 .recapture-box {
  display: grid;
  gap: 4px;
  margin: 10px 0;
 }
 .recapture-box button {
  justify-self: start;
  padding: 6px 10px;
  font-size: 13px;
 }
 .comment {
  border-top: 1px solid var(--fn-border);
  padding-top: 10px;
  margin-top: 10px;
 }
 .comment-author {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
  font-size: 13px;
 }
 .pending-comment {
  opacity: 0.75;
 }
 .reply-wrap {
  margin-top: 12px;
 }
 .list-filters {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
 }
 .toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 13px;
 }
 .toggle input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--fn-accent);
 }
 .report {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: 5px 10px;
  text-align: left;
  width: 100%;
  margin-top: 10px;
  padding: 12px;
 }
 .report-title {
  overflow: hidden;
  text-overflow: ellipsis;
 }
 .report-meta {
  grid-column: 2;
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
 }
 .report-meta small {
  margin: 0;
  font-weight: 400;
  color: var(--fn-muted);
 }
 .report:disabled {
  cursor: default;
 }
 .report.active {
  border-color: var(--fn-accent);
  background: var(--fn-soft);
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
 .pin-connector path {
  fill: none;
  stroke: var(--fn-accent-ink);
  stroke-width: 2;
  opacity: 0.8;
 }
 .pin,
 .feedback-number {
  display: inline-grid;
  place-items: center;
  min-width: 26px;
  height: 26px;
  padding: 0 5px;
  border-radius: 50%;
  background: var(--fn-accent);
  color: var(--fn-accent-contrast, #fff);
  font: 600 12px var(--fn-font-body, system-ui);
  vertical-align: middle;
  flex: none;
 }
 .pin {
  position: absolute;
  transform: translate(-50%, -50%);
  min-width: 28px;
  height: 28px;
  border: 2px solid var(--fn-accent-contrast, #fff);
  box-shadow: 0 1px 6px #0008;
  cursor: pointer;
 }
 .pin.active {
  outline: 4px solid color-mix(in srgb, var(--fn-accent) 40%, transparent);
 }
 .draft {
  pointer-events: none;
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
   border: 0;
   border-top: 1px solid var(--fn-border);
   padding: 16px;
  }
  .pin-connector {
   display: none;
  }
 }
</style>
