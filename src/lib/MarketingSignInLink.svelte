<script lang="ts">
 export let outline = false;
 export let href = '/login';
</script>

<a class="marketing-button" class:outline {href}>
 {outline ? 'Sign in' : 'Sign in to pindrop'}
 {#if outline}
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
   <path stroke-linecap="round" stroke-linejoin="round" d="m4.5 19.5 15-15m0 0H8.25m11.25 0v11.25" />
  </svg>
 {:else}
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
   <path stroke-linecap="round" stroke-linejoin="round" d="M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3" />
  </svg>
 {/if}
</a>

<style>
 a svg {width:18px;height:18px;flex:none}
 a.outline svg {width:15px;height:15px}
</style>
