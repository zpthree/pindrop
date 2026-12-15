<script lang="ts">
 import Pagination from '#lib/app/Pagination.svelte';
 import EmptyState from '#lib/app/EmptyState.svelte';
 import FeedbackTable from '#lib/app/FeedbackTable.svelte';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import ProjectSelect from '#lib/app/ProjectSelect.svelte';
 import { createFormAction } from '#lib/app/action.ts';
 import { statusLabels } from '#lib/app/feedback.ts';
 import {page} from '$app/state';
 import { toStore } from 'svelte/store';
 import {goto, invalidate} from '$app/navigation';
 import {searchSelect} from '#lib/search-select.ts';
 import {api, inboxUrl} from '#lib/app/api.ts';
 import NewFeedback from '#lib/app/NewFeedback.svelte';

 const pageUrl = toStore(() => page.url);
 const filterAction = createFormAction();
 export let data;
 const defaultFilters = { projectId: '', status: '', assigneeId: '', q: '', environment: '' };
 let projectId='',status='',assigneeId='',query='',environment='',showNew=false;
 let appliedFilters = '';
 $: if (JSON.stringify(data.filters) !== appliedFilters) {
  appliedFilters = JSON.stringify(data.filters);
  ({projectId,status,assigneeId,environment,q:query}=data.filters);
 }
 $: ({projects,users,reports}=data);
 const filterParams=(filters:Record<string,string>)=>{
  const params=new URLSearchParams();
  for(const [key,value] of Object.entries(filters))if(value)params.set(key,value);
  return params;
 };
 $: resolvedSearch=(()=>{
  const params=filterParams(data.filters);
  params.set('status','resolved');
  return params.toString();
 })();
 async function persistView(next:typeof defaultFilters){
  await filterAction.run(async()=>{
   const params=filterParams(next);
   await api('me/feedback-view',params.size?'PATCH':'DELETE',params.size?next:{});
   ({projectId,status,assigneeId,environment,q:query}=next);
   const target=inboxUrl('',params.toString());
   if($pageUrl.pathname+$pageUrl.search===target){
    await Promise.all([invalidate('app:session'),invalidate('app:reports')]);
   }else{
    await goto(target,{reset:false,invalidate:['app:session','app:reports']});
   }
  });
 }
 const saveFilters=()=>persistView({projectId,status,assigneeId,q:query.trim(),environment:environment.trim()});
 const resetFilters=()=>persistView(defaultFilters);
</script>
<form class="filters" onsubmit={(e) => { e.preventDefault(); saveFilters(); }}>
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
 <div class="filter-actions">
  <button type="submit" class="secondary" disabled={$filterAction.busy}>Save filter</button>
  <button type="button" class="secondary" disabled={$filterAction.busy} onclick={resetFilters}>Reset</button>
 </div>
</form>
<FormMessages error={$filterAction.error} />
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
   {#if !data.filters.status}<a class="secondary" href={inboxUrl('', resolvedSearch)}>Show done</a>{/if}
  {:else}
   <button onclick={() => goto('/projects')}>View projects</button>
  {/if}
 </EmptyState>
{/if}
<Pagination label="Feedback pages" current={data.pageNumber} total={data.total} pageSize={data.limit} />
{#if showNew}<NewFeedback {projects} initialProject={projectId} search={$pageUrl.search} onClose={()=>showNew=false}/>{/if}
