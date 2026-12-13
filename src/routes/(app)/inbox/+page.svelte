<script lang="ts">
 import Pagination from '#lib/app/Pagination.svelte';
 import EmptyState from '#lib/app/EmptyState.svelte';
 import FeedbackTable from '#lib/app/FeedbackTable.svelte';
 import ProjectSelect from '#lib/app/ProjectSelect.svelte';
 import { statusLabels } from '#lib/app/feedback.ts';
 import {page} from '$app/state';
 import { toStore } from 'svelte/store';
 import {goto} from '$app/navigation';
 import {searchSelect} from '#lib/search-select.ts';
 import {inboxUrl} from '#lib/app/api.ts';
 import NewFeedback from '#lib/app/NewFeedback.svelte';

 const pageUrl = toStore(() => page.url);
 export let data;
 let projectId='',status='',assigneeId='',query='',environment='',showNew=false;
 let appliedFilters = '';
 $: if (JSON.stringify(data.filters) !== appliedFilters) {
  appliedFilters = JSON.stringify(data.filters);
  ({projectId,status,assigneeId,environment,q:query}=data.filters);
 }
 $: ({projects,users,reports}=data);
 $: resolvedSearch=(()=>{const params=new URLSearchParams($pageUrl.search);params.delete('page');params.set('status','resolved');return params.toString();})();
 async function applyFilters(){
  const params=new URLSearchParams();
  for(const [key,value] of Object.entries({projectId,status,assigneeId,q:query.trim(),environment:environment.trim()}))if(value)params.set(key,value);
  await goto(inboxUrl('',params.toString()),{reset:false});
 }
</script>
<form class="filters" onsubmit={(e) => { e.preventDefault(); applyFilters(); }}>
 <input aria-label="Search titles" placeholder="Search feedback" maxlength="200" bind:value={query} />
 <ProjectSelect {projects} label="Project filter" hideLabel bind:value={projectId} placeholder="All projects" />
 <select use:searchSelect={status} aria-label="Status filter" bind:value={status}>
  <option value="">Unresolved</option>
  {#each Object.entries(statusLabels) as [value, label]}<option {value}>{label}</option>{/each}
  <option value="all">All statuses</option>
 </select>
 <select use:searchSelect={assigneeId} aria-label="Assignee filter" bind:value={assigneeId}>
  <option value="">All assignees</option>
  {#each users.filter((u: Record<string,any>) => !u.guest && !u.reviewer) as user}
   <option value={user._id}>{user.email}</option>
  {/each}
 </select>
 <input aria-label="Environment filter" maxlength="100" placeholder="Environment" bind:value={environment} />
 <button class="secondary">Filter</button>
</form>
{#if reports.length}
 <FeedbackTable {reports} {projects} {users} search={$pageUrl.search} />
{:else}
 <EmptyState
  title="A clear starting point"
  body={projects.length ? 'No feedback matches this view. Capture your first observation.' : 'Create a project to start collecting feedback.'}
  showGlyph={!data.branding?.logoUrl}
 >
  {#if projects.length}
   <button onclick={() => showNew = true}>New feedback</button>
   {#if !data.filters.status}<a class="secondary" href={inboxUrl('', resolvedSearch)}>Show resolved</a>{/if}
  {:else}
   <button onclick={() => goto('/projects')}>View projects</button>
  {/if}
 </EmptyState>
{/if}
<Pagination label="Feedback pages" current={data.pageNumber} total={data.total} pageSize={data.limit} />
{#if showNew}<NewFeedback {projects} initialProject={projectId} search={$pageUrl.search} onClose={()=>showNew=false}/>{/if}
