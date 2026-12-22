<script lang="ts">
 import type { PublicBranding } from '#lib/branding.ts';
 import { classifyFile, inferMimeType } from '#lib/files/registry.ts';
 import { localMediaUrl } from '#lib/files/local-media.ts';
 import FileViewer from '#lib/files/viewer/FileViewer.svelte';
 import type { ViewerFile, ViewerMediaSource } from '#lib/files/viewer/threads.ts';

 let { file, fingerprint, reviewKey, branding, reviewerEmail, reviewForm, onClose }: {
  file: File;
  fingerprint: string;
  reviewKey: string;
  branding: PublicBranding;
  reviewerEmail: string;
  reviewForm: Record<string, any> | null;
  onClose: () => void;
 } = $props();

 const viewerFile = $derived<ViewerFile>({
  _id: reviewKey,
  source: 'local',
  projectId: '',
  relativePath: file.name,
  name: file.name,
  mimeType: inferMimeType(file.name, file.type),
  mediaKind: classifyFile(file.name, file.type).kind,
  size: file.size,
  currentRevision: 1,
  currentFingerprint: fingerprint
 });
 let retry = $state(0);
 let activeReviewKey = $state<string>();
 let mediaSource = $state.raw<ViewerMediaSource>({ status: 'loading' });

 $effect(() => {
  activeReviewKey = reviewKey;
  const key = reviewKey + ':' + retry;
  if (viewerFile.mediaKind === 'pdf') {
   let cancelled = false;
   mediaSource = { status: 'loading' };
   // PDF.js takes ownership of the buffer, so read fresh bytes for each attempt.
   file.arrayBuffer().then(bytes => {
    if (!cancelled) mediaSource = { status: 'ready', key, pdfData: new Uint8Array(bytes) };
   }).catch(() => {
    if (!cancelled) mediaSource = { status: 'error', message: 'Could not read the local PDF. Check that it is still available.' };
   });
   return () => { cancelled = true; };
  }
  if (viewerFile.mediaKind === 'other') {
   mediaSource = { status: 'ready', key };
   return;
  }
  let cancelled = false;
  let mediaUrl: string | undefined;
  mediaSource = { status: 'loading' };
  localMediaUrl(file).then(url => {
   if (cancelled) return URL.revokeObjectURL(url);
   mediaUrl = url;
   mediaSource = { status: 'ready', key: url, mediaUrl: url };
  }).catch(() => {
   if (!cancelled) mediaSource = { status: 'error', message: 'Could not load the local file.' };
  });
  return () => {
   cancelled = true;
   if (mediaUrl) URL.revokeObjectURL(mediaUrl);
  };
 });
</script>

{#key reviewKey}
 <FileViewer
  mode="review"
  file={viewerFile}
  {branding}
  mediaSource={activeReviewKey === reviewKey ? mediaSource : { status: 'loading' }}
  {reviewerEmail}
  {reviewForm}
  activeProof={{}}
  onRetryMedia={() => retry++}
 >
  {#snippet headerActions()}
   <button type="button" class="secondary" onclick={onClose}>Back to review guide</button>
  {/snippet}
 </FileViewer>
{/key}
