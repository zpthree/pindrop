<script lang="ts">
 import StatusBadge from '../../src/lib/app/StatusBadge.svelte';
 import FormMessages from '../../src/lib/app/FormMessages.svelte';
 import {searchSelect} from '../../src/lib/search-select';
 import {onMount} from 'svelte';
 export let page:string;
 let selectedProject='',projects:{_id:string;name:string}[]=[];
 let title='',description='',busy=false,error='',notice='',projectName='',reports:Record<string,any>[]=[],showResolved=false;
 $: visibleReports=showResolved?reports:reports.filter(report=>report.status!=='resolved');
 $: resolvedCount=reports.filter(report=>report.status==='resolved').length;
 async function request(type:string,values:Record<string,unknown>={}){
  const result=await chrome.runtime.sendMessage({type,expectedPage:page,projectId:selectedProject||undefined,...values});
  if(result.error)throw new Error(result.error);return result;
 }
 async function refresh(){const result=await request('file-feedback');projectName=result.projectName;projects=result.projects||[];selectedProject=result.projectId||'';reports=result.reports;}
 onMount(()=>{void refresh().catch(cause=>error=cause.message);});
 async function review(){error='';try{await request('pdf-open');window.close();}catch(cause){error=(cause as Error).message;}}
 async function submit(){
  busy=true;error='';notice='';
  try{await request('file-create',{title,description});title='';description='';notice='Feedback saved.';await refresh();}
  catch(cause){error=(cause as Error).message;}finally{busy=false;}
 }
</script>
<section>
 <h2>{projectName||'File feedback'}</h2>
 <p class="path">{page}</p>
 {#if projects.length>1}<label>Save feedback to<select use:searchSelect={selectedProject} bind:value={selectedProject} disabled={busy} onchange={()=>{error='';void refresh().catch(cause=>error=cause.message);}}><option value="" disabled>Choose a project</option>{#each projects as project}<option value={project._id}>{project.name}</option>{/each}</select></label>{/if}
 <button type="button" class="secondary" disabled={!selectedProject||busy} onclick={review}>Review PDF · Place pins</button><p>Open the PDF review viewer to place pins, or leave a quick note below.</p>
 <form onsubmit={(event)=>{event.preventDefault();submit();}}>
  <label>Title<input bind:value={title} required maxlength="200" placeholder="What needs attention?"/></label>
  <label>Details<textarea bind:value={description} maxlength="10000" rows="4" placeholder="Page 3, bottom paragraph…"></textarea></label>
  <button disabled={busy||!selectedProject}>{busy?'Saving…':'Save feedback'}</button>
 </form>
 <FormMessages {error} {notice} />
 <h3>Feedback on this file</h3>
 {#if resolvedCount}<label class="toggle resolved-toggle"><input type="checkbox" bind:checked={showResolved}/> Show resolved ({resolvedCount})</label>{/if}
 {#each visibleReports as report}
  <article>
   <b>{report.title}</b>
   <StatusBadge status={report.status} />
   {#if report.description}<p>{report.description}</p>{/if}
  </article>
 {:else}
  <p>{resolvedCount&&!showResolved?'All feedback on this file is resolved.':'No feedback yet.'}</p>
 {/each}
</section>
<style>
 section h2 {margin:0}
 .path {font-size:12px;margin-top:4px}
 section button {width:100%}
 article {display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 12px;padding:12px 0;border-top:1px solid var(--fn-border)}
 article b {flex:1 1 160px;font-weight:600}
 article p {width:100%;margin:0;white-space:pre-wrap;color:var(--fn-body)}
</style>
