<script lang="ts">
 import { DEFAULT_BRANDING } from '#lib/branding.ts';
 import FileViewer from '#lib/files/viewer/FileViewer.svelte';
 import type { ViewerMediaSource } from '#lib/files/viewer/threads.ts';

 export let data;
 export let form;

 let retrySeq = 0;

 $: branding = data.branding ?? DEFAULT_BRANDING;
 $: file = data.file;
 $: contentUrl =
  '/files/' + file._id + '/content' + (data.review ? '?review=' + encodeURIComponent(data.review) : '');
 $: mediaSource = {
  status: 'ready',
  key: `${contentUrl}#${retrySeq}`,
  ...(file.mediaKind === 'pdf' ? { pdfUrl: contentUrl } : { mediaUrl: contentUrl })
 } as ViewerMediaSource;
 $: backHref =
  data.mode === 'workspace' ? (data.proof ? `/proofs/${data.proof._id}` : '/proofs') : '';
 $: backLabel =
  data.mode === 'workspace' ? (data.proof ? `Proof #${data.proof.proofNumber}` : 'Proofs') : '';
</script>

<svelte:head>
 <title>{file.name} · {branding.appName}</title>
 <meta name="referrer" content="strict-origin" />
 <meta name="robots" content="noindex,nofollow" />
</svelte:head>

<FileViewer
 mode={data.mode}
 {branding}
 {file}
 {mediaSource}
 user={data.user}
 siteOwner={data.siteOwner}
 account={data.account}
 {backHref}
 {backLabel}
 reports={data.reports || []}
 users={data.users || []}
 mentionable={data.mentionable || []}
 initialPinId={data.initialPinId || ''}
 reviewerEmail={data.reviewerEmail || ''}
 activeProof={data.activeProof}
 reviewForm={form}
 onRetryMedia={() => (retrySeq += 1)}
>
 {#snippet headerActions()}
  <a class="secondary small-action original-link" href={contentUrl} target="_blank" rel="noreferrer">
   Open original file
  </a>
 {/snippet}
</FileViewer>

<style>
 .original-link {
  display: inline-flex;
  align-items: center;
  padding: 7px 12px;
  border-radius: var(--fn-radius);
  font-size: 13px;
  font-weight: 550;
  text-decoration: none;
  white-space: nowrap;
 }
 .original-link:hover {
  background: var(--fn-soft);
 }
</style>
