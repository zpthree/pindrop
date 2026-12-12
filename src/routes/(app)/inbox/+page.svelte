<script lang="ts">
 import Pagination from '#lib/app/Pagination.svelte';
 import EmptyState from '#lib/app/EmptyState.svelte';
 import TableRegion from '#lib/app/TableRegion.svelte';
 import ProjectSelect from '#lib/app/ProjectSelect.svelte';
 import StatusBadge from '#lib/app/StatusBadge.svelte';
 import { assigneeIds, formatDate, projectName, statusLabels } from '#lib/app/feedback.ts';
 import {page} from '$app/state';
 import { toStore } from 'svelte/store';
 import {goto} from '$app/navigation';
 import {searchSelect} from '#lib/search-select.ts';
 import {inboxUrl} from '#lib/app/api.ts';
 import NewFeedback from '#lib/app/NewFeedback.svelte';
 import UserAvatar from '#lib/UserAvatar.svelte';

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
 const userById=(id:string|null|undefined)=>id?users.find((u:Record<string,any>)=>u._id===id)||null:null;
 const userLabel=(u:Record<string,any>|null)=>u?.name||u?.username||u?.email||'';
 const reporterLabel=(u:Record<string,any>|null)=>u?.guest?(u.name||'Guest'):(u?.name||u?.username||u?.email||'Unknown');
 const reporterTitle=(u:Record<string,any>|null)=>u?.guest?`${u.name||'Guest'} · Visitor`:reporterLabel(u);
 const pagePath=(value:string)=>{try{return new URL(value).pathname;}catch{return '';}};
 async function applyFilters(){
  const params=new URLSearchParams();
  for(const [key,value] of Object.entries({projectId,status,assigneeId,q:query.trim(),environment:environment.trim()}))if(value)params.set(key,value);
  await goto(inboxUrl('',params.toString()),{reset:false});
 }
 function openReport(event:MouseEvent,id:string){
  if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return;
  if((event.target as HTMLElement|null)?.closest('a,button,input,select,textarea'))return;
  void goto(inboxUrl(id,$pageUrl.search));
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
 <TableRegion label="Feedback">
  <table class="feedback-table data-table">
   <thead>
    <tr>
     <th scope="col" class="col-title">Title</th>
     <th scope="col" class="col-date">Date</th>
     <th scope="col" class="col-project">Project</th>
     <th scope="col" class="col-status">Status</th>
     <th scope="col" class="col-reporter">Reported by</th>
     <th scope="col" class="col-assignee">Assignees</th>
    </tr>
   </thead>
   <tbody>
    {#each reports as report (report._id)}
     {@const reporter=userById(report.reporterId)}
     {@const assignees=assigneeIds(report).map(userById).filter(Boolean)}
     {@const path=pagePath(report.page)}
     <tr class="report-row" onclick={(e)=>openReport(e,report._id)}>
      <th scope="row" class="report-title-cell">
       <a href={inboxUrl(report._id,$pageUrl.search)} class="report-link">
        <b>{report.title}</b>
       </a>
       <small class="report-meta">{report.environment}{#if report.source} · {report.source}{/if}{#if path} · {path}{/if}</small>
      </th>
      <td class="report-date-cell"><time datetime={report.createdAt}>{formatDate(report.createdAt)}</time></td>
      <td class="report-project-cell"><span class="report-project">{projectName(projects, report.projectId)}</span></td>
      <td class="report-status-cell"><StatusBadge status={report.status} /></td>
      <td class="report-reporter-cell">
       {#if reporter}
        <span class="report-avatar" title={reporterTitle(reporter)}>
         <UserAvatar user={reporter} size={28} alt={`${reporterLabel(reporter)} profile picture`}/>
        </span>
       {:else}
        <span class="report-unassigned" title="Unknown" aria-label="Unknown">—</span>
       {/if}
      </td>
      <td class="report-assignee-cell">
       {#if assignees.length}
        <div class="report-avatar-stack" title={assignees.map(userLabel).join(', ')}>
         {#each assignees.slice(0,3) as assignee (assignee._id)}
          <span class="report-avatar" title={userLabel(assignee)}>
           <UserAvatar user={assignee} size={28} alt={`${userLabel(assignee)} profile picture`}/>
          </span>
         {/each}
         {#if assignees.length>3}
          <span class="report-avatar-more" title={assignees.slice(3).map(userLabel).join(', ')}>+{assignees.length-3}</span>
         {/if}
        </div>
       {:else}
        <span class="report-unassigned" title="Unassigned" aria-label="Unassigned">—</span>
       {/if}
      </td>
     </tr>
    {/each}
   </tbody>
  </table>
 </TableRegion>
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
<style>
 .report-avatar{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}
 .report-avatar-stack{display:inline-flex;align-items:center;justify-content:center}
 .report-avatar-stack .report-avatar{border-radius:50%;box-shadow:0 0 0 2px var(--fn-surface)}
 .report-avatar-stack .report-avatar + .report-avatar,
 .report-avatar-stack .report-avatar + .report-avatar-more{margin-left:-8px}
 :global(.report-row:hover) .report-avatar-stack .report-avatar,
 :global(.report-row:hover) .report-avatar-stack .report-avatar-more{box-shadow:0 0 0 2px var(--fn-canvas)}
 .report-avatar-more{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--fn-soft);color:var(--fn-ink);font-size:11px;font-weight:700;box-shadow:0 0 0 2px var(--fn-surface);flex-shrink:0}
 .report-unassigned{color:var(--fn-muted);font-size:13px}
</style>
