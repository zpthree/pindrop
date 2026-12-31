<script module lang="ts">
 import { tick as menuTick } from 'svelte';

 export async function focusMenuItem(button: HTMLButtonElement | null, key = 'Home') {
  await menuTick();
  const items = Array.from(button?.parentElement?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]:enabled') ?? []);
  if (!items.length) return;
  const current = items.findIndex(item => item === document.activeElement);
  const last = items.length - 1;
  const next = key === 'Home' ? 0 : key === 'End' ? last :
   key === 'ArrowUp' ? (current <= 0 ? last : current - 1) : (current + 1) % items.length;
  items[next].focus();
 }

 export function menuKey(event: KeyboardEvent, button: HTMLButtonElement | null, setOpen: (open: boolean) => void) {
  if (event.key === 'Tab') {
   setOpen(false);
   button?.focus();
  } else if (event.key === 'Escape') {
   event.preventDefault();
   setOpen(false);
   button?.focus();
  } else if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
   event.preventDefault();
   setOpen(true);
   void focusMenuItem(button, event.key);
  }
 }
</script>

<script lang="ts">
 import '#lib/app/dashboard.css';
 import './canvas.css';
 import { afterUpdate, onDestroy, onMount, tick, type Snippet } from 'svelte';
 import { enhance } from '$app/forms';
 import { invalidate } from '$app/navigation';
 import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
 import BrandMark from '#lib/BrandMark.svelte';
 import ProfileMenu from '#lib/ProfileMenu.svelte';
 import UserAvatar from '#lib/UserAvatar.svelte';
 import CommentMarkdown from '#lib/CommentMarkdown.svelte';
 import { toggleTaskCheckbox } from '#lib/comment-markdown.ts';
 import CommentReactions from '#lib/CommentReactions.svelte';
 import { toggleReactionLocally, type CommentReactionKey } from '#lib/reactions.ts';
 import PinRectangle from '#lib/PinRectangle.svelte';
 import ScreenshotPreview from '#lib/ScreenshotPreview.svelte';
 import AssigneePicker from '#lib/AssigneePicker.svelte';
 import CommentComposer from '#lib/app/CommentComposer.svelte';
 import StatusBadge from '#lib/app/StatusBadge.svelte';
 import { api, issuesUrl } from '#lib/app/api.ts';
 import {
  assigneeIds,
  formatDate,
  formatDueDate,
  reportApprovals,
  requiredApproverIds,
  statusLabels
 } from '#lib/app/feedback.ts';
 import { DEFAULT_BRANDING, type PublicBranding } from '#lib/branding.ts';
 import { theme } from '#lib/theme.ts';
 import { peekPin } from '#lib/peek-pin.ts';
 import { selectArea, type PinPosition } from '#lib/pin-selection.ts';
 import { fileViewerUrl, formatFileSize, formatTimestamp, type FilePin, type ProofFileRevision } from '#lib/file-feedback.ts';
 import { mediaDescriptor } from '#lib/files/registry.ts';
 import PdfPage from '#lib/files/components/PdfPage.svelte';
 import { createPdfLoadTask, encodeCanvasScreenshot } from './media.ts';
 import VideoProofPlayer from './VideoProofPlayer.svelte';
 import {
  clampSeekTime,
  selectVideoTimelinePins,
  shouldSeekMediaOnSelect
 } from './video-timeline.ts';
 import {
  assigneeSummary,
  commentAuthorsFor,
  commentCountFor,
  commentThreadsFor,
  feedbackFileId,
  reportRecordFor,
  resolveBlockReasonFor,
  type ViewerFile,
  type ViewerMediaSource
 } from './threads.ts';

 export let mode: 'workspace' | 'review' = 'workspace';
 export let branding: PublicBranding = DEFAULT_BRANDING;
 export let file: ViewerFile;
 export let mediaSource: ViewerMediaSource;
 export let account: string | undefined = undefined;
 export let user: ({ _id: string; email: string; name?: string; role?: string; username?: string; avatarUrl?: string | null; avatarColor?: string | null; guest?: boolean } & Record<string, any>) | null = null;
 export let siteOwner = false;
 export let showBilling = false;
 export let backHref = '';
 export let backLabel = '';
 export let breadcrumbs: { label: string; href?: string; title?: string }[] = [];
 export let reports: Record<string, any>[] = [];
 export let history: ProofFileRevision[] = [];
 export let proofId: string | undefined = undefined;
 export let users: Record<string, any>[] = [];
 export let mentionable: Record<string, any>[] = [];
 export let initialPinId = '';
 export let externalError = '';

 // Optional Svelte 5 snippets for host-specific chrome
 export let headerMeta: Snippet | undefined = undefined;
 export let headerActions: Snippet | undefined = undefined;
 export let unavailable: Snippet | undefined = undefined;

 // Optional host callbacks (media retry, refresh)
 export let onRetryMedia: (() => void) | null = null;
 export let onRefresh: (() => Promise<void>) | null = null;

 // External review mode props (when mode === 'review')
 export let reviewerEmail = '';
 export let activeProof: { title?: string } | null = null;
 export let reviewForm: Record<string, any> | null = null;

 let mounted = false;
 let destroyed = false;

 // Media state
 let doc: PDFDocumentProxy | undefined;
 let pdfLoadTask: PDFDocumentLoadingTask | undefined;
 let canvases: Record<number, HTMLCanvasElement> = {};
 const visibility = new Map<number, number>();
 const pdfPageSizes = new Map<number, { width: number; height: number }>();
 const ZOOM_PRESETS = [50, 75, 100, 125, 150, 200] as const;
 const MAX_ZOOM = 2.5;
 let pageNumber = 1;
 let pageInput = '1';
 let pageInputFocused = false;
 let pageInputEl: HTMLInputElement | null = null;
 let zoom = 1;
 let zoomMode: 'page' | 'width' | null = null;
 let zoomMenuOpen = false;
 let zoomPickerEl: HTMLButtonElement | null = null;
 let dockStatus = '';
 let fitTimer: ReturnType<typeof setTimeout> | undefined;
 let activeMediaUrl = '';
 let imgWidth = 0;
 let imgHeight = 0;
 let imageSheetEl: HTMLDivElement | null = null;
 let imgEl: HTMLImageElement | null = null;
 let videoEl: HTMLVideoElement | null = null;
 let videoPlayer: VideoProofPlayer | null = null;
 let audioEl: HTMLAudioElement | null = null;
 let mediaLoading = false;
 let mediaError = '';
 let loadedMediaKey = '';
 let appliedInitialPinId = '';
 let appliedInitialMediaPinId = '';
 let pendingSeek: number | null = null;

 // Sidebar & interaction state
 let sidebar: HTMLElement;
 let workspaceEl: HTMLElement;
 let placing = false;
 let commentsVisible = true;
 let systemDark = false;
 let showResolved = false;
 let currentRevisionOnly = false;
 let draft: FilePin | null = null;
 let draftScreenshot: string | undefined = undefined;
 let draftScreenshotCaptured = false;
 let title = '';
 let description = '';
 let dueDate = '';
 let busy = false;
 let error = '';
 let notice = '';
 let screenshotNotice: { reportId: string; text: string; undoVersion?: number } | null = null;
 let reportNotice: { reportId: string; text: string } | null = null;
 let replyNotice: { reportId: string; text: string } | null = null;

 // Review mode form state
 let reviewSending = false;
 let separateIssue = false;
 let requireChanges = false;
 $: reviewEmail = reviewerEmail;
 let sessionReports: Record<string, any>[] = [];

 // Selected feedback & inline thread cache
 let selectedId = '';
 let hoveredReportId = '';
 let detailsById: Record<string, Record<string, any>> = {};
 let loadingDetailId = '';
 let detailReqSeq = 0;
 const detailRequests = new Map<string, number>();
 let activeFileId = file._id;
 let mediaSequence = 0;
 let showAssigneesForId = '';
 let readyOverflowId = '';
 let overflowTimer: ReturnType<typeof setTimeout> | undefined;
 let headerStuck = false;
 let highlightedCommentId = '';
 let highlightTimer: ReturnType<typeof setTimeout> | undefined;
 let replyingTo: { reportId: string; comment: Record<string, any> } | null = null;
 let reactionBusy: Record<string, boolean> = {};
 let descriptionTaskBusy: Record<string, boolean> = {};
 let commentTaskBusy: Record<string, boolean> = {};

 // Curved SVG pin connector
 let connector = '';
 let frame = 0;
 let peekUntil = 0;

 $: if (activeFileId !== file._id) resetFile(file._id);

 function resetFile(id: string) {
  activeFileId = id;
  loadedMediaKey = appliedInitialPinId = appliedInitialMediaPinId = '';
  pendingSeek = null;
  disposeMedia();
  pageNumber = zoom = 1;
  pageInputFocused = placing = busy = reviewSending = mediaLoading = headerStuck = false;
  showResolved = currentRevisionOnly = separateIssue = requireChanges = false;
  commentsVisible = true;
  draft = replyingTo = null;
  draftScreenshot = undefined;
  draftScreenshotCaptured = false;
  screenshotNotice = reportNotice = replyNotice = null;
  title = description = notice = error = mediaError = dockStatus = connector = '';
  selectedId = hoveredReportId = loadingDetailId = showAssigneesForId = readyOverflowId = highlightedCommentId = '';
  sessionReports = [];
  detailsById = {};
  reactionBusy = {};
  detailRequests.clear();
  detailReqSeq++;
  reviewEmail = reviewerEmail;
  clearTimeout(fitTimer);
  clearTimeout(overflowTimer);
  clearTimeout(highlightTimer);
 }

 $: descriptor = mediaDescriptor(file.mediaKind);
 $: effectiveTheme = $theme === 'system' ? (systemDark ? 'dark' : 'light') : $theme;
 $: isMediaReady = mediaSource.status === 'ready' && !mediaError;
 $: isReviewMode = mode === 'review';
 $: breadcrumbItems = breadcrumbs.length
  ? breadcrumbs
  : backHref && backLabel
    ? [{ label: backLabel, href: backHref }]
    : [];
 $: isProofCommentMode = Boolean(activeProof) && !separateIssue && !draft;
 $: minZoom = file.mediaKind === 'image' ? 0.1 : 0.25;
 $: hasDock = isMediaReady && (Boolean(doc) || (file.mediaKind === 'image' && Boolean(activeMediaUrl)));
 $: if (!pageInputFocused) pageInput = String(pageNumber);
 $: supportsPinMode = isMediaReady && descriptor.supportsSpatialPins;
 $: supportsTimelineMode = isMediaReady && descriptor.supportsTimeline;
 $: canSpatialPin = supportsPinMode && !mediaLoading && Boolean(doc || activeMediaUrl);
 $: canTimelinePin = supportsTimelineMode && !mediaLoading && Boolean(activeMediaUrl);
 $: canUsePinTool = supportsPinMode ? canSpatialPin : supportsTimelineMode ? canTimelinePin : !isReviewMode;
 $: pinToolActive = placing || (!isReviewMode && Boolean(draft));
 $: pinToolLabel = isReviewMode
  ? supportsTimelineMode
    ? draft
      ? 'Update timestamp'
      : 'Mark timestamp'
    : placing
      ? 'Cancel pin'
      : draft
        ? 'Move pin'
        : 'Drop pin'
  : placing
    ? 'Cancel pin'
    : draft
      ? supportsPinMode
        ? 'Cancel pin'
        : 'Cancel note'
      : supportsPinMode
        ? 'Drop pin'
        : supportsTimelineMode
          ? 'Add timestamp note'
          : 'Add note';
 $: effectiveError = error || externalError;
 $: effectiveReports = isReviewMode ? sessionReports : reports;
 $: revisionByFile = new Map(history.map((revision) => [revision.fileId, revision]));
 $: openRevision = revisionByFile.get(file._id);
 $: scopedReports = isReviewMode || !currentRevisionOnly
  ? effectiveReports
  : effectiveReports.filter((r) => feedbackFileId(r, file._id) === file._id);
 $: resolvedCount = scopedReports.filter((r) => r.status === 'resolved').length;
 $: visibleReports = isReviewMode || showResolved ? scopedReports : scopedReports.filter((r) => r.status !== 'resolved');
 $: if (currentRevisionOnly && selectedId && effectiveReports.some((r) => r._id === selectedId)
  && !scopedReports.some((r) => r._id === selectedId)) {
  setExpandedId('');
 }
 $: spatialPins =
  commentsVisible && !placing
   ? visibleReports.filter((r) => {
      if (feedbackFileId(r, file._id) !== file._id) return false;
      const pin = r.fileFeedback?.pin as FilePin | undefined;
      return pin && typeof pin.x === 'number' && typeof pin.y === 'number';
     })
   : [];
 $: videoTimelinePins =
  file.mediaKind === 'video'
   ? selectVideoTimelinePins(visibleReports, file._id, { commentsVisible })
   : [];
 $: isVideoReady = isMediaReady && file.mediaKind === 'video' && Boolean(activeMediaUrl);
 $: selectedSummary = selectedId ? effectiveReports.find((r) => r._id === selectedId) : null;
 $: selectedReport = selectedSummary
  ? reportRecordFor(selectedSummary, detailsById)
  : detailsById[selectedId]?.report ?? null;
 $: canEditReport = !user?.guest;
 $: assignableUsers = users.filter((u) => !u.reviewer);
 $: activeMemberIds = new Set(assignableUsers.filter((u) => !u.guest).map((u) => u._id));

 $: if (mounted) {
  if (mediaSource.status === 'ready') {
   if (mediaSource.key !== loadedMediaKey) {
    void loadReadyMedia(mediaSource);
   }
  } else {
   if (loadedMediaKey) {
    loadedMediaKey = '';
    disposeMedia();
   }
   mediaLoading = false;
   mediaError = mediaSource.status === 'error' ? mediaSource.message : '';
  }
 }

 $: if (mounted && mediaSource.status !== 'loading' && !mediaLoading) {
  void applyInitialPinIfNeeded(initialPinId, effectiveReports, isMediaReady, Boolean(videoEl || audioEl));
 }

 $: if (pendingSeek !== null && file.mediaKind === 'video' && videoEl && videoEl.readyState >= 1) {
  applyPendingSeekTo(videoEl);
 }

 $: if (pendingSeek !== null && file.mediaKind === 'audio' && audioEl && audioEl.readyState >= 1) {
  applyPendingSeekTo(audioEl);
 }

 function filterRevisions(current: boolean) {
  currentRevisionOnly = current;
  followConnector(320);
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

 function mentionableFor(report: Record<string, any>, cache: Record<string, Record<string, any>>) {
  return cache[report._id]?.mentionable || mentionable || [];
 }

 async function refreshViewer() {
  if (onRefresh) {
   await onRefresh();
  } else {
   await Promise.all([invalidate('app:file-viewer'), invalidate('app:workspace')]);
  }
 }

 // --- Curved SVG connector ---
 function followConnector(ms = 440) {
  peekUntil = Math.max(peekUntil, performance.now() + ms);
  scheduleConnector();
 }

 function peek() {
  followConnector(320);
 }

 function updateConnector() {
  if (destroyed) return;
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
  if (!commentsVisible || !pin || !anchor || !ws || !aside) {
   connector = '';
   return;
  }
  const w = ws.getBoundingClientRect();
  const side = aside.getBoundingClientRect();
  if (side.width <= 0 || side.top > w.top + 8) {
   connector = '';
   return;
  }
  const p = pin.getBoundingClientRect();
  const a = anchor.getBoundingClientRect();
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

 export function setExpandedId(id: string) {
  selectedId = id;
  showAssigneesForId = '';
  replyingTo = null;
  screenshotNotice = null;
  reportNotice = null;
  replyNotice = null;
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

 export function getSelectedId() {
  return selectedId;
 }

 export function setNotice(message: string) {
  notice = message;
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

 // --- Media loading ---
 function disposeMedia() {
  mediaSequence++;
  clearTimeout(fitTimer);
  activeMediaUrl = '';
  placing = false;
  pendingSeek = null;
  appliedInitialMediaPinId = '';
  if (pdfLoadTask) {
   void pdfLoadTask.destroy().catch(() => {});
   pdfLoadTask = undefined;
  }
  doc = undefined;
  canvases = {};
  visibility.clear();
  pdfPageSizes.clear();
  zoomMode = null;
  zoomMenuOpen = false;
  imgWidth = 0;
  imgHeight = 0;
 }

 async function applyInitialPinIfNeeded(pinId = initialPinId, candidates = effectiveReports, mediaReady = isMediaReady, _mediaBound = Boolean(videoEl || audioEl)) {
  if (destroyed || isReviewMode) return;
  if (!pinId) {
   appliedInitialPinId = appliedInitialMediaPinId = '';
   return;
  }
  const target = candidates.find((r) => r._id === pinId);
  if (!target) return;
  if (mediaReady && file.mediaKind === 'image' && !(imgWidth > 0 && imgHeight > 0)) return;
  const mediaElementReady =
   file.mediaKind === 'video'
    ? Boolean(videoEl)
    : file.mediaKind === 'audio'
      ? Boolean(audioEl)
      : Boolean(doc || activeMediaUrl);
  const mediaReadyNow = mediaReady && !mediaLoading && mediaElementReady;
  if (appliedInitialPinId !== pinId) {
   appliedInitialPinId = pinId;
   if (target.status === 'resolved') showResolved = true;
   appliedInitialMediaPinId = mediaReadyNow ? pinId : '';
   await selectReport(target, true, false, true);
   if (!destroyed && selectedId === pinId && initialPinId === pinId) {
    document.getElementById(`fb-${pinId}-head`)?.focus({ preventScroll: true });
   }
  } else if (mediaReadyNow && appliedInitialMediaPinId !== pinId && selectedId === pinId) {
   appliedInitialMediaPinId = pinId;
   await selectReport(target, true, false, true);
  }
 }

 async function loadReadyMedia(source: Extract<ViewerMediaSource, { status: 'ready' }>) {
  const key = source.key;
  loadedMediaKey = key;
  disposeMedia();
  const sequence = mediaSequence;
  const isCurrent = () => !destroyed && sequence === mediaSequence && key === loadedMediaKey;
  mediaLoading = true;
  mediaError = '';
  try {
   if (file.mediaKind === 'pdf') {
    const taskInput = source.pdfData
     ? { data: source.pdfData }
     : source.pdfUrl
       ? { url: source.pdfUrl }
       : null;
    if (!taskInput) throw new Error('Missing PDF source.');
    const task = await createPdfLoadTask(taskInput);
    if (!isCurrent()) {
     void task.destroy().catch(() => {});
     return;
    }
    pdfLoadTask = task;
    // disposeMedia owns the task once assigned and cancels it on the next load.
    const loadedDoc = await task.promise;
    if (!isCurrent() || pdfLoadTask !== task) return;
    const firstPage = await loadedDoc.getPage(1);
    if (!isCurrent() || pdfLoadTask !== task) return;
    const firstViewport = firstPage.getViewport({ scale: 1 });
    pdfPageSizes.set(1, { width: firstViewport.width, height: firstViewport.height });
    doc = loadedDoc;
    pageNumber = 1;
    pageInput = '1';
    zoomMode = 'page';
    const initialZoom = computeFitScale('page');
    if (initialZoom !== null) zoom = initialZoom;
   } else if (file.mediaKind === 'image' || file.mediaKind === 'video' || file.mediaKind === 'audio') {
    activeMediaUrl = source.mediaUrl || '';
   }
  } catch (cause) {
   if (isCurrent()) {
    if (pdfLoadTask) {
     void pdfLoadTask.destroy().catch(() => {});
     pdfLoadTask = undefined;
    }
    mediaError = (cause as Error)?.message || 'Could not load this file.';
   }
  } finally {
   if (isCurrent()) {
    mediaLoading = false;
    await tick();
    if (isCurrent()) await applyInitialPinIfNeeded();
   }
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

 function onPdfPageSized(number: number, width: number, height: number) {
  pdfPageSizes.set(number, { width, height });
 }

 function currentNaturalSize(): { width: number; height: number } | null {
  if (file.mediaKind === 'pdf' && doc) {
   return pdfPageSizes.get(pageNumber) ?? pdfPageSizes.get(1) ?? null;
  }
  if (file.mediaKind === 'image' && imgWidth > 0 && imgHeight > 0) {
   return { width: imgWidth, height: imgHeight };
  }
  return null;
 }

 function computeFitScale(targetMode: 'page' | 'width'): number | null {
  const size = currentNaturalSize();
  if (!size || !workspaceEl) return null;
  const css = getComputedStyle(workspaceEl);
  const padX = (parseFloat(css.paddingLeft) || 24) + (parseFloat(css.paddingRight) || 24);
  const padTop = parseFloat(css.paddingTop) || 24;
  const padBottom = Math.max(parseFloat(css.paddingBottom) || 0, 76);
  const availW = Math.max(120, workspaceEl.clientWidth - padX);
  const availH = Math.max(120, workspaceEl.clientHeight - padTop - padBottom);
  const raw =
   targetMode === 'width'
    ? availW / size.width
    : Math.min(availW / size.width, availH / size.height);
  const clamped = Math.max(minZoom, Math.min(MAX_ZOOM, raw));
  return Math.round(clamped * 100) / 100;
 }

 function announceDock() {
  const pct = `${Math.round(zoom * 100)}% zoom`;
  dockStatus = doc ? `Page ${pageNumber} of ${doc.numPages}, ${pct}` : pct;
 }

 async function applyFitZoom(targetMode: 'page' | 'width', announce = true) {
  const next = computeFitScale(targetMode);
  if (next === null) return;
  zoomMode = targetMode;
  if (Math.abs(next - zoom) >= 0.005) {
   zoom = next;
   await tick();
  }
  if (announce) announceDock();
  followConnector(320);
 }

 async function setZoomTarget(target: 'page' | 'width' | number) {
  zoomMenuOpen = false;
  const prevZoom = zoom;
  let centerRatioX = 0.5;
  let centerRatioY = 0.5;
  const activeSheet =
   file.mediaKind === 'image' ? imageSheetEl : document.getElementById('pdf-page-' + pageNumber);
  if (workspaceEl && activeSheet) {
   const box = activeSheet.getBoundingClientRect();
   const frame = workspaceEl.getBoundingClientRect();
   if (box.width > 0 && box.height > 0) {
    centerRatioX = (frame.left + workspaceEl.clientWidth / 2 - box.left) / box.width;
    centerRatioY = (frame.top + workspaceEl.clientHeight / 2 - box.top) / box.height;
   }
  }
  if (typeof target === 'string') {
   await applyFitZoom(target, true);
  } else {
   zoomMode = null;
   zoom = Math.max(minZoom, Math.min(MAX_ZOOM, Math.round(target * 100) / 100));
   await tick();
   announceDock();
   followConnector(320);
  }
  if (workspaceEl && activeSheet && Math.abs(zoom - prevZoom) >= 0.005) {
   const now = activeSheet.getBoundingClientRect();
   const frame = workspaceEl.getBoundingClientRect();
   workspaceEl.scrollLeft +=
    now.left + centerRatioX * now.width - frame.left - workspaceEl.clientWidth / 2;
   if (target === 'width' && file.mediaKind === 'image') {
    workspaceEl.scrollTop = 0;
   } else {
    workspaceEl.scrollTop +=
     now.top + centerRatioY * now.height - frame.top - workspaceEl.clientHeight / 2;
   }
  }
 }

 function stepZoom(direction: -1 | 1) {
  const pct = Math.round(zoom * 100);
  const minPct = Math.round(minZoom * 100);
  const maxPct = Math.round(MAX_ZOOM * 100);
  let nextPct: number;
  if (direction < 0) {
   nextPct = pct > 25 ? Math.max(25, (Math.ceil(pct / 25) - 1) * 25) : Math.max(minPct, pct - 5);
  } else {
   nextPct = pct < 25 ? 25 : Math.min(maxPct, (Math.floor(pct / 25) + 1) * 25);
  }
  void setZoomTarget(nextPct / 100);
 }

 function scheduleFitOnResize() {
  scheduleConnector();
  if (!zoomMode) return;
  clearTimeout(fitTimer);
  fitTimer = setTimeout(
   () => {
    if (zoomMode && !destroyed) void applyFitZoom(zoomMode, false);
   },
   file.mediaKind === 'pdf' ? 90 : 16
  );
 }

 async function navigate(next: number) {
  if (!doc || !Number.isInteger(next) || next < 1 || next > doc.numPages) return;
  zoomMenuOpen = false;
  pageNumber = next;
  pageInput = String(next);
  const startedFileId = file._id;
  await tick();
  if (destroyed || file._id !== startedFileId || pageNumber !== next) return;
  document.getElementById('pdf-page-' + next)?.scrollIntoView({ block: 'start', behavior: 'instant' });
  announceDock();
 }

 function commitPageInput() {
  if (!doc) return;
  const parsed = Number.parseInt(pageInput.trim(), 10);
  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= doc.numPages) {
   if (parsed !== pageNumber) void navigate(parsed);
   else pageInput = String(pageNumber);
  } else {
   pageInput = String(pageNumber);
  }
 }

 async function setCommentsVisible(next: boolean) {
  if (commentsVisible === next) return;
  if (!next) placing = false;
  commentsVisible = next;
  zoomMenuOpen = false;
  await tick();
  if (zoomMode) await applyFitZoom(zoomMode, false);
  followConnector(240);
 }

 function handlePinToolClick() {
  zoomMenuOpen = false;
  if (placing) {
   placing = false;
   return;
  }
  if (!isReviewMode && draft) {
   draft = null;
   draftScreenshot = undefined;
   draftScreenshotCaptured = false;
   return;
  }
  if (!commentsVisible) {
   void setCommentsVisible(true);
  }
  toggleDropPin();
 }

 function placePdfPin(position: PinPosition, number: number) {
  if (!placing || busy || reviewSending) return;
  draft = { ...position, pageNumber: number };
  draftScreenshot = undefined;
  draftScreenshotCaptured = false;
  placing = false;
  setExpandedId('');
  notice = '';
  sidebar?.scrollTo(0, 0);
 }

 function placeImagePin(position: PinPosition) {
  if (!placing || busy || reviewSending) return;
  draft = { ...position };
  draftScreenshot = undefined;
  draftScreenshotCaptured = false;
  placing = false;
  setExpandedId('');
  notice = '';
  sidebar?.scrollTo(0, 0);
 }

 function imagePicker(node: HTMLElement, _active: boolean) {
  const selection = selectArea(
   node,
   node,
   () => placing && imgWidth > 0 && imgHeight > 0 && Boolean(activeMediaUrl),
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
  if (!placing || !imageSheetEl || !(imgWidth > 0 && imgHeight > 0)) return;
  const rect = imageSheetEl.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) return;
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  placeImagePin({
   x: clamp((event.clientX - rect.left) / rect.width),
   y: clamp((event.clientY - rect.top) / rect.height)
  });
 }

 async function handleImageLoad(event: Event) {
  const img = event.currentTarget as HTMLImageElement;
  imgWidth = img.naturalWidth || 800;
  imgHeight = img.naturalHeight || 600;
  const fitScale = computeFitScale('page');
  if (fitScale !== null && fitScale < 1) {
   zoomMode = 'page';
   zoom = fitScale;
  } else {
   zoomMode = null;
   zoom = 1;
  }
  await tick();
  if (!destroyed && img === imgEl) await applyInitialPinIfNeeded();
 }

 function captureTimelineDraft() {
  if (!canTimelinePin || busy || reviewSending) return;
  if (!commentsVisible) commentsVisible = true;
  const media = file.mediaKind === 'video' ? videoEl : file.mediaKind === 'audio' ? audioEl : null;
  if (media && !media.paused) media.pause();
  const ts = media?.currentTime;
  const nextDraft: FilePin = {
   x: 0.5,
   y: 0.5,
   ...(typeof ts === 'number' && Number.isFinite(ts) ? { timestamp: Math.round(ts * 10) / 10 } : {})
  };
  draft = nextDraft;
  draftScreenshot = captureScreenshotForPin(nextDraft);
  draftScreenshotCaptured = true;
  placing = false;
  setExpandedId('');
  notice = '';
  void tick().then(() => sidebar?.scrollTo(0, 0));
 }

 function toggleDropPin() {
  if (canSpatialPin) {
   placing = !placing;
   if (placing) {
    setExpandedId('');
    notice = '';
    void tick().then(() => sidebar?.scrollTo(0, 0));
   }
   return;
  }
  if (canTimelinePin) {
   captureTimelineDraft();
   return;
  }
  if (isReviewMode || supportsPinMode) return;
  draft = {
   x: 0.5,
   y: 0.5,
   ...(file.mediaKind === 'pdf' ? { pageNumber } : {})
  };
  draftScreenshot = undefined;
  draftScreenshotCaptured = false;
  placing = false;
  setExpandedId('');
  void tick().then(() => sidebar?.scrollTo(0, 0));
 }

 // --- Screenshot capture ---
 function captureScreenshotForPin(pin: FilePin | null): string | undefined {
  if (!isMediaReady) return undefined;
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
   if (file.mediaKind === 'video' && videoEl && videoEl.readyState >= 2 && !videoEl.seeking && videoEl.videoWidth && videoEl.videoHeight) {
    return encodeCanvasScreenshot(videoEl, videoEl.videoWidth, videoEl.videoHeight);
   }
  } catch {
   return undefined;
  }
  return undefined;
 }

 function createMutationId(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
   ? crypto.randomUUID()
   : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `viewer:${prefix}:${rand}`;
 }

 async function viewerApi(path: string, method: 'POST' | 'PATCH', body: Record<string, unknown>) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (account) headers['X-Feedback-Account'] = account;
  const res = await fetch('/api/' + path, {
   method,
   headers,
   credentials: 'same-origin',
   body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data;
 }

 async function updateSelectedScreenshot(report: Record<string, any>, undoVersion?: number) {
  if (busy || !report.fileFeedback || isReviewMode || !user || user.guest) return;
  const startedFileId = file._id;
  const originalId = report.fileFeedback.fileId;
  const sameFile = originalId === file._id;
  if (!sameFile && (!openRevision || revisionByFile.get(originalId)?.rootId !== openRevision.rootId)) return;
  // The original pin only identifies a page and position in its own file.
  const pin: FilePin | null = sameFile ? report.fileFeedback.pin ?? null : null;
  const pdf = file.mediaKind === 'pdf';
  if (!undoVersion && pdf && pin?.pageNumber && pin.pageNumber !== pageNumber) return;
  const screenshot = undoVersion ? undefined : captureScreenshotForPin(pin);
  if (!undoVersion && !screenshot) {
   error = pdf
    ? 'Wait for this PDF page to finish rendering before updating the screenshot.'
    : 'Wait for this file to finish loading before updating the screenshot.';
   return;
  }
  const screenshotPin = descriptor.supportsSpatialPins && pin
   ? { x: pin.x, y: pin.y, width: pin.width, height: pin.height }
   : undefined;
  const screenshotSource = openRevision
   ? { proofId, fileId: file._id, pageNumber: pdf ? pageNumber : undefined }
   : undefined;
  busy = true;
  error = '';
  screenshotNotice = null;
  try {
   const saved = await api(`reports/${encodeURIComponent(report._id)}/screenshot`, 'POST',
    undoVersion ? { undoVersion } : { screenshot, screenshotPin, screenshotSource });
   if (destroyed || file._id !== startedFileId) return;
   screenshotNotice = {
    reportId: report._id,
    text: undoVersion ? 'Previous screenshot restored.' : openRevision ? 'Screenshot updated.' : 'Screenshot saved. View its history on the issue.',
    undoVersion: openRevision && !undoVersion && saved.version > 1 ? saved.version : undefined
   };
   await Promise.all([fetchReportDetail(report._id), refreshViewer()]);
  } catch (cause) {
   if (destroyed || file._id !== startedFileId) return;
   error = (cause as Error).message || 'Could not update screenshot.';
  } finally {
   if (!destroyed && file._id === startedFileId) busy = false;
  }
 }

 // --- Workspace feedback CRUD ---
 async function saveDraft(event: SubmitEvent) {
  event.preventDefault();
  if (busy || !title.trim() || !draft || isReviewMode) return;
  const startedFileId = file._id;
  busy = true;
  error = '';
  notice = '';
  const clientMutationId = createMutationId('report');
  const screenshot = draftScreenshotCaptured ? draftScreenshot : captureScreenshotForPin(draft);
  const screenshotPin = screenshot && descriptor.supportsSpatialPins
   ? {
      x: draft.x,
      y: draft.y,
      ...(draft.width !== undefined && draft.height !== undefined
       ? { width: draft.width, height: draft.height }
       : {})
     }
   : undefined;
  const fileFeedback = {
   source: 'upload' as const,
   fileId: file._id,
   pin: draft
  };
  const payload = {
   projectId: file.projectId,
   ...(file.proofId ? { proofId: file.proofId } : {}),
   title: title.trim(),
   description: description.trim(),
   environment: 'files',
   ...(canEditReport && dueDate ? { dueDate } : {}),
   clientMutationId,
   ...(screenshot ? { screenshot, screenshotPin } : {}),
   fileFeedback
  };
  try {
   const created = await viewerApi('reports', 'POST', payload);
   if (destroyed || file._id !== startedFileId) return;
   draft = null;
   draftScreenshot = undefined;
   draftScreenshotCaptured = false;
   title = '';
   description = '';
   dueDate = '';
   commentsVisible = true;
   await refreshViewer();
   if (destroyed || file._id !== startedFileId) return;
   await selectReport(created, false, false);
   if (destroyed || file._id !== startedFileId) return;
   notice = 'Issue saved.';
  } catch (cause) {
   if (destroyed || file._id !== startedFileId) return;
   error = (cause as Error).message || 'Could not save issue.';
  } finally {
   if (!destroyed && file._id === startedFileId) busy = false;
  }
 }

 export async function fetchReportDetail(reportId: string) {
  if (!reportId || isReviewMode) return;
  const seq = ++detailReqSeq;
  detailRequests.set(reportId, seq);
  loadingDetailId = reportId;
  try {
   const res = await api(`reports/${encodeURIComponent(reportId)}?activity=1`);
   if (destroyed || detailRequests.get(reportId) !== seq) return;
   detailsById = { ...detailsById, [reportId]: res };
   await tick();
   followConnector(360);
  } catch (cause) {
   if (!destroyed && seq === detailReqSeq) error = (cause as Error).message || 'Could not load issue thread.';
  } finally {
   if (detailRequests.get(reportId) === seq) detailRequests.delete(reportId);
   if (seq === detailReqSeq && loadingDetailId === reportId) loadingDetailId = '';
  }
 }

 function applyPendingSeekTo(media: HTMLMediaElement) {
  if (pendingSeek === null) return;
  const target = pendingSeek;
  pendingSeek = null;
  if (!media.paused) media.pause();
  const clamped = clampSeekTime(target, media.duration);
  if (clamped !== null) {
   media.currentTime = clamped;
   if (file.mediaKind === 'video') videoPlayer?.syncCurrentTime(clamped);
  }
 }

 function seekMedia(media: HTMLMediaElement | null, timestamp: number) {
  if (!Number.isFinite(timestamp) || timestamp < 0) return;
  if (!media) {
   pendingSeek = timestamp;
   return;
  }
  if (!media.paused) media.pause();
  if (media.readyState >= 1) {
   pendingSeek = null;
   const clamped = clampSeekTime(timestamp, media.duration);
   if (clamped !== null) {
    media.currentTime = clamped;
    if (file.mediaKind === 'video') videoPlayer?.syncCurrentTime(clamped);
   }
  } else {
   pendingSeek = timestamp;
  }
 }

 function applyPendingSeek(event: Event) {
  applyPendingSeekTo(event.currentTarget as HTMLMediaElement);
 }

 function jumpToVideoTimestamp(timestamp: number) {
  if (file.mediaKind !== 'video' || !isMediaReady) return;
  seekMedia(videoEl, timestamp);
 }

 async function selectReport(
  report: Record<string, any>,
  fromList = false,
  allowCollapse = false,
  seekTimeline = false
 ) {
  if (draft && !isReviewMode) return;
  const pin = report.fileFeedback?.pin as FilePin | undefined;
  const onCurrentFile = feedbackFileId(report, file._id) === file._id;
  if (allowCollapse && selectedId === report._id) {
   setExpandedId('');
   return;
  }
  if (file.mediaKind === 'video' && !fromList && selectedId === report._id) {
   document.querySelector('.viewer-shell .entry.picked')?.scrollIntoView({
    block: 'nearest',
    behavior: 'smooth'
   });
   return;
  }
  const startedFileId = file._id;
  const stillSelected = () => !destroyed && file._id === startedFileId && selectedId === report._id;
  error = '';
  notice = '';
  placing = false;
  pendingSeek = null;
  if (!fromList && !commentsVisible) commentsVisible = true;
  setExpandedId(report._id);

  if (fromList && onCurrentFile && pin) {
   commentsVisible = true;
   if (file.mediaKind === 'pdf' && pin.pageNumber && doc) {
    await navigate(pin.pageNumber);
    if (!stillSelected()) return;
   } else if (
    typeof pin.timestamp === 'number' &&
    shouldSeekMediaOnSelect(file.mediaKind, { fromList, seekTimeline })
   ) {
    const media = file.mediaKind === 'video' ? videoEl : file.mediaKind === 'audio' ? audioEl : null;
    seekMedia(media, pin.timestamp);
   }
  }

  const detailPromise = isReviewMode ? Promise.resolve() : fetchReportDetail(report._id);

  await tick();
  if (!stillSelected()) return;
  if (fromList && onCurrentFile && file.mediaKind !== 'video') {
   document.querySelector('.viewer-shell .pin.active')?.scrollIntoView({
    block: 'center',
    inline: 'center',
    behavior: 'instant'
   });
  } else if (!fromList) {
   document.querySelector('.viewer-shell .entry.picked')?.scrollIntoView({
    block: 'nearest',
    behavior: 'smooth'
   });
  }
  followConnector(460);
  await detailPromise;
  await tick();
  if (!stillSelected()) return;
  document.querySelector('.viewer-shell .entry.picked')?.scrollIntoView({
   block: 'nearest',
   behavior: 'smooth'
  });
  followConnector(320);
 }

 async function updateReportById(report: Record<string, any>, values: Record<string, unknown>, select?: HTMLSelectElement) {
  if (select && report) select.value = report.status;
  if (busy || !report || isReviewMode) return;
  const startedFileId = file._id;
  busy = true;
  error = '';
  try {
   await viewerApi('reports/' + encodeURIComponent(report._id), 'PATCH', values);
   if (destroyed || file._id !== startedFileId) return;
   if (values.status === 'resolved' && !showResolved && selectedId === report._id) {
    setExpandedId('');
   }
   await Promise.all([fetchReportDetail(report._id), refreshViewer()]);
  } catch (cause) {
   if (destroyed || file._id !== startedFileId) return;
   error = (cause as Error).message || 'Could not update issue.';
  } finally {
   if (!destroyed && file._id === startedFileId) busy = false;
  }
 }

 async function postCommentFor(report: Record<string, any>, body: string, replyToId?: string) {
  if (!report || isReviewMode) return;
  const startedFileId = file._id;
  const payload = { body, replyToId, clientMutationId: createMutationId('comment') };
  replyNotice = null;
  const created = await viewerApi(`reports/${encodeURIComponent(report._id)}/comments`, 'POST', payload);
  if (destroyed || file._id !== startedFileId) return;
  if (replyToId && replyingTo?.comment._id === replyToId) replyingTo = null;
  await Promise.all([fetchReportDetail(report._id), refreshViewer()]);
  if (destroyed || file._id !== startedFileId) return;
  if (created?._id) {
   await tick();
   if (destroyed || file._id !== startedFileId) return;
   document.getElementById('comment-' + created._id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
 }

 async function toggleReportDescriptionTask(report: Record<string, any>, index: number, checked: boolean) {
  if (!user || !canEditReport || isReviewMode || descriptionTaskBusy[report._id]) return;
  const reportId = report._id;
  const prevDetail = detailsById[reportId];
  const current = prevDetail?.report?.description ?? report.description ?? '';
  const next = toggleTaskCheckbox(current, index, checked);
  if (next === null || next === current) return;
  const startedFileId = file._id;
  descriptionTaskBusy = { ...descriptionTaskBusy, [reportId]: true };
  error = '';
  if (prevDetail?.report) {
   detailsById = {
    ...detailsById,
    [reportId]: { ...prevDetail, report: { ...prevDetail.report, description: next } }
   };
  }
  try {
   const updated = await viewerApi('reports/' + encodeURIComponent(reportId), 'PATCH', { description: next });
   if (destroyed || file._id !== startedFileId) return;
   const latestDetail = detailsById[reportId];
   if (latestDetail?.report) {
    detailsById = {
     ...detailsById,
     [reportId]: {
      ...latestDetail,
      report: { ...latestDetail.report, description: typeof updated?.description === 'string' ? updated.description : next }
     }
    };
   }
   await Promise.all([fetchReportDetail(reportId), refreshViewer()]);
  } catch (cause) {
   if (destroyed || file._id !== startedFileId) return;
   const latestDetail = detailsById[reportId];
   if (latestDetail?.report) {
    detailsById = {
     ...detailsById,
     [reportId]: { ...latestDetail, report: { ...latestDetail.report, description: current } }
    };
   }
   error = (cause as Error).message || 'Could not update issue description.';
  } finally {
   const { [reportId]: _done, ...rest } = descriptionTaskBusy;
   descriptionTaskBusy = rest;
  }
 }

 async function toggleCommentTaskFor(reportId: string, comment: Record<string, any>, index: number, checked: boolean) {
  if (!user || isReviewMode || comment.authorId !== user._id) return;
  const commentId = comment._id;
  if (commentTaskBusy[commentId]) return;
  const prevDetail = detailsById[reportId];
  const prevActivity = prevDetail?.activity;
  const current = (Array.isArray(prevActivity) ? prevActivity.find((item: any) => item._id === commentId)?.body : undefined) ?? comment.body ?? '';
  const next = toggleTaskCheckbox(current, index, checked);
  if (next === null || next === current) return;
  const startedFileId = file._id;
  commentTaskBusy = { ...commentTaskBusy, [commentId]: true };
  error = '';
  if (prevDetail && Array.isArray(prevActivity)) {
   detailsById = {
    ...detailsById,
    [reportId]: {
     ...prevDetail,
     activity: prevActivity.map((item: any) => (item._id === commentId ? { ...item, body: next } : item))
    }
   };
  }
  try {
   const updated = await viewerApi(
    `reports/${encodeURIComponent(reportId)}/comments/${encodeURIComponent(commentId)}`,
    'PATCH',
    { body: next, revision: comment.revision ?? 0 }
   );
   if (destroyed || file._id !== startedFileId) return;
   const latestDetail = detailsById[reportId];
   if (latestDetail && Array.isArray(latestDetail.activity)) {
    detailsById = {
     ...detailsById,
     [reportId]: {
      ...latestDetail,
      activity: latestDetail.activity.map((item: any) =>
       item._id === commentId
        ? {
           ...item,
           body: typeof updated?.body === 'string' ? updated.body : next,
           revision: typeof updated?.revision === 'number' ? updated.revision : (item.revision ?? 0) + 1,
           editedAt: updated?.editedAt ?? item.editedAt
          }
        : item
      )
     }
    };
   }
  } catch (cause) {
   if (destroyed || file._id !== startedFileId) return;
   const latestDetail = detailsById[reportId];
   if (latestDetail && Array.isArray(latestDetail.activity)) {
    detailsById = {
     ...detailsById,
     [reportId]: {
      ...latestDetail,
      activity: latestDetail.activity.map((item: any) => (item._id === commentId ? { ...item, body: current } : item))
     }
    };
   }
   error = (cause as Error).message || 'Could not update comment.';
  } finally {
   const { [commentId]: _done, ...rest } = commentTaskBusy;
   commentTaskBusy = rest;
  }
 }

 async function toggleReactionFor(
  reportId: string,
  comment: Record<string, any>,
  reaction: CommentReactionKey,
  active: boolean
 ) {
  if (!reportId || isReviewMode || !user) return;
  const commentId = comment._id;
  const key = commentId;
  if (reactionBusy[key]) return;
  const prevDetail = detailsById[reportId];
  const prevActivity = prevDetail?.activity;
  if (prevDetail && Array.isArray(prevActivity)) {
   const nextActivity = prevActivity.map((item: any) =>
    item._id === commentId
     ? { ...item, reactions: toggleReactionLocally(item.reactions, reaction, user._id, active) }
     : item
   );
   detailsById = { ...detailsById, [reportId]: { ...prevDetail, activity: nextActivity } };
  }
  reactionBusy = { ...reactionBusy, [key]: true };
  try {
   const updated = await api(
    `reports/${encodeURIComponent(reportId)}/comments/${encodeURIComponent(commentId)}/reactions`,
    'POST',
    { reaction, active }
   );
   if (destroyed) return;
   const latestDetail = detailsById[reportId];
   if (latestDetail && Array.isArray(latestDetail.activity)) {
    detailsById = {
     ...detailsById,
     [reportId]: {
      ...latestDetail,
      activity: latestDetail.activity.map((item: any) =>
       item._id === commentId ? { ...item, reactions: updated.reactions } : item
      )
     }
    };
   }
  } catch (cause) {
   if (destroyed) return;
   const current = detailsById[reportId];
   if (Array.isArray(current?.activity)) {
    const activity = current.activity.map((item: any) => item._id === commentId
     ? { ...item, reactions: toggleReactionLocally(item.reactions, reaction, user._id, !active) }
     : item);
    detailsById = { ...detailsById, [reportId]: { ...current, activity } };
   }
   error = (cause as Error).message || 'Could not update reaction.';
  } finally {
   const { [key]: _done, ...rest } = reactionBusy;
   reactionBusy = rest;
  }
 }

 onMount(() => {
  mounted = true;
  const darkQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
  const syncSystemTheme = () => {
   systemDark = Boolean(darkQuery?.matches);
  };
  syncSystemTheme();
  darkQuery?.addEventListener('change', syncSystemTheme);
  document.addEventListener('pin-peek', peek);
  document.addEventListener('scroll', scheduleConnector, true);
  window.addEventListener('resize', scheduleFitOnResize);
  const ro = new ResizeObserver(scheduleFitOnResize);
  if (workspaceEl) ro.observe(workspaceEl);
  if (sidebar) ro.observe(sidebar);

  return () => {
   darkQuery?.removeEventListener('change', syncSystemTheme);
   document.removeEventListener('pin-peek', peek);
   document.removeEventListener('scroll', scheduleConnector, true);
   window.removeEventListener('resize', scheduleFitOnResize);
   ro.disconnect();
   clearTimeout(fitTimer);
   cancelAnimationFrame(frame);
  };
 });

 onDestroy(() => {
  destroyed = true;
  clearTimeout(overflowTimer);
  clearTimeout(highlightTimer);
  clearTimeout(fitTimer);
  disposeMedia();
 });
</script>

<svelte:window
 onkeydown={(event) => {
  const target = event.target as HTMLElement | null;
  if (event.defaultPrevented || target?.closest('dialog, [role="dialog"], [role="menu"], [aria-haspopup="menu"][aria-expanded="true"]')) return;
  if (target !== pageInputEl && target?.closest('input, textarea, select, [contenteditable]')) return;
  if (event.key === 'Escape') {
   if (zoomMenuOpen) {
    event.preventDefault();
    zoomMenuOpen = false;
    zoomPickerEl?.focus();
   } else if (pageInputFocused) {
    pageInput = String(pageNumber);
    pageInputEl?.blur();
   } else if (placing) placing = false;
   else if (replyingTo) replyingTo = null;
   else if (showAssigneesForId) showAssigneesForId = '';
   else if (selectedId && !draft) setExpandedId('');
   return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey || draft || zoomMenuOpen || showAssigneesForId) return;
  if (target === pageInputEl) return;
  if (doc) {
   if (event.key === 'ArrowLeft' && pageNumber > 1 && !busy) {
    event.preventDefault();
    void navigate(pageNumber - 1);
    return;
   }
   if (event.key === 'ArrowRight' && pageNumber < doc.numPages && !busy) {
    event.preventDefault();
    void navigate(pageNumber + 1);
    return;
   }
  }
  if (hasDock && !busy) {
   if ((event.key === '+' || event.key === '=') && zoom < MAX_ZOOM) {
    event.preventDefault();
    stepZoom(1);
   } else if (event.key === '-' && zoom > minZoom) {
    event.preventDefault();
    stepZoom(-1);
   } else if (event.key === '0') {
    event.preventDefault();
    void setZoomTarget('page');
   }
  }
 }}
 onpointerdown={(event) => {
  const target = event.target as HTMLElement | null;
  if (zoomMenuOpen && !target?.closest('[data-zoom-menu]')) {
   zoomMenuOpen = false;
  }
  if (showAssigneesForId && !target?.closest('[data-assignee-popover]')) {
   showAssigneesForId = '';
  }
 }}
/>

<div class="dashboard fullscreen-viewer viewer-shell">
 <header class="extension-header">
  <div class="file-info">
   {#if isReviewMode}
    <div class="extension-brand"><BrandMark {branding} size="sm" /></div>
   {:else}
    <a class="extension-brand" href="/issues" aria-label={branding.appName + ' home'}>
     <BrandMark {branding} size="sm" />
    </a>
   {/if}
   {#if breadcrumbItems.length}
    <nav class="viewer-breadcrumb" aria-label="Breadcrumb">
     {#each breadcrumbItems as crumb, index (`${index}:${crumb.href || crumb.label}`)}
      {@const hideOnMobile = breadcrumbItems.length > 1 && index === 0}
      {#if crumb.href}
       <a
        class="crumb-link"
        class:crumb-root={hideOnMobile}
        href={crumb.href}
        title={crumb.title || crumb.label}
       >
        {crumb.label}
       </a>
      {:else}
       <span class="crumb-text" class:crumb-root={hideOnMobile} title={crumb.title || crumb.label}>
        {crumb.label}
       </span>
      {/if}
      <span class="crumb-sep" class:crumb-root={hideOnMobile} aria-hidden="true">›</span>
     {/each}
     <h1 class="file-title" aria-current="page" title={file.relativePath}>{file.name}</h1>
    </nav>
   {:else}
    <h1 class="file-title" title={file.relativePath}>{file.name}</h1>
   {/if}
   {@render headerMeta?.()}
  </div>

  <div class="header-right">
   {@render headerActions?.()}
   {#if user}
    <ProfileMenu {user} {siteOwner} {showBilling} />
   {/if}
  </div>
 </header>

 {#if effectiveError}<p class="top-error" role="alert">{effectiveError}</p>{/if}

 <div class="viewer-main" class:clean={!commentsVisible}>
  <div class="workspace-stage file-review-canvas">
   <div class="workspace" class:has-dock={hasDock} class:video-workspace={isVideoReady} bind:this={workspaceEl} aria-label="File preview">
    {#if mediaSource.status === 'loading' || mediaLoading || (!mounted && isMediaReady && descriptor.viewerMode !== 'unsupported')}
     <section class="load panel">
      <p role="status">Loading {file.name}…</p>
     </section>
    {:else if isMediaReady}
     {#if file.mediaKind === 'pdf' && doc}
      {#each Array(doc.numPages) as _, index}
       <PdfPage
        {doc}
        number={index + 1}
        retain={draft?.pageNumber === index + 1}
        {zoom}
        {placing}
        {ready}
        {visible}
        sized={onPdfPageSized}
        place={placePdfPin}
        failed={(msg) => (error = msg)}
       >
        {#each spatialPins.filter((r) => (r.fileFeedback?.pin?.pageNumber ?? 1) === index + 1) as report (report._id)}
         <PinRectangle position={report.fileFeedback.pin} />
         <button
          type="button"
          use:peekPin
          disabled={Boolean(draft) && !isReviewMode}
          title="Drag aside to peek underneath"
          class="pin"
          class:active={selectedId === report._id}
          aria-pressed={selectedId === report._id}
          style:left={report.fileFeedback.pin.x * 100 + '%'}
          style:top={report.fileFeedback.pin.y * 100 + '%'}
          aria-label={'Open issue: ' + report.title}
          onclick={(event) => {
           event.stopPropagation();
           void selectReport(report, false, true);
          }}
         >
          {feedbackNumber(report)}
         </button>
        {/each}
        {#if commentsVisible && draft?.pageNumber === index + 1}
         <PinRectangle position={draft} />
         <span class="pin draft" style:left={draft.x * 100 + '%'} style:top={draft.y * 100 + '%'}>+</span>
        {/if}
       </PdfPage>
      {/each}
     {:else if file.mediaKind === 'image' && activeMediaUrl}
      <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
      <div
       bind:this={imageSheetEl}
       class="sheet image-sheet"
       class:placing
       style:width={imgWidth ? imgWidth * zoom + 'px' : 'auto'}
       use:imagePicker={placing}
       onclick={handleImageClick}
      >
       {#key loadedMediaKey}
       <img bind:this={imgEl} src={activeMediaUrl} onerror={() => { placing = false; mediaError = 'Could not load this image.'; }} alt={file.name} onload={handleImageLoad} draggable="false" />
       {/key}
       {#each spatialPins as report (report._id)}
        <PinRectangle position={report.fileFeedback.pin} />
        <button
         type="button"
         use:peekPin
         disabled={Boolean(draft) && !isReviewMode}
         title="Drag aside to peek underneath"
         class="pin"
         class:active={selectedId === report._id}
         aria-pressed={selectedId === report._id}
         style:left={report.fileFeedback.pin.x * 100 + '%'}
         style:top={report.fileFeedback.pin.y * 100 + '%'}
         aria-label={'Open issue: ' + report.title}
         onclick={(event) => {
          event.stopPropagation();
          void selectReport(report, false, true);
         }}
        >
         {feedbackNumber(report)}
        </button>
       {/each}
       {#if commentsVisible && draft}
        <PinRectangle position={draft} />
        <span class="pin draft" style:left={draft.x * 100 + '%'} style:top={draft.y * 100 + '%'}>+</span>
       {/if}
      </div>
     {:else if file.mediaKind === 'video' && activeMediaUrl}
      <VideoProofPlayer
       bind:this={videoPlayer}
       bind:videoEl
       src={activeMediaUrl}
       mediaKey={loadedMediaKey}
       title={file.name}
       pins={videoTimelinePins}
       {selectedId}
       hoveredId={hoveredReportId}
       draftTimestamp={commentsVisible && typeof draft?.timestamp === 'number' ? draft.timestamp : null}
       pinsDisabled={Boolean(draft) && !isReviewMode}
       canAddNote={true}
       addNoteLabel={isReviewMode ? (draft ? 'Update timestamp' : 'Mark timestamp') : (draft ? 'Update time' : 'Add note')}
       addNoteDisabled={busy || reviewSending || !canTimelinePin}
       onSelectPin={(report) => void selectReport(report, false, false)}
       onHoverPin={(id) => (hoveredReportId = id)}
       onCaptureTimestamp={captureTimelineDraft}
       onMetadataLoaded={applyPendingSeekTo}
       onUserPlaybackInteraction={() => (pendingSeek = null)}
       onError={(message) => {
        placing = false;
        mediaError = message;
       }}
      />
     {:else if file.mediaKind === 'audio' && activeMediaUrl}
      <div class="sheet media-sheet audio-sheet">
       <h3>{file.name}</h3>
       {#key loadedMediaKey}
       <audio bind:this={audioEl} src={activeMediaUrl} preload="metadata" onloadedmetadata={applyPendingSeek} onerror={() => { placing = false; mediaError = 'Could not load this audio.'; }} controls></audio>
       {/key}
      </div>
     {:else}
      <section class="load panel">
       <h2>{file.name}</h2>
       <p class="muted">{file.relativePath} · {formatFileSize(file.size)} · {file.mimeType}</p>
       <p>Inline preview isn’t available for this file format, but you can still add and track issues in the sidebar.</p>
      </section>
     {/if}
    {:else if mediaError || mediaSource.status === 'error'}
     <section class="load panel">
      <h2>Could not display file</h2>
      <p>{mediaError || (mediaSource.status === 'error' ? mediaSource.message : '')}</p>
      {#if onRetryMedia}
       <button type="button" class="secondary" onclick={onRetryMedia}>Try again</button>
      {/if}
     </section>
    {:else}
     {@render unavailable?.()}
    {/if}
   </div>

   {#if hasDock}
    <nav class="dock" aria-label={doc ? 'Page navigation and zoom' : 'Image zoom controls'}>
     {#if doc}
      <div class="page-buttons">
       <button
        type="button"
        class="nav-btn prev-btn"
        aria-label="Previous page"
        disabled={busy || pageNumber <= 1}
        onclick={() => void navigate(pageNumber - 1)}
       >
        <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
       </button>
       <form
        class="page-jump"
        onsubmit={(event) => {
         event.preventDefault();
         commitPageInput();
         pageInputEl?.blur();
        }}
       >
        <input
         bind:this={pageInputEl}
         class="page-input"
         style:width={`calc(${Math.max(1, String(doc.numPages).length)}ch + 18px)`}
         inputmode="numeric"
         autocomplete="off"
         aria-label="Page number"
         bind:value={pageInput}
         onfocus={(event) => {
          pageInputFocused = true;
          event.currentTarget.select();
         }}
         onblur={() => {
          pageInputFocused = false;
          commitPageInput();
         }}
         onchange={commitPageInput}
        />
        <span class="of">of</span>
        <span class="total">{doc.numPages}</span>
       </form>
       <button
        type="button"
        class="nav-btn next-btn"
        aria-label="Next page"
        disabled={busy || pageNumber >= doc.numPages}
        onclick={() => void navigate(pageNumber + 1)}
       >
        <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
       </button>
      </div>
      <i class="vr" aria-hidden="true"></i>
     {/if}

     <div class="scale-buttons" data-zoom-menu>
      <button
       type="button"
       class="nav-btn"
       aria-label="Zoom out"
       disabled={busy || zoom <= minZoom}
       onclick={() => stepZoom(-1)}
      >
       <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>
      </button>
      <button
       bind:this={zoomPickerEl}
       type="button"
       class="magnification-btn"
       aria-label={`Zoom level, ${Math.round(zoom * 100)}%`}
       aria-haspopup="menu"
       aria-expanded={zoomMenuOpen}
       aria-controls="viewer-zoom-levels"
       onkeydown={event => {
        if (zoomMenuOpen || event.key !== 'Escape') menuKey(event, zoomPickerEl, open => zoomMenuOpen = open);
       }}
       onclick={() => {
        zoomMenuOpen = !zoomMenuOpen;
        if (zoomMenuOpen) void focusMenuItem(zoomPickerEl);
       }}
      >
       <span class="scale-value">{Math.round(zoom * 100)}%</span>
       <svg class="ico chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </button>
      <button
       type="button"
       class="nav-btn"
       aria-label="Zoom in"
       disabled={busy || zoom >= MAX_ZOOM}
       onclick={() => stepZoom(1)}
      >
       <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg>
      </button>

      {#if zoomMenuOpen}
       <div class="zoom-levels" id="viewer-zoom-levels" role="menu" aria-label="Zoom options" tabindex="-1"
        onkeydown={event => menuKey(event, zoomPickerEl, open => zoomMenuOpen = open)}>
        <button
         type="button"
         role="menuitemradio" tabindex="-1"
         aria-checked={zoomMode === 'page'}
         aria-current={zoomMode === 'page' ? 'true' : undefined}
         onclick={() => {
          void setZoomTarget('page');
          zoomPickerEl?.focus({ preventScroll: true });
         }}
        >
         <span>Fit page</span>
         {#if zoomMode === 'page'}
          <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>
         {/if}
        </button>
        <button
         type="button"
         role="menuitemradio" tabindex="-1"
         class="fit-divider"
         aria-checked={zoomMode === 'width'}
         aria-current={zoomMode === 'width' ? 'true' : undefined}
         onclick={() => {
          void setZoomTarget('width');
          zoomPickerEl?.focus({ preventScroll: true });
         }}
        >
         <span>Fit width</span>
         {#if zoomMode === 'width'}
          <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>
         {/if}
        </button>
        {#each ZOOM_PRESETS as level (level)}
         {@const isSelected = !zoomMode && Math.round(zoom * 100) === level}
         <button
          type="button"
          role="menuitemradio" tabindex="-1"
          aria-checked={isSelected}
          aria-current={isSelected ? 'true' : undefined}
          onclick={() => {
           void setZoomTarget(level / 100);
           zoomPickerEl?.focus({ preventScroll: true });
          }}
         >
          <span>{level}%</span>
          {#if isSelected}
           <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>
          {/if}
         </button>
        {/each}
       </div>
      {/if}
     </div>

     <i class="vr vr-fit" aria-hidden="true"></i>
     <button
      type="button"
      class="nav-btn fit-btn"
      aria-label="Fit to page"
      disabled={busy}
      onclick={() => void setZoomTarget('page')}
     >
      <svg class="ico" viewBox="0 0 24 24" aria-hidden="true">
       <path d="M8 3H4a1 1 0 0 0-1 1v4m13-5h4a1 1 0 0 1 1 1v4M3 16v4a1 1 0 0 0 1 1h4m8 0h4a1 1 0 0 0 1-1v-4"/>
       <rect x="8" y="6.5" width="8" height="11" rx="1"/>
      </svg>
     </button>
     <span class="sr-only" role="status">{dockStatus}</span>
    </nav>
   {/if}

   {#if placing}
    <div class="placing-hint" class:above-dock={hasDock} role="status">
     Click to drop a pin or drag to select an area
    </div>
   {/if}
  </div>

  <aside id="viewer-feedback-sidebar" bind:this={sidebar} aria-label="File issues">
   {#if isReviewMode}
    <div class="ashead">
     <h2>Report an issue</h2>
    </div>

    {#if reviewForm?.success}
     <p class="notice" role="status">
      {reviewForm.kind === 'proof_comment'
       ? 'Your comment has been added to the proof.'
       : 'Your issue has been sent to the team.'}
     </p>
    {/if}

    <form
     class="review-form"
     method="POST"
     autocomplete="on"
     use:enhance={({ formData, cancel }) => {
      if (reviewSending) {
       cancel();
       return;
      }
      reviewSending = true;
      if (draft) {
       formData.set('pin', JSON.stringify(draft));
       const shot = draftScreenshotCaptured ? draftScreenshot : captureScreenshotForPin(draft);
       if (shot) formData.set('screenshot', shot);
      } else {
       formData.delete('pin');
       formData.delete('screenshot');
      }
      return async ({ update, result }) => {
       try {
        await update({ reset: false, refreshAll: true });
        if (result.type === 'success') {
         const payload = result.data as Record<string, any> | undefined;
         if (payload?.report?.fileFeedback?.pin) {
          sessionReports = [payload.report, ...sessionReports];
          commentsVisible = true;
         }
         draft = null;
         draftScreenshot = undefined;
         draftScreenshotCaptured = false;
         placing = false;
         title = '';
         description = '';
         separateIssue = false;
         requireChanges = false;
        }
       } finally {
        reviewSending = false;
       }
      };
     }}
    >
     {#if draft}
      <div class="pin-chip" role="status">
       <span>
        {#if typeof draft.timestamp === 'number'}
         Timestamp · {formatTimestamp(draft.timestamp)}
        {:else}
         Pin selected{#if draft.pageNumber} · Page {draft.pageNumber}{/if}
        {/if}
       </span>
       <div class="pin-chip-actions">
        {#if supportsTimelineMode}
         <button type="button" class="pin-chip-clear" disabled={reviewSending} onclick={captureTimelineDraft}>
          Update
         </button>
        {/if}
        <button type="button" class="pin-chip-clear" disabled={reviewSending} onclick={() => { draft = null; draftScreenshot = undefined; draftScreenshotCaptured = false; }}>
         Remove
        </button>
       </div>
      </div>
     {:else if supportsTimelineMode}
      <button type="button" class="secondary mark-time-btn" disabled={reviewSending || !canTimelinePin} onclick={captureTimelineDraft}>
       Mark current timestamp
      </button>
     {/if}

     {#if activeProof}
      <div class="proof-banner">
       <p>
        {#if activeProof.title}<strong>Proof: {activeProof.title}</strong> — {/if}
        {#if separateIssue}
         This will be created as a separate issue.
        {:else if draft}
         {typeof draft.timestamp === 'number'
          ? 'This timestamp will create a linked issue on the proof.'
          : 'This pin will create a linked issue on the proof.'}
        {:else}
         This will add a comment to the proof.
        {/if}
       </p>
       {#if isProofCommentMode}
        <label class="proof-check">
         <input type="checkbox" name="requireChanges" bind:checked={requireChanges} />
         <span>Require changes on this proof</span>
        </label>
       {/if}
       <label class="proof-check">
        <input type="checkbox" name="separateIssue" bind:checked={separateIssue} />
        <span>Add as a separate issue</span>
       </label>
      </div>
     {/if}

     <label>
      Summary
      <input name="title" bind:value={title} required maxlength="200" disabled={reviewSending} />
     </label>
     <label>
      Details
      <textarea
       name="description"
       bind:value={description}
       rows="4"
       maxlength={isProofCommentMode ? 4500 : 10000}
       disabled={reviewSending}
      ></textarea>
     </label>
     <label>
      Email
      <input
       name="email"
       type="email"
       value={reviewEmail}
       oninput={(e) => (reviewEmail = e.currentTarget.value)}
       autocomplete="email"
       maxlength="254"
       required
       disabled={reviewSending}
      />
     </label>
     <label>
      Your name (optional)
      <input name="name" maxlength="80" disabled={reviewSending} />
     </label>
     {#if reviewForm?.error}<p class="error" role="alert">{reviewForm.error}</p>{/if}
     <button type="submit" disabled={reviewSending}>{reviewSending ? 'Sending…' : isProofCommentMode ? 'Add comment' : 'Submit issue'}</button>
    </form>

    {#if sessionReports.length}
     <div class="session-pins">
      <h3>Submitted this session</h3>
      <div class="items">
       {#each sessionReports as report (report._id)}
        {@const isExpanded = selectedId === report._id}
        {@const reportTimestamp = report.fileFeedback?.pin?.timestamp}
        {@const hasVideoTimestamp = file.mediaKind === 'video' && typeof reportTimestamp === 'number' && Number.isFinite(reportTimestamp) && reportTimestamp >= 0}
        <article
         class="entry"
         class:picked={isExpanded}
         class:lit={hoveredReportId === report._id}
         data-report-id={report._id}
         onmouseenter={() => {
          if (hasVideoTimestamp) hoveredReportId = report._id;
         }}
         onmouseleave={() => {
          if (hoveredReportId === report._id) hoveredReportId = '';
         }}
         onfocusin={() => {
          if (hasVideoTimestamp) hoveredReportId = report._id;
         }}
         onfocusout={(event) => {
          if (
           hoveredReportId === report._id &&
           !(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)
          ) {
           hoveredReportId = '';
          }
         }}
        >
         <div class="entry-head">
          <button
           type="button"
           class="trigger"
           id={`fb-${report._id}-head`}
           aria-expanded={isExpanded}
           aria-controls={`fb-${report._id}-detail`}
           onclick={() => void selectReport(report, true, true)}
          >
           <span class="num">{feedbackNumber(report)}</span>
           <span class="tt">{report.title}</span>
           <span class="carat" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
           </span>
          </button>
          <div class="labelgrid">
           <div>
            <div class="meta">
             {#if hasVideoTimestamp}
              <button
               type="button"
               class="timestamp-jump"
               disabled={!isMediaReady || mediaLoading}
               title={`Jump to ${formatTimestamp(reportTimestamp)}`}
               aria-label={`Jump to ${formatTimestamp(reportTimestamp)} for issue ${feedbackNumber(report)}`}
               onclick={(event) => {
                event.stopPropagation();
                jumpToVideoTimestamp(reportTimestamp);
               }}
              >
               <svg class="jump-ico" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M6 4.5v15l13-7.5z" />
               </svg>
               <span>{formatTimestamp(reportTimestamp)}</span>
              </button>
             {:else}
              <span>
               {#if report.fileFeedback?.pin?.pageNumber}
                Page {report.fileFeedback.pin.pageNumber}
               {:else if typeof reportTimestamp === 'number'}
                {formatTimestamp(reportTimestamp)}
               {:else}
                Pinned
               {/if}
              </span>
             {/if}
            </div>
           </div>
          </div>
         </div>
         <div
          class="bodywrap"
          id={`fb-${report._id}-detail`}
          role="region"
          aria-labelledby={`fb-${report._id}-head`}
          inert={!isExpanded}
         >
          <div class="crop">
           <div class="pane">
            {#if report.description}
             <p class="review-detail">{report.description}</p>
            {:else}
             <p class="tiny review-empty-detail">No additional details.</p>
            {/if}
           </div>
          </div>
         </div>
        </article>
       {/each}
      </div>
     </div>
    {/if}
   {:else}
    <div class="ashead">
     <h2>Issues</h2>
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

    {#if history.length > 1}
     <div class="revision-filter" role="group" aria-label="Filter issues by revision">
      <button type="button" aria-pressed={!currentRevisionOnly} onclick={() => filterRevisions(false)}>All comments</button>
      <button type="button" aria-pressed={currentRevisionOnly} onclick={() => filterRevisions(true)}>Current revision</button>
     </div>
    {/if}

    {#if notice}<p class="notice" role="status">{notice}</p>{/if}

    {#if draft}
     <form class="draft-form" onsubmit={saveDraft}>
      <div class="draft-head">
       <h3>
        {supportsPinMode ? 'New pin' : 'New note'}{#if draft.pageNumber} · Page {draft.pageNumber}{/if}{#if typeof draft.timestamp === 'number'} · {formatTimestamp(draft.timestamp)}{/if}
       </h3>
       {#if supportsTimelineMode}
        <button type="button" class="pin-chip-clear" disabled={busy} onclick={captureTimelineDraft}>
         Use current time
        </button>
       {/if}
      </div>
      <label>
       Title
       <input bind:value={title} required maxlength="200" disabled={busy} />
      </label>
      <label>
       Details
       <textarea bind:value={description} rows="4" maxlength="10000" disabled={busy}></textarea>
      </label>
      {#if canEditReport}
       <label>Due date (optional)<input type="date" min="0001-01-01" max="9999-12-31" bind:value={dueDate} disabled={busy} /></label>
      {/if}
      <div class="form-actions">
       <button type="submit" disabled={busy || !title.trim()}>{busy ? 'Saving…' : 'Save issue'}</button>
       <button type="button" class="secondary" disabled={busy} onclick={() => { draft = null; draftScreenshot = undefined; draftScreenshotCaptured = false; }}>Cancel</button>
      </div>
     </form>
    {/if}

    {#snippet storyComment(
     entry: Record<string, any>,
     reportId: string,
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
      </div>
      <div class="msg">
       <CommentMarkdown
        linkImages={Boolean(entry.unverifiedAuthor || entry.apiSubmitted)}
        docId={entry._id}
        body={entry.body}
        mentions={entry.mentions || []}
        disabled={Boolean(commentTaskBusy[entry._id])}
        onToggleTask={user && !isReviewMode && entry.authorId === user._id
         ? (index, checked) => toggleCommentTaskFor(reportId, entry, index, checked)
         : undefined}
       />
      </div>
      {#if user}
       <div class="story-actions">
        <CommentReactions
         inline
         compact
         disabled={Boolean(reactionBusy[entry._id])}
         reactions={entry.reactions}
         currentUserId={user._id}
         {person}
         onToggle={(reaction, active) => toggleReactionFor(reportId, entry, reaction, active)}
        />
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
       </div>
      {/if}
     </div>
    {/snippet}

    <div class="items">
     {#each visibleReports as report (report._id)}
      {@const isExpanded = selectedId === report._id}
      {@const revision = revisionByFile.get(feedbackFileId(report, file._id))}
      {@const onCurrentFile = !revision || revision.fileId === file._id}
      {@const rec = reportRecordFor(report, detailsById)}
      {@const repThreads = commentThreadsFor(report, detailsById)}
      {@const repAuthors = commentAuthorsFor(report, detailsById)}
      {@const repMentionable = mentionableFor(report, detailsById)}
      {@const repAssigneeIds = assigneeIds(rec)}
      {@const repRequiredIds = requiredApproverIds(rec)}
      {@const repApprovals = reportApprovals(rec)}
      {@const repBlockReason = resolveBlockReasonFor(report, detailsById)}
      {@const repResolveBlocked = Boolean(repBlockReason)}
      {@const repCommentCount = commentCountFor(report, detailsById)}
      {@const firstAssignee = repAssigneeIds.length ? userById(repAssigneeIds[0]) : null}
      {@const recTimestamp = rec.fileFeedback?.pin?.timestamp}
      {@const hasVideoTimestamp = file.mediaKind === 'video' && onCurrentFile && typeof recTimestamp === 'number' && Number.isFinite(recTimestamp) && recTimestamp >= 0}

      <article
       class="entry"
       class:picked={isExpanded}
       class:lit={hoveredReportId === report._id}
       data-report-id={report._id}
       onmouseenter={() => {
        if (hasVideoTimestamp) hoveredReportId = report._id;
       }}
       onmouseleave={() => {
        if (hoveredReportId === report._id) hoveredReportId = '';
       }}
       onfocusin={() => {
        if (hasVideoTimestamp) hoveredReportId = report._id;
       }}
       onfocusout={(event) => {
        if (
         hoveredReportId === report._id &&
         !(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)
        ) {
         hoveredReportId = '';
        }
       }}
      >
       <div class="entry-head" class:stuck={isExpanded && headerStuck}>
        <button
         type="button"
         class="trigger"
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
        </button>
        <div class="labelgrid">
         <div>
          <div class="meta">
           <span class="meta-badge"><StatusBadge status={rec.status} /></span>
           {#if revision}
            <span class="revision-tag" title={revision.name}>Revision {revision.number}</span>
           {/if}
           {#if hasVideoTimestamp}
            <button
             type="button"
             class="timestamp-jump"
             disabled={!isMediaReady || mediaLoading}
             title={`Jump to ${formatTimestamp(recTimestamp)}`}
             aria-label={`Jump to ${formatTimestamp(recTimestamp)} for issue ${feedbackNumber(rec)}`}
             onclick={(event) => {
              event.stopPropagation();
              jumpToVideoTimestamp(recTimestamp);
             }}
            >
             <svg class="jump-ico" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="currentColor" d="M6 4.5v15l13-7.5z" />
             </svg>
             <span>{formatTimestamp(recTimestamp)}</span>
            </button>
           {:else}
            <span>
             {#if rec.fileFeedback?.pin?.pageNumber}
              Page {rec.fileFeedback.pin.pageNumber}
             {:else if typeof recTimestamp === 'number'}
              {formatTimestamp(recTimestamp)}
             {:else if rec.fileFeedback?.pin}
              Pinned
             {:else}
              File note
             {/if}
            </span>
           {/if}
           <span class="replies">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5a9 9 0 0 1-13 8L3 21l1.65-5a9 9 0 1 1 16.35-4.5Z" /></svg>
            <span>{repCommentCount}</span>
           </span>
           {#if isExpanded}
            <a class="meta-inbox" href={issuesUrl(report._id)}>
             <span>Open issue</span>
             <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 18 18 6M7 6h11v11" /></svg>
            </a>
           {/if}
          </div>
         </div>
        </div>
       </div>

       <div
        class="bodywrap"
        id={`fb-${report._id}-detail`}
        role="region"
        aria-labelledby={`fb-${report._id}-head`}
        inert={!isExpanded}
       >
        <div class="crop" class:ready={readyOverflowId === report._id || showAssigneesForId === report._id}>
         <div class="pane">
          {#if rec.dueDate}
           <small class="pane-due">Due <time datetime={rec.dueDate}>{formatDueDate(rec.dueDate)}</time></small>
          {/if}
          {#if isExpanded && revision && !onCurrentFile}
           <a
            class="see-revision"
            href={fileViewerUrl(revision.fileId, { pinId: report._id, proofId })}
            data-sveltekit-reload
            title={revision.name}
           >
            See in revision {revision.number}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg>
           </a>
          {/if}
          <div class="toolbar">
           {#if canEditReport}
            <label class="chooser">
             <span class="status-pill" data-status={rec.status}>
              <span>{statusLabels[rec.status] || rec.status.replace('_', ' ')}</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
             </span>
             <select
              aria-label="Status"
              value={rec.status}
              disabled={busy}
              onchange={(e) => void updateReportById(rec, { status: e.currentTarget.value }, e.currentTarget)}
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
             data-assignee-popover={report._id}
             aria-haspopup="dialog"
             aria-expanded={showAssigneesForId === report._id}
             onclick={() => {
              showAssigneesForId = showAssigneesForId === report._id ? '' : report._id;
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
             <span>{assigneeSummary(repAssigneeIds, userById)}</span>
             <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </button>

            {#if showAssigneesForId === report._id}
             <div class="assignee-popover" data-assignee-popover={report._id} role="dialog" aria-label="Manage assignees">
              <AssigneePicker
               inlineMenu={true}
               canAddRequiredApprover={rec.status !== 'resolved'}
               onClose={() => (showAssigneesForId = '')}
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
           {:else}
            <span class="status-pill" data-status={rec.status}>
             <span>{statusLabels[rec.status] || rec.status.replace('_', ' ')}</span>
            </span>
           {/if}
          </div>

          {#if reportNotice && reportNotice.reportId === report._id}
           <p class="action-notice" role="status">{reportNotice.text}</p>
          {/if}

          {#if repResolveBlocked && repBlockReason}
           <small class="block-hint">{repBlockReason}</small>
          {/if}

          {#if rec.description}
           <div class="copy">
            <CommentMarkdown
             linkImages={Boolean(rec.apiSubmitted || rec.visitorSubmitted)}
             docId={'report-' + report._id}
             body={rec.description}
             disabled={Boolean(descriptionTaskBusy[report._id])}
             onToggleTask={canEditReport && user && !isReviewMode
              ? (index, checked) => toggleReportDescriptionTask(rec, index, checked)
              : undefined}
            />
           </div>
          {/if}

          {#if isExpanded && canEditReport && user && rec.fileFeedback && isMediaReady && !mediaLoading && (onCurrentFile || openRevision)}
           {@const pdf = file.mediaKind === 'pdf'}
           {@const targetPage = onCurrentFile ? rec.fileFeedback.pin?.pageNumber ?? pageNumber : pageNumber}
           {@const jump = pdf && pageNumber !== targetPage}
           {@const screenshots = detailsById[report._id]?.screenshots ?? []}
           {@const source = screenshots[0]?.screenshotSource}
           {@const captured = !onCurrentFile && Boolean(openRevision) && source?.fileId === file._id && source.pageNumber === (pdf ? pageNumber : undefined)}
           {@const saved = screenshotNotice?.reportId === report._id ? screenshotNotice : null}
           {#if (pdf && doc && targetPage <= doc.numPages) || (activeMediaUrl && (file.mediaKind === 'image' || file.mediaKind === 'video'))}
            <div class="recapture-row" class:revision-capture={!!revision}>
             {#if revision && screenshots.length}
              <ScreenshotPreview
               compact
               showHistoryButton={captured}
               reportId={report._id}
               projectId={file.projectId}
               number={feedbackNumber(rec)}
               {screenshots}
               {person}
               originalSource={{ fileId: revision.fileId, revisionNumber: revision.number, pageNumber: rec.fileFeedback.pin?.pageNumber }}
               issueUrl={null}
               widgetEnabled={false}
              />
             {/if}
             {#if !captured}
              <button
               type="button"
               class={onCurrentFile ? 'quietbtn photoaction' : 'use-revision'}
               disabled={busy || (pdf && !jump && !canvases[pageNumber])}
               title={!onCurrentFile ? `Update screenshot without moving the pin from revision ${revision?.number}.` : 'Earlier screenshots stay on the issue.'}
               onclick={() => jump ? void navigate(targetPage) : void updateSelectedScreenshot(rec)}
              >
               <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M9 4h6l1.7 3H20a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3.3z" />
                <circle cx="12" cy="13" r="3.5" />
               </svg>
               {#if jump}
                <span>Go to page {targetPage} to update screenshot</span>
               {:else if !onCurrentFile && openRevision}
                <span>Use {pdf ? `page ${pageNumber}` : file.mediaKind === 'image' ? 'image' : 'frame'} from revision {openRevision.number}</span>
               {:else}
                <span>Update screenshot</span>
               {/if}
              </button>
             {/if}
             {#if saved}
              <p class="action-notice" role="status">
               {saved.text}
               {#if saved.undoVersion && saved.undoVersion === screenshots[0]?.version}
                <button class="undo-shot" type="button" disabled={busy} onclick={() => void updateSelectedScreenshot(rec, saved.undoVersion)}>Undo</button>
               {/if}
              </p>
             {:else if !onCurrentFile && !captured}
              <p class="capture-hint">{rec.hasScreenshot ? 'Earlier screenshots stay in history.' : 'Saves a screenshot of the open revision.'}</p>
             {/if}
            </div>
           {/if}
          {/if}

          {#if loadingDetailId === report._id && !detailsById[report._id]}
           <p class="tiny loading-replies">Loading comments…</p>
          {:else}
           <div class="replyset">
            {#each repThreads as thread (thread.root._id)}
             {@const replyActive = Boolean(replyingTo && replyingTo.reportId === report._id && (replyingTo.comment.parentId ?? replyingTo.comment._id) === thread.root._id)}
             {@const hasReplies = Boolean(thread.replies.length || replyActive)}
             <div class="story-thread" class:has-replies={hasReplies && !thread.root.deletedAt}>
              {#if thread.root.deletedAt}
               <small class="deleted-comment">Comment deleted</small>
              {:else}
               {@render storyComment(thread.root, report._id, repAuthors, false)}
              {/if}
              {#if hasReplies}
               <div class="story-replies">
                {#each thread.replies as reply (reply._id)}
                 {@render storyComment(reply, report._id, repAuthors, true)}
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
           </div>

           {#if isExpanded || Boolean(detailsById[report._id])}
            <div class="reply-wrap">
             <CommentComposer
              reportId={report._id}
              mentionable={repMentionable}
              allowApproval={false}
              allowChanges={false}
              submit={(body) => postCommentFor(rec, body)}
             />
             {#if replyNotice && replyNotice.reportId === report._id}
              <p class="action-notice" role="status">{replyNotice.text}</p>
             {/if}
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
        {#if resolvedCount}
         {currentRevisionOnly ? 'All issues on this revision are resolved.' : 'All issues on this file are resolved.'}
        {:else if currentRevisionOnly}
         No issues on this revision yet.
        {:else}
         No issues yet. Choose {supportsPinMode ? 'Drop pin' : supportsTimelineMode ? 'Add timestamp note' : 'Add note'} to start.
        {/if}
       </p>
      {/if}
     {/each}
    </div>
   {/if}
  </aside>

  <div class="tools" role="toolbar" aria-orientation="vertical" aria-label="Issue tools">
   {#if !isReviewMode || descriptor.supportsSpatialPins || descriptor.supportsTimeline}
    <button
     type="button"
     class="tool tool-pin"
     aria-label={pinToolLabel}
     aria-pressed={pinToolActive}
     disabled={busy || reviewSending || !canUsePinTool}
     onclick={handlePinToolClick}
    >
     {#if pinToolActive}
      <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6"/></svg>
     {:else}
      <svg class="ico" viewBox="0 0 24 24" aria-hidden="true">
       <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/>
       <circle cx="12" cy="10" r="2.85"/>
      </svg>
     {/if}
    </button>
   {/if}
   <button
    type="button"
    class="tool tool-comments"
    aria-label={commentsVisible ? 'Hide comments' : 'Show comments'}
    aria-pressed={commentsVisible}
    aria-controls="viewer-feedback-sidebar"
    onclick={() => void setCommentsVisible(!commentsVisible)}
   >
    <svg class="ico" viewBox="0 0 24 24" aria-hidden="true">
     <path d="M20.5 14.5a3.5 3.5 0 0 1-3.5 3.5H9.5l-5.9 3.2.9-5.1a3.3 3.3 0 0 1-1-2.5V6.9A3.4 3.4 0 0 1 7 3.5h10a3.5 3.5 0 0 1 3.5 3.5z"/>
     {#if commentsVisible}
      <path d="M7.8 8.7h8.4M7.8 12.6h5.3"/>
     {/if}
    </svg>
   </button>

   <div class="tools-bottom" role="group" aria-label="Appearance">
    <button
     type="button"
     class="tool tool-theme"
     aria-label="Light mode"
     aria-pressed={effectiveTheme === 'light'}
     onclick={() => theme.set('light')}
    >
     <svg class="ico" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3v1.5m0 15V21m9-9h-1.5m-15 0H3m15.364-6.364-1.06 1.06M6.696 17.304l-1.06 1.06m12.728 0-1.06-1.06M6.696 6.696l-1.06-1.06M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z"/>
     </svg>
    </button>
    <button
     type="button"
     class="tool tool-theme"
     aria-label="Dark mode"
     aria-pressed={effectiveTheme === 'dark'}
     onclick={() => theme.set('dark')}
    >
     <svg class="ico" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M21.752 15.002A9.718 9.718 0 0 1 18 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 0 0 2.25 12c0 5.385 4.365 9.75 9.75 9.75a9.753 9.753 0 0 0 9.752-6.748Z"/>
     </svg>
    </button>
   </div>
  </div>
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
  min-height: 0;
  background: var(--fn-canvas);
  color: var(--fn-ink);
 }
 header.extension-header {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 16px;
  align-items: center;
  min-height: 60px;
  padding: 10px 24px;
  background: var(--fn-surface);
  flex: none;
  z-index: 8;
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
 .extension-brand {
  display: inline-flex;
  align-items: center;
  flex: none;
  color: var(--fn-ink);
  text-decoration: none;
  font-size: 17px;
  border-radius: 6px;
 }
 .viewer-breadcrumb {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding-left: 12px;
  border-left: 1px solid var(--fn-border);
 }
 .crumb-link,
 .crumb-text {
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--fn-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  max-width: 240px;
 }
 .crumb-link {
  text-decoration: none;
  padding: 3px 6px;
  margin: -3px -6px;
  border-radius: 6px;
  transition: background-color 0.12s ease, color 0.12s ease;
 }
 .crumb-link:hover {
  background: var(--fn-soft);
  color: var(--fn-ink);
 }
 .crumb-root {
  flex: none;
 }
 .crumb-sep {
  color: var(--fn-muted);
  opacity: 0.6;
  font-size: 15px;
  line-height: 1;
  flex: none;
  user-select: none;
 }
 .file-title {
  margin: 0;
  font-family: var(--fn-font-body, system-ui);
  font-size: 13.5px;
  letter-spacing: 0;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 560;
  color: var(--fn-ink);
  min-width: 0;
 }
 .header-right {
  grid-column: 2;
  justify-self: end;
  display: flex;
  align-items: center;
  gap: 8px;
 }
 .top-error {
  margin: 10px 20px 0;
  color: var(--fn-error-ink);
  font-size: 14px;
 }
 .viewer-main {
  --side: 360px;
  --rail: 48px;
  display: grid;
  position: relative;
  grid-template-columns: minmax(0, 1fr) var(--side) var(--rail);
  grid-template-rows: minmax(0, 1fr);
  min-height: 0;
  flex: 1;
 }
 .viewer-main.clean {
  grid-template-columns: minmax(0, 1fr) 0 var(--rail);
 }
 .viewer-main.clean aside {
  display: none;
 }
 .workspace-stage {
  position: relative;
  grid-column: 1;
  grid-row: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  container-type: inline-size;
 }
 .workspace {
  position: absolute;
  inset: 0;
  overflow: auto;
  padding: 32px;
  overscroll-behavior: contain;
 }
 .workspace.has-dock {
  padding: 24px 24px 80px;
 }
 .workspace.video-workspace {
  display: flex;
  flex-direction: column;
 }
 .sheet {
  position: relative;
  margin: 0 auto 24px;
  background: white;
  flex-shrink: 0;
 }
 .ico {
  width: 1em;
  height: 1em;
  flex: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  fill: none;
  display: block;
 }
 .dock,
 .page-buttons,
 .scale-buttons,
 .page-jump {
  display: flex;
  align-items: center;
  justify-content: center;
 }
 .dock {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  bottom: 14px;
  z-index: 4;
  padding: 5px;
  gap: 4px;
  background: var(--fn-surface);
  border: 1px solid var(--fn-border);
  border-radius: 12px;
  box-shadow:
   0 2px 4px light-dark(#2a151512, #00000038),
   0 4px 16px light-dark(#2a151512, #00000044);
  font-size: 12.5px;
  color: var(--fn-body);
  font-weight: 500;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
 }
 .dock button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--fn-body);
  font-weight: 500;
  border-radius: 7px;
  filter: none;
  transition: background 0.12s ease, color 0.12s ease;
 }
 .dock button:hover:not(:disabled),
 .dock button[aria-expanded='true'] {
  background: var(--fn-soft);
  color: var(--fn-ink);
  filter: none;
 }
 .dock button:disabled {
  opacity: 0.34;
  cursor: default;
 }
 .nav-btn {
  width: 28px;
  height: 29px;
  font-size: 17px;
  position: relative;
 }
 .nav-btn .ico {
  stroke-width: 1.95;
 }
 .fit-btn .ico {
  stroke-width: 1.75;
  font-size: 18px;
 }
 .page-buttons {
  gap: 2px;
 }
 .scale-buttons {
  position: relative;
  gap: 1px;
 }
 .page-jump {
  gap: 5px;
  margin: 0 1px;
  font-weight: 450;
 }
 .page-input,
 .scale-value,
 .total {
  color: var(--fn-ink);
  font-weight: 560;
 }
 .page-input {
  min-width: 28px;
  max-width: 64px;
  height: 24px;
  padding: 0 3px;
  border-radius: 5px;
  background: var(--fn-canvas);
  border: 1px solid var(--fn-border);
  text-align: center;
  font-size: 12.5px;
  line-height: 1.2;
  cursor: text;
 }
 .page-input:hover {
  border-color: var(--fn-muted);
 }
 @media (max-width: 767px), (pointer: coarse) {
  .page-input {
   height: 28px;
   min-width: 34px;
  }
 }
 .of {
  font-size: 11.5px;
  color: var(--fn-muted);
 }
 .total {
  padding-right: 2px;
 }
 .scale-value {
  min-width: 36px;
  text-align: center;
 }
 .magnification-btn {
  height: 29px;
  padding: 0 5px;
  gap: 2px;
  font-size: 12.5px;
 }
 .magnification-btn .chev {
  font-size: 12px;
  stroke-width: 2.1;
  color: var(--fn-muted);
 }
 .vr {
  width: 1px;
  height: 18px;
  background: var(--fn-border);
  flex: none;
  display: block;
 }
 .zoom-levels {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  bottom: calc(100% + 9px);
  background: var(--fn-surface);
  border: 1px solid var(--fn-border);
  box-shadow: 0 4px 17px light-dark(#13080923, #00000055);
  border-radius: 10px;
  min-width: 122px;
  padding: 4px;
  max-height: 246px;
  overflow: auto;
  scrollbar-width: thin;
  z-index: 10;
 }
 .zoom-levels button {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  color: var(--fn-body);
  font-size: 12px;
  border-radius: 6px;
 }
 .zoom-levels button[aria-current='true'] {
  color: var(--fn-accent-ink);
  background: color-mix(in srgb, var(--fn-accent) 9%, var(--fn-surface));
 }
 .zoom-levels button.fit-divider {
  border-bottom: 1px solid var(--fn-border);
  border-bottom-left-radius: 0;
  border-bottom-right-radius: 0;
  margin-bottom: 3px;
 }
 .nav-btn::after {
  content: attr(aria-label);
  position: absolute;
  bottom: calc(100% + 10px);
  left: 50%;
  transform: translate(-50%, 3px);
  opacity: 0;
  pointer-events: none;
  border-radius: 6px;
  padding: 6px 9px;
  color: #fff;
  background: #292526;
  font: 500 11.5px/1.35 var(--fn-font-body, system-ui);
  box-shadow: 0 2px 8px #0003;
  transition: opacity 0.12s ease, transform 0.13s ease;
  z-index: 8;
 }
 .nav-btn:where(:hover, :focus-visible):not(:disabled)::after {
  transform: translate(-50%, 0);
  opacity: 1;
  transition-delay: 0.25s;
 }
 .placing-hint {
  position: absolute;
  bottom: 16px;
  left: 50%;
  transform: translateX(-50%);
  padding: 8px 13px;
  border-radius: var(--fn-radius);
  background: #292526f2;
  color: #fff;
  white-space: nowrap;
  max-width: calc(100% - 24px);
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 12px;
  font-weight: 500;
  box-shadow: 0 2px 10px #0003;
  pointer-events: none;
  z-index: 3;
 }
 .placing-hint.above-dock {
  bottom: 66px;
 }
 .tools {
  position: relative;
  grid-column: 3;
  grid-row: 1;
  align-self: stretch;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  padding: 12px 0;
  background: var(--fn-surface);
  border-left: 1px solid var(--fn-border);
  z-index: 6;
 }
 .tools-bottom {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding-top: 10px;
  position: relative;
 }
 .tools-bottom::before {
  content: '';
  position: absolute;
  top: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 22px;
  height: 1px;
  background: var(--fn-border);
 }
 .tool {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  flex: none;
  border-radius: var(--fn-radius);
  font-size: 19px;
  filter: none;
  transition: background-color 0.12s ease, color 0.12s ease, box-shadow 0.12s ease;
 }
 .tool:disabled {
  opacity: 0.45;
  cursor: default;
 }
 .tool-pin {
  background: var(--fn-accent);
  color: var(--fn-accent-contrast, #fff);
  box-shadow: 0 1px 2px #50080d17;
 }
 .tool-pin:hover:not(:disabled) {
  background: color-mix(in srgb, var(--fn-accent) 90%, black);
  filter: none;
 }
 .tool-pin[aria-pressed='true'] {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--fn-accent) 22%, transparent);
 }
 .tool-comments,
 .tool-theme {
  background: transparent;
  color: var(--fn-body);
 }
 .tool-comments[aria-pressed='true'],
 .tool-theme[aria-pressed='true'] {
  background: color-mix(in srgb, var(--fn-accent) 9%, var(--fn-surface));
  color: var(--fn-accent-ink);
 }
 .tool-comments:hover:not(:disabled),
 .tool-theme:hover:not(:disabled) {
  background: var(--fn-soft);
  color: var(--fn-ink);
  filter: none;
 }
 .tool-comments[aria-pressed='true']:hover:not(:disabled),
 .tool-theme[aria-pressed='true']:hover:not(:disabled) {
  background: color-mix(in srgb, var(--fn-accent) 14%, var(--fn-surface));
  color: var(--fn-accent-ink);
 }
 .tool::after {
  content: attr(aria-label);
  pointer-events: none;
  opacity: 0;
  transform: translate(2px, -50%);
  position: absolute;
  right: calc(100% + 10px);
  top: 50%;
  padding: 7px 10px;
  border-radius: 6px;
  background: #2a2324;
  color: #fff;
  white-space: nowrap;
  font: 500 11.5px/15px var(--fn-font-body, system-ui);
  box-shadow: 0 2px 8px #0003;
  transition: opacity 0.1s ease, transform 0.12s ease;
  z-index: 12;
 }
 .tool:where(:hover, :focus-visible):not(:disabled)::after {
  opacity: 1;
  transform: translate(0, -50%);
  transition-delay: 0.15s;
 }
 @container (max-width: 341px) {
  .dock {
   gap: 4px;
   padding: 4px;
   border-radius: 11px;
  }
  .nav-btn {
   width: 27px;
   height: 29px;
  }
  .page-buttons {
   gap: 2px;
  }
  .scale-buttons {
   gap: 0;
  }
  .page-jump {
   gap: 4px;
  }
  .magnification-btn {
   padding: 0 2px;
   gap: 1px;
  }
  .prev-btn::after {
   left: 37px;
  }
  .fit-btn::after {
   left: -14px;
   right: auto;
  }
 }
 @container (max-width: 292px) {
  .dock {
   gap: 3px;
  }
  .nav-btn {
   width: 25px;
   height: 28px;
  }
  .page-buttons {
   gap: 1px;
  }
  .page-jump {
   gap: 3px;
  }
  .magnification-btn .chev {
   display: none;
  }
 }
 @container (max-width: 252px) {
  .dock {
   gap: 2px;
  }
  .fit-btn,
  .vr-fit {
   display: none;
  }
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
 .audio-sheet audio {
  width: 100%;
  margin-top: 12px;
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
 aside {
  grid-column: 2;
  grid-row: 1;
  min-width: 0;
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
 .revision-filter {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 3px;
  padding: 3px;
  margin-bottom: 12px;
  background: var(--fn-soft);
  border: 1px solid var(--fn-border);
  border-radius: var(--fn-radius);
 }
 .revision-filter button {
  padding: 6px;
  background: transparent;
  border: 1px solid transparent;
  box-shadow: none;
  color: var(--fn-muted);
  font-size: 12.5px;
  font-weight: 550;
  filter: none;
 }
 .revision-filter button:hover {
  color: var(--fn-body);
  filter: none;
 }
 .revision-filter button[aria-pressed='true'] {
  color: var(--fn-ink);
  background: var(--fn-surface);
  border-color: transparent;
 }
 .revision-tag {
  color: var(--fn-accent-ink);
  font-weight: 550;
  white-space: nowrap;
 }
 .see-revision {
  --see-revision-bg: color-mix(in srgb, var(--fn-accent) 8%, var(--fn-surface));
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 6px;
  padding: 7px;
  margin-bottom: 10px;
  font-weight: 550;
  color: var(--fn-ink);
  background: var(--see-revision-bg);
  border: 1px solid color-mix(in srgb, var(--fn-accent) 25%, var(--fn-surface));
  border-radius: var(--fn-radius);
  text-decoration: none;
 }
 @supports (color: contrast-color(red)) {
  .see-revision {
   color: contrast-color(var(--see-revision-bg));
  }
 }
 .see-revision:hover {
  border-color: var(--fn-accent);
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
 .notice {
  margin: 0 0 10px;
  font-size: 12.5px;
  color: var(--fn-success-ink, #15803d);
  line-height: 1.45;
 }
 .draft-form,
 .review-form {
  margin: 0 0 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--fn-border);
 }
 .review-form {
  border-bottom: 0;
 }
 .draft-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin: 0 0 10px;
 }
 .draft-form h3 {
  margin: 0;
  font-size: 15px;
 }
 .draft-form label,
 .review-form label {
  display: block;
  margin: 0 0 12px;
  font-size: 13px;
  font-weight: 600;
 }
 .draft-form input,
 .draft-form textarea,
 .review-form input,
 .review-form textarea {
  margin-top: 4px;
  width: 100%;
  box-sizing: border-box;
 }
 .form-actions {
  display: flex;
  gap: 8px;
 }
 .pin-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  margin: 0 0 12px;
  border-radius: 7px;
  background: var(--fn-soft);
  font-size: 12.5px;
  font-weight: 550;
  color: var(--fn-accent-ink);
 }
 .pin-chip-actions {
  display: inline-flex;
  align-items: center;
  gap: 10px;
 }
 .mark-time-btn {
  width: 100%;
  margin: 0 0 12px;
  padding: 7px 12px;
  font-size: 12.5px;
 }
 .pin-chip-clear {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--fn-muted);
  font-size: 12px;
  font-weight: 500;
  text-decoration: underline;
  text-underline-offset: 2px;
 }
 .pin-chip-clear:hover:not(:disabled) {
  color: var(--fn-ink);
 }
 .proof-banner {
  margin: 0 0 14px;
  padding: 10px 12px;
  border: 1px solid var(--fn-border);
  border-radius: var(--fn-radius);
  background: var(--fn-soft);
  font-size: 12.5px;
  line-height: 1.45;
 }
 .proof-banner p {
  margin: 0 0 6px;
  color: var(--fn-body);
 }
 .proof-banner .proof-check {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0 0;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
 }
 .proof-banner .proof-check input {
  width: 15px;
  height: 15px;
  margin: 0;
  flex: none;
  accent-color: var(--fn-accent);
 }
 .session-pins {
  margin-top: 8px;
  padding-top: 14px;
  border-top: 1px solid var(--fn-border);
 }
 .session-pins h3 {
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 600;
  color: var(--fn-muted);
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
 .entry-head {
  position: relative;
  display: grid;
  width: 100%;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0 10px;
  padding: 11px;
  border: 1px solid var(--fn-border);
  background: var(--fn-surface);
  color: var(--fn-ink);
  border-radius: var(--fn-radius);
  box-shadow: none;
  transition:
   border-color 0.18s ease,
   background 0.18s ease,
   padding var(--fb-speed) var(--fb-ease);
 }
 .entry:not(.picked) .entry-head:has(.trigger:not(:disabled)):hover,
 .entry.lit:not(.picked) .entry-head {
  border-color: color-mix(in srgb, var(--fn-accent) 40%, var(--fn-border));
  background: var(--fn-soft);
 }
 .entry.lit:not(.picked) .num {
  color: var(--fn-accent-contrast, #fff);
  background: var(--fn-accent);
 }
 .entry.picked .entry-head {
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
 .entry.picked .entry-head.stuck {
  border-bottom-color: var(--fn-border);
  box-shadow:
   calc(var(--aside-pad) * -1) 0 0 var(--fn-surface),
   var(--aside-pad) 0 0 var(--fn-surface),
   0 6px 14px -10px rgba(0, 0, 0, 0.35);
 }
 .trigger {
  grid-column: 1 / 4;
  display: grid;
  grid-template-columns: subgrid;
  align-items: center;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  filter: none;
 }
 .trigger:hover {
  filter: none;
 }
 .trigger::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 1;
 }
 .trigger:focus-visible {
  outline: 2px solid var(--fn-focus);
  outline-offset: 4px;
  border-radius: 4px;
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
  font-size: 14px;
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
 .labelgrid > div {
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
 .timestamp-jump {
  position: relative;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border: 0;
  border-radius: 5px;
  background: color-mix(in srgb, var(--fn-accent) 12%, var(--fn-surface));
  color: var(--fn-accent-ink);
  font: 600 11.5px/1.2 var(--fn-font-heading, var(--fn-font-body, system-ui));
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  cursor: pointer;
  filter: none;
  transition: background-color 0.14s ease, color 0.14s ease;
 }
 .timestamp-jump:hover:not(:disabled) {
  background: var(--fn-accent);
  color: var(--fn-accent-contrast, #fff);
  filter: none;
 }
 .timestamp-jump:focus-visible {
  outline: 2px solid var(--fn-focus);
  outline-offset: 2px;
 }
 .timestamp-jump:disabled {
  opacity: 0.5;
  cursor: default;
 }
 .timestamp-jump .jump-ico {
  width: 9px;
  height: 9px;
  display: block;
  flex: none;
 }
 .review-detail {
  margin: 6px 0 0;
  color: var(--fn-body);
  font-size: 13px;
  line-height: 1.48;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
 }
 .review-empty-detail {
  margin: 6px 0 0;
 }
 .meta-inbox {
  position: relative;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 5px;
  border-radius: 6px;
  color: var(--fn-link);
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.3;
  text-decoration: none;
  white-space: nowrap;
 }
 .meta-inbox:hover {
  background: color-mix(in srgb, var(--fn-accent) 10%, transparent);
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
  font-size: 14px;
  color: var(--fn-body);
 }
 .entry.picked .pane {
  transform: none;
 }
 .pane-due {
  display: block;
  margin-bottom: 8px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--fn-muted);
 }
 .toolbar {
  position: relative;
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
  filter: none;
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
 .assignee-popover {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 20;
  padding: 12px;
  border: 1px solid var(--fn-border);
  border-radius: 10px;
  background: var(--fn-surface);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
 }
 .copy {
  margin: 11px 0 6px;
  color: var(--fn-ink);
  font-size: 14px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  --fn-markdown-surface: var(--fn-canvas);
 }
 @supports (color: contrast-color(red)) {
  .copy {
   color: contrast-color(var(--fn-surface));
  }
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
 .revision-capture {
  border-top: 1px solid var(--fn-border);
  margin-top: 14px;
  padding-top: 14px;
 }
 .use-revision {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: 100%;
  padding: 10px;
  font-size: 13px;
  font-weight: 550;
 }
 .revision-capture .use-revision:not(:first-child),
 .revision-capture .photoaction:not(:first-child) {
  margin-top: 12px;
 }
 .capture-hint {
  margin: 7px 0 0;
  font-size: 12px;
  text-align: center;
  color: var(--fn-muted);
 }
 .undo-shot {
  padding: 0 4px;
  text-decoration: underline;
  text-underline-offset: 2px;
  background: transparent;
  color: inherit;
  font-size: inherit;
 }
 .action-notice {
  margin: 6px 0 2px;
  padding: 6px 9px;
  border-radius: 7px;
  background: var(--fn-success-bg);
  color: var(--fn-success-ink, #15803d);
  font-size: 12px;
  line-height: 1.4;
 }
 .quietbtn.photoaction {
  margin-left: -6px;
 }
 .loading-replies {
  margin: 10px 0 0;
 }
 .replyset {
  min-width: 0;
 }
 .story-thread {
  position: relative;
  margin-top: 13px;
 }
 .story-thread:first-child {
  border-top: 1px solid var(--fn-border);
  padding-top: 12px;
  margin-top: 10px;
 }
 .story-thread.has-replies::before {
  content: '';
  position: absolute;
  left: 12px;
  top: 37px;
  bottom: 0;
  width: 2px;
  border-radius: 999px;
  background: var(--fn-border);
  pointer-events: none;
 }
 .story-thread.has-replies:first-child::before {
  top: 49px;
 }
 .story-replies {
  margin: 10px 0 0 12px;
  padding-left: 14px;
  display: grid;
  gap: 10px;
 }
 .story-thread:not(.has-replies) .story-replies {
  border-left: 2px solid var(--fn-border);
  padding-left: 12px;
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
  color: var(--fn-ink);
  --fn-markdown-surface: var(--fn-canvas);
  transition: background 0.35s ease, box-shadow 0.35s ease;
 }
 @supports (color: contrast-color(red)) {
  .story {
   color: contrast-color(var(--fn-surface));
  }
 }
 .story.nested {
  grid-template-columns: 22px minmax(0, 1fr);
  gap: 2px 8px;
 }
 .story.flash {
  position: relative;
  z-index: 1;
  background: color-mix(in srgb, var(--fn-focus) 20%, var(--fn-surface));
  box-shadow:
   0 0 0 6px color-mix(in srgb, var(--fn-focus) 20%, var(--fn-surface)),
   0 0 0 8px var(--fn-focus);
 }
 .story-avatar {
  position: relative;
  z-index: 1;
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
  font-size: 14px;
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
 .story-actions {
  grid-column: 2;
  justify-self: start;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-top: 5px;
  line-height: 1;
 }
 .story-reply-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  margin: 0;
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
 .story-actions :global(.reaction-btn:not(.has-count)) {
  opacity: 0.65;
  margin-left: -4px;
 }
 .story:hover .story-actions :global(.reaction-btn),
 .story-actions :global(.reaction-btn:hover),
 .story-actions :global(.reaction-btn:focus-visible) {
  opacity: 1;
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
  font-size: 14px;
  line-height: 1.48;
  overflow-wrap: anywhere;
 }
 .story .msg :global(p:first-child) {
  margin-top: 0;
 }
 .story .msg :global(p:last-child) {
  margin-bottom: 0;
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
  .pin,
  .dock *,
  .tools * {
   animation: none !important;
   transition: none !important;
  }
 }
 @media (max-width: 960px) {
  .viewer-main {
   --side: 300px;
  }
 }
 @media (max-width: 720px) {
  header.extension-header {
   padding: 8px 12px;
   gap: 8px;
  }
  .file-info {
   gap: 8px;
  }
  .viewer-breadcrumb {
   padding-left: 8px;
   gap: 5px;
  }
  .crumb-root {
   display: none;
  }
  .crumb-link,
  .crumb-text {
   max-width: 140px;
  }
  .viewer-main {
   --rail: 44px;
   grid-template-columns: minmax(0, 1fr) var(--rail);
   grid-template-rows: minmax(0, 3fr) minmax(0, 2fr);
  }
  .viewer-main.clean {
   grid-template-columns: minmax(0, 1fr) var(--rail);
   grid-template-rows: minmax(0, 1fr);
  }
  .tools {
   grid-column: 2;
   grid-row: 1 / -1;
  }
  .workspace {
   padding: 16px;
  }
  .workspace.has-dock {
   padding: 14px 14px 66px;
  }
  .dock {
   bottom: 10px;
  }
  .placing-hint.above-dock {
   bottom: 58px;
  }
  .zoom-levels {
   max-height: 210px;
  }
  aside {
   grid-column: 1;
   grid-row: 2;
   --aside-pad: 16px;
   border: 0;
   border-top: 1px solid var(--fn-border);
   padding: 0 var(--aside-pad) var(--aside-pad);
  }
  .pin-connector {
   display: none;
  }
 }
 @media (max-width: 480px) {
  header.extension-header {
   grid-template-columns: minmax(0, 1fr);
   gap: 6px;
  }
  .header-right {
   grid-column: 1;
   grid-row: 2;
   justify-self: end;
  }
 }
</style>
