<script lang="ts">
 import BrandMark from '../../src/lib/BrandMark.svelte';
 import {onMount} from 'svelte';
 import FileFeedback from './FileFeedback.svelte';
 import {icons} from './icons';
 let filePage='';
 let portal=import.meta.env.VITE_PORTAL_ORIGIN||'http://localhost:5173',code='',email='',environment='production',message='',paired=false,busy=false,ready=false,changePairing=false;
 onMount(async()=>{try{const settings=await chrome.runtime.sendMessage({type:'settings'});portal=settings.portal||portal;environment=settings.environment||environment;paired=settings.paired;filePage=settings.filePage||'';message=filePage?'':settings.error||'';if(paired&&!filePage)await openSidebar();}catch(e){message=(e as Error).message;}finally{ready=true;}});
 async function pair(){busy=true;message='';try{const url=new URL(portal);if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))throw new Error('Use HTTPS or local development HTTP');const result=await chrome.runtime.sendMessage({type:'pair',portal:url.origin,email,code,environment});if(result.error)throw new Error(result.error);paired=true;changePairing=false;code='';if(result.filePage){filePage=result.filePage;message='';}else if(result.activationError)message=result.activationError;else window.close();}catch(e){message=(e as Error).message;}finally{busy=false;}}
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
  {#if !paired || changePairing}
   <h1>Sign in</h1>
   <p>Enter your email and one-time sign-in code.</p>
   <form onsubmit={event=>{event.preventDefault();void pair();}}>
    <label>Portal URL<input bind:value={portal} placeholder="https://feedback.example.com"/></label>
    <label>Email<input type="email" bind:value={email} autocomplete="email"/></label>
    <label>Sign-in code<input bind:value={code} inputmode="numeric" autocomplete="one-time-code" maxlength="8"/></label>
    <label>Environment<input bind:value={environment} maxlength="80"/></label>
    <button disabled={busy}>Sign in</button>
   </form>
  {:else}
   {#if filePage}
    <FileFeedback page={filePage}/>
   {:else}
    <p>Open a website to use the feedback sidebar.</p>
    <button disabled={busy} onclick={openSidebar}>Open sidebar</button>
   {/if}
   <button class="secondary change" onclick={()=>changePairing=true}>Change sign-in</button>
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
 main label {margin:12px 0;gap:4px}
 main input {padding:8px 12px}
 main button {width:100%}
 main .change,main .error {margin:14px 0 0}
</style>
