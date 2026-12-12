<script lang="ts">
 import BrandMark from '../../src/lib/BrandMark.svelte';
 import {onMount} from 'svelte';
 import FileFeedback from './FileFeedback.svelte';
 import {icons} from './icons';
 let filePage='',environment='production',message='',paired=false,busy=false,ready=false;
 onMount(()=>{
  const authChanged=(changes:Record<string,chrome.storage.StorageChange>,area:string)=>{
   if(area==='local'&&changes.token&&!changes.token.newValue)paired=false;
  };
  chrome.storage.onChanged.addListener(authChanged);
  return ()=>chrome.storage.onChanged.removeListener(authChanged);
 });
 onMount(async()=>{
  try{
   const settings=await chrome.runtime.sendMessage({type:'settings'});
   environment=settings.environment||environment;
   paired=settings.paired;
   filePage=settings.filePage||'';
   message=filePage?'':settings.error||'';
   if(paired&&!filePage)await openSidebar();
  }catch(e){message=(e as Error).message;}
  finally{ready=true;}
 });
 async function signIn(){
  busy=true;message='';
  try{
   const result=await chrome.runtime.sendMessage({type:'sign-in'});
   if(result.error)throw new Error(result.error);
   window.close();
  }catch(e){message=(e as Error).message;}
  finally{busy=false;}
 }
 async function openSidebar(){busy=true;message='';try{const response=await chrome.runtime.sendMessage({type:'activate',environment});if(response.error)throw new Error(response.error);window.close();}catch(e){message=(e as Error).message;try{const settings=await chrome.runtime.sendMessage({type:'settings'});paired=!!settings.paired;}catch{}}finally{busy=false;}}
</script>

<header class="extension-header">
 <div class="extension-brand"><BrandMark size="sm" /></div>
 <button class="icon-control" aria-label="Settings" title="Settings" onclick={()=>chrome.runtime.openOptionsPage()}>{@html icons.settings}</button>
</header>
<main>
 {#if !ready}
  <p role="status">Opening feedback…</p>
 {:else}
  {#if !paired}
   <h1>Sign in to pindrop</h1>
   <p>Continue in a new tab with your pindrop account.</p>
   <button disabled={busy} onclick={signIn}>{busy?'Opening pindrop…':'Sign in'}</button>
  {:else}
   {#if filePage}
    <FileFeedback page={filePage}/>
   {:else}
    <p>Open a website to use the feedback sidebar.</p>
    <button disabled={busy} onclick={openSidebar}>Open sidebar</button>
   {/if}
  {/if}
  {#if message}<p class="error" role="alert">{message}</p>{/if}
 {/if}
</main>

<style>
 :global(body) {width:368px}
 main {padding:16px 20px 20px}
 .extension-header {padding-inline:20px}
 main h1 {font-size:22px;letter-spacing:-.5px;margin:0}
 main p {margin:4px 0 14px}
 main button {width:100%}
 main .error {margin:14px 0 0}
</style>
