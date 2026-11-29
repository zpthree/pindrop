<script lang="ts">
 import {searchSelect} from '$lib/search-select';
 import {goto} from '$app/navigation';
 import {api,inboxUrl} from '$lib/app/api';
 export let projects:Record<string,any>[];
 export let initialProject='';
 export let search='';
 export let onClose:()=>void;
 let pairProject=initialProject||projects[0]?._id||'',title='',description='',page='',reportEnv='production',busy=false,error='';
 async function act(fn:()=>Promise<void>){error='';busy=true;try{await fn();}catch(e){error=(e as Error).message;}finally{busy=false;}}
 async function saveReport(){
  const created=await api('reports','POST',{projectId:pairProject,title,description,page,environment:reportEnv});
  await goto(inboxUrl(created._id,search),{invalidateAll:true});onClose();
 }
</script>
<div class="shade"><div class="modal" role="dialog" aria-modal="true" aria-label="New feedback" tabindex="-1"><button class="close secondary" onclick={onClose}>Close</button><span class="eyebrow">CAPTURE AN OBSERVATION</span><h2>New feedback</h2><form onsubmit={(e)=>{e.preventDefault();act(saveReport);}}><label>Project<select use:searchSelect={pairProject} bind:value={pairProject} required>{#each projects as p}<option value={p._id}>{p.name}</option>{/each}</select></label><label>Title<input bind:value={title} required maxlength="200" placeholder="What needs attention?"/></label><label>Page or file URL<input type="url" bind:value={page} required placeholder="https://example.com/page"/></label><label>Environment<input bind:value={reportEnv} required maxlength="80"/></label><label>Description<textarea bind:value={description} maxlength="10000" placeholder="What happened? What did you expect?"></textarea></label><small>Local files can use file:/// URLs. Use the Chrome extension to attach an element pin and screenshot.</small>{#if error}<p class="error">{error}</p>{/if}<button disabled={busy||!projects.length}>Create feedback</button></form></div></div>