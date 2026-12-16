<script lang="ts">
 import TableRegion from './TableRegion.svelte';
 import StatusBadge from './StatusBadge.svelte';
 import { assigneeIds, formatDate, projectName, reportApprovals, requiredApproverIds, type Project } from './feedback.ts';
 import {goto} from '$app/navigation';
 import {inboxUrl} from './api.ts';
 import UserAvatar from '#lib/UserAvatar.svelte';

 export let reports:Record<string,any>[];
 export let projects:Project[];
 export let users:Record<string,any>[];
 export let search='';
 const labels:Record<string,string>={reported:'Reported',assigned:'Assigned',commented:'Commented',mentioned:'Tagged'};
 const userById=(id:string|null|undefined)=>id?users.find((u:Record<string,any>)=>u._id===id)||null:null;
 const userLabel=(u:Record<string,any>|null)=>u?.name||u?.username||u?.email||'';
 const reporterLabel=(u:Record<string,any>|null)=>u?.guest?(u.name||'Guest'):(u?.name||u?.username||u?.email||'Unknown');
 const reporterTitle=(u:Record<string,any>|null)=>u?.guest?`${u.name||'Guest'} · Visitor`:reporterLabel(u);
 const pagePath=(value:string)=>{try{return new URL(value).pathname;}catch{return '';}};
 let closeActive: (()=>void)|undefined;
 function urlTooltip(tip:HTMLElement){
  if(typeof tip.showPopover!=='function'){
   tip.hidden=true;
   return;
  }
  let focusOpen=false;
  const cell=tip.closest('th')!;
  const meta=cell.querySelector<HTMLElement>('.report-meta')!;
  const link=cell.querySelector('a')!;
  let timer:ReturnType<typeof setTimeout>;
  function hide(){
   clearTimeout(timer);
   focusOpen=false;
   if(closeActive===hide)closeActive=undefined;
   if(tip.matches(':popover-open'))tip.hidePopover();
   window.removeEventListener('scroll',onScroll,true);
   window.removeEventListener('resize',hide);
   window.removeEventListener('keydown',onKey);
  }
  function onKey(event:KeyboardEvent){if(event.key==='Escape')hide();}
  function onScroll(event:Event){if(event.target!==tip)hide();}
  function cancelHide(){clearTimeout(timer);}
  function leave(){
   cancelHide();
   if(!focusOpen)timer=setTimeout(hide,120);
  }
  function show(){
   cancelHide();
   if(closeActive!==hide)closeActive?.();
   closeActive=hide;
   if(!tip.matches(':popover-open'))tip.showPopover();
   const rect=meta.getBoundingClientRect();
   const gap=8;
   const above=rect.top-tip.offsetHeight-gap;
   const below=rect.bottom+gap;
   tip.style.left=Math.max(gap,Math.min(rect.left,window.innerWidth-tip.offsetWidth-gap))+'px';
   tip.style.top=Math.max(gap,above>=gap?above:Math.min(below,window.innerHeight-tip.offsetHeight-gap))+'px';
   window.addEventListener('scroll',onScroll,true);
   window.addEventListener('resize',hide);
   window.addEventListener('keydown',onKey);
  }
  const controller=new AbortController();
  const {signal}=controller;
  meta.addEventListener('mouseenter',show,{signal});
  meta.addEventListener('mouseleave',leave,{signal});
  tip.addEventListener('mouseenter',cancelHide,{signal});
  tip.addEventListener('mouseleave',leave,{signal});
  link.addEventListener('focus',()=>{if(link.matches(':focus-visible')){focusOpen=true;show();}},{signal});
  link.addEventListener('blur',hide,{signal});
  return {destroy(){controller.abort();hide();}};
 }
 function openReport(event:MouseEvent,id:string){
  if(event.defaultPrevented||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey||event.button!==0)return;
  if((event.target as HTMLElement|null)?.closest('a,button,input,select,textarea,[role=tooltip]'))return;
  void goto(inboxUrl(id,search));
 }
