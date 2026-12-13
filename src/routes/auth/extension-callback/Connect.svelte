<script lang="ts">
 import MountainLandscape from '#lib/MountainLandscape.svelte';
 import glyph from '#lib/pindrop.svg?raw';
 export let workspace:string;
</script>

<main>
 <div class="wordmark">{@html glyph}pindrop</div>
 <section aria-labelledby="heading">
  <div class="landscape"><MountainLandscape /></div>
  <div class="controls">
   <h1 id="heading">Connect <span class="highlight">Chrome</span></h1>
   <p>Feedback you send from the pindrop extension will go to this workspace.</p>
   <dl>
    <div>
     <dt>Account</dt>
     <dd id="account"></dd>
    </div>
    <div>
     <dt>Workspace</dt>
     <dd>{workspace}</dd>
    </div>
   </dl>
   <button class="marketing-button" type="button">Connect extension
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
   </button>
   <p role="status">Wrong account? Switch accounts in pindrop, then reopen the extension.</p>
  </div>
 </section>
</main>
