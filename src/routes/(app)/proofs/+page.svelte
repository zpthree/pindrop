<script lang="ts">
 import { goto } from '$app/navigation';
 import { page } from '$app/state';
 import EmptyState from '#lib/app/EmptyState.svelte';
 import NewProof from '#lib/app/NewProof.svelte';
 import ProjectSelect from '#lib/app/ProjectSelect.svelte';
 import StatusBadge from '#lib/app/StatusBadge.svelte';
 import TableRegion from '#lib/app/TableRegion.svelte';
 import { searchSelect } from '#lib/search-select.ts';
 import { formatDate, projectName, reportApprovals, requiredApproverIds, statusLabels } from '#lib/app/feedback.ts';

 export let data;
 type Item = Record<string, any>;

 $: proofs = (data.proofs || []) as Item[];
 $: projects = data.projects || [];
 let projectFilter = data.filters.projectId;
 let statusFilter = data.filters.status;
 let showNewProof = false;
 const synced = { key: `${data.filters.projectId}\0${data.filters.status}` };
 $: {
  const incoming = `${data.filters.projectId}\0${data.filters.status}`;
  if (incoming !== synced.key) {
   synced.key = incoming;
   projectFilter = data.filters.projectId;
   statusFilter = data.filters.status;
  }
 }

 function applyFilters(nextProject: string, nextStatus: string) {
  projectFilter = nextProject;
  statusFilter = nextStatus;
  const params = new URLSearchParams(page.url.search);
  if (nextProject) params.set('projectId', nextProject);
  else params.delete('projectId');
  if (nextStatus) params.set('status', nextStatus);
  else params.delete('status');
  const qs = params.toString();
  void goto('/proofs' + (qs ? '?' + qs : ''));
 }

 function resetFilters() {
  applyFilters('', '');
 }

 function openProof(event: MouseEvent, id: string) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (window.getSelection()?.toString()) return;
  if ((event.target as HTMLElement | null)?.closest('a,button')) return;
  void goto('/proofs/' + id);
 }
</script>

<div class="filters proof-filters">
 <ProjectSelect
  {projects}
  label="Filter by project"
  hideLabel
  placeholder="All projects"
  bind:value={projectFilter}
  onchange={(value) => applyFilters(value, statusFilter)}
 />
 <select
  use:searchSelect={statusFilter}
  aria-label="Filter by status"
  bind:value={statusFilter}
  onchange={(e) => applyFilters(projectFilter, e.currentTarget.value)}
 >
  <option value="">All statuses</option>
  {#each Object.entries(statusLabels) as [value, label]}
   <option {value}>{label}</option>
  {/each}
 </select>
 {#if projectFilter || statusFilter}
  <button type="button" class="secondary" onclick={resetFilters}>Reset</button>
 {/if}
</div>

{#if proofs.length}
 <TableRegion label="Proofs">
  <table class="data-table feedback-table">
   <thead>
    <tr>
     <th class="col-title">Proof</th>
     <th class="col-project">Project</th>
     <th>Issues</th>
     <th>Approvals</th>
     <th class="col-status">Status</th>
     <th class="col-date">Created</th>
    </tr>
   </thead>
   <tbody>
    {#each proofs as proof (proof._id)}
     {@const required = requiredApproverIds(proof)}
     {@const approvals = reportApprovals(proof)}
     <tr class="report-row" onclick={(e) => openProof(e, proof._id)}>
      <th scope="row" class="report-title-cell">
       <a class="report-link" href={'/proofs/' + proof._id}>
        <b>{proof.title}</b>
       </a>
       <span class="muted report-meta">
        #{proof.proofNumber}
        {#if (proof.pages?.length || 0) > 0}
         · {proof.pages.length} {proof.pages.length === 1 ? 'page' : 'pages'}
        {/if}
        {#if (proof.connectedFileCount || 0) > 0}
         · {proof.connectedFileCount} connected {proof.connectedFileCount === 1 ? 'file' : 'files'}
        {:else if (proof.connectionCount || 0) > 0}
         · {proof.connectionCount} {proof.connectionCount === 1 ? 'connection' : 'connections'}
        {:else if !(proof.pages?.length)}
         · 0 files connected
        {/if}
       </span>
      </th>
      <td class="report-project-cell">
       <span class="report-project">{projectName(projects, proof.projectId)}</span>
      </td>
      <td>
       {#if proof.openIssueCount > 0}
        <span class="badge open-issues">{proof.openIssueCount} open</span>
        <span class="muted">of {proof.totalIssueCount}</span>
       {:else if proof.totalIssueCount > 0}
        <span class="badge all-done">0 open</span>
        <span class="muted">of {proof.totalIssueCount}</span>
       {:else}
        <span class="badge all-done">0 issues</span>
       {/if}
      </td>
      <td>
       {#if required.length}
        <span class="muted">{approvals.length}/{required.length} approved</span>
       {:else}
        <span class="muted">None required</span>
       {/if}
      </td>
      <td class="report-status-cell">
       <StatusBadge status={proof.status} />
      </td>
      <td class="report-date-cell">{formatDate(proof.createdAt)}</td>
     </tr>
    {/each}
   </tbody>
  </table>
 </TableRegion>
{:else if projectFilter || statusFilter}
 <EmptyState
  title="No matching proofs"
  body="Try another project or status, or reset the filters to see all proofs."
  showGlyph={!data.branding?.logoUrl}
 >
  <button type="button" onclick={resetFilters}>Reset filters</button>
 </EmptyState>
{:else}
 <EmptyState
  title="No proofs yet"
  body="Create a proof to group pages or files for review, then request reviews and track sign-off."
  showGlyph={!data.branding?.logoUrl}
 >
  {#if projects.length}
   <button onclick={() => showNewProof = true}>New proof</button>
  {/if}
 </EmptyState>
{/if}

{#if showNewProof}
 <NewProof
  canUpload={data.user?.role === 'admin'}
  organizationId={data.organization.id}
  {projects}
  initialProject={projectFilter}
  onClose={() => showNewProof = false}
 />
{/if}

<style>
 .proof-filters {
  grid-template-columns: minmax(180px, 240px) minmax(160px, 200px) auto;
  justify-content: start;
 }
 .badge.open-issues {
  background: var(--fn-error-bg);
  color: var(--fn-error-ink);
 }
 .badge.all-done {
  background: var(--fn-success-bg);
  color: var(--fn-success-ink);
 }
 @media (max-width: 700px) {
  .proof-filters {
   grid-template-columns: 1fr 1fr;
  }
 }
</style>