</script>
 <TableRegion label="Feedback">
  <table class="feedback-table data-table">
   <thead>
    <tr>
     <th scope="col" class="col-title">Title</th>
     <th scope="col" class="col-date">Date</th>
     <th scope="col" class="col-project">Project</th>
     <th scope="col" class="col-environment">Environment</th>
     <th scope="col" class="col-status">Status</th>
     <th scope="col" class="col-reporter">Reported by</th>
     <th scope="col" class="col-assignee">Assignees</th>
    </tr>
   </thead>
   <tbody>
    {#each reports as report (report._id)}
     {@const reporter=userById(report.reporterId)}
     {@const assignees=assigneeIds(report).map(userById).filter(user=>user!==null)}
     {@const reqApprovers=requiredApproverIds(report)}
     {@const reqApproverSet=new Set(reqApprovers)}
     {@const approvals=reportApprovals(report)}
     {@const approvedSet=new Set(approvals.map(item=>item.userId))}
     {@const path=pagePath(report.page)}
     <tr class="report-row" onclick={(e)=>openReport(e,report._id)}>
      <th scope="row" class="report-title-cell">
       <a href={inboxUrl(report._id,search)} class="report-link" aria-describedby={path ? `url-${report._id}` : undefined}>
        <b>{report.title}</b>
       </a>
       {#if report.source || path}
        <small class="report-meta">{[report.source,path].filter(Boolean).join(' · ')}</small>
       {/if}
       {#if path}
        <span use:urlTooltip id={`url-${report._id}`} class="url-tooltip" role="tooltip" popover="manual">{report.page}</span>
       {/if}
       {#if report.involvement}
        <small>{Object.entries(report.involvement).filter(([,included])=>included).map(([key])=>labels[key]).join(' · ')}{#if report.visitorSubmitted} · {reporter?.hasContactEmail === false ? 'No email provided' : 'Email unverified'}{/if}</small>
       {/if}
      </th>
      <td class="report-date-cell"><time datetime={report.createdAt}>{formatDate(report.createdAt)}</time></td>
      <td class="report-project-cell"><span class="report-project">{projectName(projects, report.projectId)}</span></td>
      <td class="report-environment-cell">
       {#if report.environment}<span title={report.environment} class="badge environment">{report.environment}</span>{:else}—{/if}
      </td>
      <td class="report-status-cell">
       <div class="report-status-stack">
        <StatusBadge status={report.status} />
        {#if reqApprovers.length && report.status !== 'resolved'}
         <span class="approval-pill" class:complete={approvals.length >= reqApprovers.length} title={`${approvals.length} of ${reqApprovers.length} required approvals`}>
          {approvals.length}/{reqApprovers.length} approved
         </span>
        {/if}
       </div>
      </td>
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
        {@const assigneeTitle=(u:Record<string,any>)=>reqApproverSet.has(u._id)?`${userLabel(u)} (${approvedSet.has(u._id)?'Approved':'Approval required'})`:userLabel(u)}
        <div class="report-avatar-stack" title={assignees.map(assigneeTitle).join(', ')}>
         {#each assignees.slice(0,3) as assignee (assignee._id)}
          <span class="report-avatar" title={assigneeTitle(assignee)}>
           <UserAvatar user={assignee} size={28} alt={`${userLabel(assignee)} profile picture`}/>
          </span>
         {/each}
         {#if assignees.length>3}
          <span class="report-avatar-more" title={assignees.slice(3).map(assigneeTitle).join(', ')}>+{assignees.length-3}</span>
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
<style>
 .url-tooltip {
  position:fixed;
  inset:auto;
  margin:0;
  padding:9px 12px;
  width:max-content;
  max-width:min(420px,calc(100vw - 16px));
  max-height:40vh;
  box-sizing:border-box;
  overflow:auto;
  overflow-wrap:anywhere;
  white-space:normal;
  border:1px solid var(--fn-border);
  border-radius:var(--fn-radius);
  background:var(--fn-surface);
  color:var(--fn-ink);
  box-shadow:0 6px 20px #2b121426;
  font-size:13px;
  font-weight:400;
  line-height:1.5;
  cursor:text;
 }

 .report-avatar{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}
 .report-avatar-stack{display:inline-flex;align-items:center;justify-content:center}
 .report-avatar-stack .report-avatar{border-radius:50%;box-shadow:0 0 0 2px var(--fn-surface)}
 .report-avatar-stack .report-avatar + .report-avatar,
 .report-avatar-stack .report-avatar + .report-avatar-more{margin-left:-8px}
 :global(.report-row:hover) .report-avatar-stack .report-avatar,
 :global(.report-row:hover) .report-avatar-stack .report-avatar-more{box-shadow:0 0 0 2px var(--fn-canvas)}
 .report-avatar-more{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--fn-soft);color:var(--fn-ink);font-size:11px;font-weight:700;box-shadow:0 0 0 2px var(--fn-surface);flex-shrink:0}
 .report-unassigned{color:var(--fn-muted);font-size:13px}
 .report-status-stack{display:flex;flex-direction:column;align-items:flex-start;gap:4px}
 .approval-pill{display:inline-flex;align-items:center;padding:1px 6px;border-radius:999px;background:var(--fn-soft);color:var(--fn-muted);font-size:11px;font-weight:600;white-space:nowrap}
 .approval-pill.complete{color:var(--fn-ink)}
</style>
