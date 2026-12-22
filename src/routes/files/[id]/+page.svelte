<script lang="ts">
 import { DEFAULT_BRANDING } from '#lib/branding.ts';
 import ProofFileRevisions from '#lib/files/components/ProofFileRevisions.svelte';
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
 $: breadcrumbs =
  data.mode === 'workspace'
   ? data.proof
     ? [
        { label: 'Proofs', href: '/proofs' },
        {
         label: data.proof.title || `Proof #${data.proof.proofNumber}`,
         href: `/proofs/${data.proof._id}`,
         title: data.proof.title
          ? `${data.proof.title} (Proof #${data.proof.proofNumber})`
          : `Proof #${data.proof.proofNumber}`
        }
       ]
     : [{ label: 'Proofs', href: '/proofs' }]
   : [];
</script>

<svelte:head>
 <title>{file.name} · {branding.appName}</title>
 <meta name="referrer" content="strict-origin" />
 <meta name="robots" content="noindex,nofollow" />
</svelte:head>

{#key file._id}
<FileViewer
 mode={data.mode}
 {branding}
 {file}
 {mediaSource}
 user={data.user}
 account={data.account ?? undefined}
 siteOwner={data.siteOwner}
 showBilling={data.showBilling}
 {breadcrumbs}
 reports={data.reports || []}
 history={data.history}
 proofId={data.proof?._id}
 users={data.users || []}
 mentionable={data.mentionable || []}
 initialPinId={data.initialPinId || ''}
 reviewerEmail={data.reviewerEmail || ''}
 activeProof={data.activeProof}
 reviewForm={form}
 onRetryMedia={() => (retrySeq += 1)}
>
 {#snippet headerMeta()}
  {#if data.mode === 'workspace' && data.proof && data.user && data.organization}
   <ProofFileRevisions
    proofId={data.proof._id} projectId={file.projectId} organizationId={data.organization.id}
    fileId={file._id} name={file.name} history={data.history}
    canRevise={data.canRevise && !data.user.guest} canUpload={data.user.role === 'admin'}
   />
  {:else if data.mode === 'review' && file.currentRevision > 1}
   <small class="revision-label">Revision {file.currentRevision}</small>
  {/if}
 {/snippet}
 {#snippet headerActions()}
  <a class="secondary small-action original-link" href={contentUrl} target="_blank" rel="noreferrer">
   Open original file
  </a>
 {/snippet}
</FileViewer>
{/key}

<style>
 .revision-label { flex: none; color: var(--fn-muted); }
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
