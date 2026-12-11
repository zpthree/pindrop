<script lang="ts">
 import {page} from '$app/stores';
 import {goto} from '$app/navigation';
 import {searchSelect} from '$lib/search-select';
 import {inboxUrl} from '$lib/app/api';
 import NewFeedback from '$lib/app/NewFeedback.svelte';
 import UserAvatar from '$lib/UserAvatar.svelte';
 export let data;
 let projectId='',status='',assigneeId='',query='',environment='',showNew=false;
 $: projectId=data.filters.projectId;
 $: status=data.filters.status;
 $: assigneeId=data.filters.assigneeId;
 $: environment=data.filters.environment;
 $: query=data.filters.q;
 $: ({projects,users,reports}=data);
 $: resolvedSearch=(()=>{const params=new URLSearchParams($page.url.searchParams);params.delete('page');params.set('status','resolved');return params.toString();})();
 const statusLabels:Record<string,string>={open:'Open',in_progress:'In progress',resolved:'Resolved'};
 const projectName=(id:string)=>projects.find((p:Record<string,any>)=>p._id===id)?.name||'Project';
 const userById=(id:string|null|undefined)=>id?users.find((u:Record<string,any>)=>u._id===id)||null:null;
 const reportAssignees=(report:Record<string,any>)=>{
  const ids=Array.isArray(report.assigneeIds)?report.assigneeIds:(report.assigneeId?[report.assigneeId]:[]);
  return ids.map((id:string)=>userById(id)).filter(Boolean) as Record<string,any>[];
 };
 const userLabel=(u:Record<string,any>|null)=>u?.name||u?.username||u?.email||'';
 const reporterLabel=(u:Record<string,any>|null)=>u?.guest?(u.name||'Guest'):(u?.name||u?.username||u?.email||'Unknown');
 const reporterTitle=(u:Record<string,any>|null)=>u?.guest?`${u.name||'Guest'} · Visitor`:reporterLabel(u);
 const statusLabel=(value:string)=>statusLabels[value]||value.replace('_',' ');
 const date=(value:string)=>new Date(value).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});
 const pagePath=(value:string)=>{try{return new URL(value).pathname;}catch{return '';}};
 async function applyFilters(){
  const params=new URLSearchParams();
  for(const [key,value] of Object.entries({projectId,status,assigneeId,q:query,environment}))if(value)params.set(key,value);
  await goto(inboxUrl('',params.toString()),{noScroll:true,keepFocus:true});
 }
 function pageUrl(search:string,pageNumber:number){
  const params=new URLSearchParams(search);
  if(pageNumber>1)params.set('page',String(pageNumber));else params.delete('page');
  return inboxUrl('',params.toString());
 }
 function openReport(event:MouseEvent,id:string){
  if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return;
  if((event.target as HTMLElement|null)?.closest('a,button,input,select,textarea'))return;
  void goto(inboxUrl(id,$page.url.search));
 }
</script>
<form class="filters" onsubmit={(e)=>{e.preventDefault();applyFilters();}}><input aria-label="Search titles" placeholder="Search feedback" bind:value={query}/><select use:searchSelect={projectId} aria-label="Project filter" bind:value={projectId}><option value="">All projects</option>{#each projects as p}<option value={p._id}>{p.name}</option>{/each}</select><select use:searchSelect={status} aria-label="Status filter" bind:value={status}><option value="">Unresolved</option><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option><option value="all">All statuses</option></select><select use:searchSelect={assigneeId} aria-label="Assignee filter" bind:value={assigneeId}><option value="">All assignees</option>{#each users.filter((u:Record<string,any>)=>!u.guest) as u}<option value={u._id}>{u.email}</option>{/each}</select><input aria-label="Environment filter" placeholder="Environment" bind:value={environment}/><button class="secondary">Filter</button></form>
<!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to focus this region to scroll the table horizontally.) -->
<div class="report-list" role="region" aria-label="Feedback" tabindex="0">
 {#if reports.length}
  <table class="feedback-table">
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
     {@const assignees=reportAssignees(report)}
     {@const path=pagePath(report.page)}
     <tr class="report-row" onclick={(e)=>openReport(e,report._id)}>
      <th scope="row" class="report-title-cell">
       <a href={inboxUrl(report._id,$page.url.search)} class="report-link">
        <b>{report.title}</b>
       </a>
       <small class="report-meta">{report.environment}{#if report.source} · {report.source}{/if}{#if path} · {path}{/if}</small>
      </th>
      <td class="report-date-cell"><time datetime={report.createdAt}>{date(report.createdAt)}</time></td>
      <td class="report-project-cell"><span class="report-project">{projectName(report.projectId)}</span></td>
      <td class="report-status-cell"><span class="badge {report.status}">{statusLabel(report.status)}</span></td>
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
 {:else}
  <div class="empty"><div>◈</div><h2>A clear starting point</h2><p>{projects.length?'No feedback matches this view. Capture your first observation.':'Create a project to start collecting feedback.'}</p><div class="empty-actions"><button onclick={()=>{if(projects.length)showNew=true;else void goto('/projects');}}>{projects.length?'New feedback':'View projects'}</button>{#if projects.length&&!data.filters.status}<a class="secondary" href={inboxUrl('',resolvedSearch)}>Show resolved</a>{/if}</div></div>
 {/if}
</div>
{#if data.pageNumber>1||data.total>data.limit}
 <nav class="feedback-pages" aria-label="Feedback pages">
  {#if data.pageNumber>1}<a rel="prev" href={pageUrl($page.url.search,data.pageNumber-1)}>Previous</a>{/if}
  <span>Page {data.pageNumber} of {Math.max(1,Math.ceil(data.total/data.limit))}</span>
  {#if data.pageNumber*data.limit<data.total}<a rel="next" href={pageUrl($page.url.search,data.pageNumber+1)}>Next</a>{/if}
 </nav>
{/if}
{#if showNew}<NewFeedback {projects} initialProject={projectId} search={$page.url.search} onClose={()=>showNew=false}/>{/if}
<style>
 .feedback-pages{display:flex;justify-content:center;align-items:center;gap:1rem;padding:1rem}
 .report-avatar{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}
 .report-avatar-stack{display:inline-flex;align-items:center;justify-content:center}
 .report-avatar-stack .report-avatar{border-radius:50%;box-shadow:0 0 0 2px var(--fn-surface)}
 .report-avatar-stack .report-avatar + .report-avatar,
 .report-avatar-stack .report-avatar + .report-avatar-more{margin-left:-8px}
 :global(.report-row:hover) .report-avatar-stack .report-avatar,
 :global(.report-row:hover) .report-avatar-stack .report-avatar-more{box-shadow:0 0 0 2px var(--fn-canvas)}
 .report-avatar-more{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--fn-soft);color:var(--fn-ink);font-size:11px;font-weight:700;box-shadow:0 0 0 2px var(--fn-surface);flex-shrink:0}
 .report-unassigned{color:var(--fn-muted);font-size:13px}
 .empty-actions{display:inline-flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap}
</style>
