<script lang="ts">
 export let src: string;
 export let split: number;
 let loaded = false;
 let failed = false;
</script>

{#if failed}
 <span class="message" role="status">Could not load the earlier screenshot.</span>
{:else}
 <img {src} alt="Before" onerror={() => failed = true} onload={() => loaded = true} />
{/if}
{#if loaded}
 <input type="range" min="0" max="100" step="1" bind:value={split}
  aria-label="Compare screenshots" aria-valuetext={split + '% before, ' + (100-split) + '% after'} />
 <div class="divider" aria-hidden="true">
  <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
   <path d="m12 11-5 5 5 5m8-10 5 5-5 5"/>
  </svg>
 </div>
{/if}

<style>
 img, input {position:absolute; inset:0; width:100%; height:100%; margin:0; padding:0; border:0; border-radius:inherit}
 img {object-fit:contain; clip-path:inset(0 calc(100% - var(--split)) 0 0); background:var(--fn-surface)}
 input {appearance:none; background:transparent; opacity:0; cursor:ew-resize; touch-action:pan-y; z-index:1}
 input::-webkit-slider-thumb {appearance:none; width:1px; height:100%}
 input::-moz-range-thumb {width:1px; height:100%; border:0}
 .divider {position:absolute; top:0; bottom:0; left:var(--split); transform:translateX(-50%); width:3px; background:white; box-shadow:0 0 3px #0009; pointer-events:none}
 svg {position:absolute; top:50%; left:50%; transform:translate(-50%,-50%); width:36px; height:36px; background:white; border-radius:50%; color:#252123; box-shadow:0 1px 6px #0005}
 input:focus-visible + .divider svg {outline:3px solid var(--fn-focus); outline-offset:2px}
 .message {position:absolute; left:50%; bottom:8px; transform:translateX(-50%); width:max-content; max-width:95%; padding:6px 10px; border-radius:6px; line-height:1.4; color:white; background:#171515e6; font-size:13px}
</style>
