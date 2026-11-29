<script lang="ts">
 import {page} from '$app/stores';
 import {invalidate} from '$app/navigation';
 import ProjectPopover from '$lib/ProjectPopover.svelte';
 import ProjectMembers from '$lib/ProjectMembers.svelte';
 import ReviewRequestDialog from '$lib/ReviewRequestDialog.svelte';
 import {api,inboxUrl} from '$lib/app/api';
 export let data;
 let memberProject='';
 let editingProject='',editLocations='';
 let error='',notice='',busy=false,newProjectName='',origins='',showReview=false,reviewProject='';
 $: ({projects,user}=data);
 const embedCode=(id:string)=>'<script data-fieldnotes-widget src="'+$page.url.origin+'/widget/'+id+'" defer></'+'script>';
 async function act(fn:()=>Promise<void>){error='';busy=true;try{await fn();}catch(e){error=(e as Error).message;}finally{busy=false;}}
 async function load(){await invalidate('app:workspace');}
</script>
{#if error}<p class="error" role="alert">{error}</p>{/if}
{#if notice}<p class="notice" role="status">{notice}</p>{/if}

 <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to focus this region to scroll the table horizontally.) -->
 <div class="projects-table-wrap" role="region" aria-label="Projects" tabindex="0">
 <table class="projects-table">
  <thead><tr><th scope="col">Project</th><th scope="col">Locations</th><th scope="col">Visitor feedback</th><th scope="col">Actions</th></tr></thead>
  <tbody>{#each projects as p}
   <tr><th scope="row">{p.name}</th><td class="project-origins">{#each p.origins as origin}<code>{origin}</code>{/each}</td>
    <td>{#if user.role==='admin'}<ProjectPopover id={'visitor-'+p._id} label={'Visitor feedback · '+p.name} text={p.visitorFeedback?'Enabled':'Disabled'}><div class="visitor-settings"><label class="visitor-toggle"><input type="checkbox" checked={p.visitorFeedback===true} disabled={busy} onchange={(e)=>{const enabled=e.currentTarget.checked;e.currentTarget.checked=p.visitorFeedback===true;act(async()=>{await api('projects/'+p._id,'PATCH',{visitorFeedback:enabled});await load();});}}/> Allow feedback from anyone</label><small>Visitors can submit feedback without signing in or installing the extension. Existing feedback stays private.</small>{#if p.visitorFeedback}<label>Website embed code<textarea readonly rows="3" value={embedCode(p._id)}></textarea></label><button class="secondary" onclick={()=>act(async()=>{await navigator.clipboard.writeText(embedCode(p._id));notice='Embed code copied.';})}>Copy embed code</button><small>Add this script to the approved website to show its feedback button.</small>{/if}</div></ProjectPopover>{:else}<span>{p.visitorFeedback?'Enabled':'Disabled'}</span>{/if}</td>
    <td><ProjectPopover id={'actions-'+p._id} label={'Actions for '+p.name} menu><a role="menuitem" href={inboxUrl('',new URLSearchParams({projectId:p._id}).toString())}>View feedback</a>{#if user.role==='admin'}<button role="menuitem" disabled={busy} onclick={()=>{memberProject='';editingProject=p._id;editLocations=p.origins.join('\n');error='';notice='';}}>Edit locations</button><button role="menuitem" disabled={busy} onclick={()=>{memberProject=p._id;editingProject='';}}>Manage members</button><button role="menuitem" onclick={()=>{reviewProject=p._id;showReview=true;}}>Request review</button>{/if}</ProjectPopover></td>
   </tr>
   {#if memberProject===p._id&&user.role==='admin'}<tr><td colspan="4">{#key p._id}<ProjectMembers project={p} onSaved={load} onClose={()=>memberProject=''}/>{/key}</td></tr>{/if}
   {#if editingProject===p._id&&user.role==='admin'}<tr><td colspan="4"><form class="location-editor" aria-label={'Edit locations for '+p.name} onsubmit={(event)=>{event.preventDefault();act(async()=>{await api('projects/'+p._id,'PATCH',{origins:editLocations.split('\n').map(value=>value.trim()).filter(Boolean)});await load();editingProject='';notice='Allowed locations updated for '+p.name+'.';});}}><h3>Edit locations · {p.name}</h3><label>Allowed locations · one per line<textarea bind:value={editLocations} required rows="5" disabled={busy}></textarea></label><small>Keep existing entries you still need. Use a website origin, a full file URL, or a folder URL ending in / to include its files.</small><div class="location-actions"><button disabled={busy}>{busy?'Saving…':'Save locations'}</button><button type="button" class="secondary" disabled={busy} onclick={()=>editingProject=''}>Cancel</button></div></form></td></tr>{/if}
  {:else}<tr><td colspan="4" class="projects-empty">No projects yet.</td></tr>{/each}</tbody>
 </table>
</div>{#if user.role==='admin'}<form class="card project-form" onsubmit={(e)=>{e.preventDefault();act(async()=>{await api('projects','POST',{name:newProjectName,origins:origins.split('\n').map(x=>x.trim()).filter(Boolean)});newProjectName='';origins='';await load();});}}><h2>Create a project</h2><label>Project name<input bind:value={newProjectName} required maxlength="100" placeholder="Marketing website"/></label><label>Allowed websites or files · one per line<textarea bind:value={origins} required placeholder={'https://example.com\nfile:///C:/Docs/'}></textarea></label><small>Use an exact website origin, a file URL, or a file folder URL ending in / to include its contents. No wildcards.</small><button disabled={busy}>Create project</button></form>{:else}<p>Ask your workspace admin to create projects.</p>{/if}
{#if showReview}<ReviewRequestDialog {projects} initialProject={reviewProject} onClose={()=>showReview=false} onSent={()=>void act(load)}/>{/if}
<style>:global(.dashboard) .visitor-settings{margin:0;border:0;padding:0;min-width:0;max-width:none}.location-editor{max-width:850px}.location-editor h3{margin-top:0}.location-editor textarea{min-height:130px;overflow-wrap:anywhere}.location-actions{display:flex;gap:10px;margin-top:16px}</style>
