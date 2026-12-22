<script lang="ts">
 import type { ProofFileRevision } from '#lib/file-feedback.ts';
 import RevisionDialog from './RevisionDialog.svelte';

 export let proofId: string;
 export let projectId: string;
 export let organizationId: string;
 export let fileId: string;
 export let name: string;
 export let history: ProofFileRevision[] = [];
 export let canUpload: boolean;
 export let canRevise: boolean;
 export let onSaved: (() => Promise<void>) | undefined = undefined;

 let open = false;
 $: revision = history.find(rev => rev.fileId === fileId);
 $: latest = history.at(-1);
 $: current = !latest || latest.fileId === fileId;
 $: label = revision ? 'Revision ' + revision.number + (!current ? ' of ' + latest?.number : '') : 'Add revision';
</script>

{#if revision || canRevise}
 <button
  type="button"
  class="revision-button"
  class:earlier={!current}
  aria-haspopup="dialog"
  aria-label={label + ' for ' + name}
  title={revision ? 'View file revisions' : 'Add revision'}
  onclick={() => open = true}
 >
  {#if !revision}<span aria-hidden="true">+</span>{/if}
  {label}
  {#if revision}
   <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
  {/if}
 </button>
 {#if open}
  <RevisionDialog
   {proofId} {projectId} {organizationId} {fileId} {name} {history}
   {canUpload} canRevise={canRevise && current} {onSaved} onClose={() => open = false}
  />
 {/if}
{/if}

<style>
 .revision-button {
  display: inline-flex;
  gap: 4px;
  align-items: center;
  white-space: nowrap;
  flex: none;
  font-size: 12px;
  line-height: 1.4;
  font-weight: 550;
  border-radius: 999px;
  padding: 4px 9px;
  border: 1px solid var(--fn-border);
  background: var(--fn-surface);
  color: var(--fn-accent-ink);
 }
 .revision-button:hover, .revision-button.earlier { background: var(--fn-soft); }
</style>
