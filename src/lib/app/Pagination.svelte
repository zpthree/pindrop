<script lang="ts">
 import { page } from '$app/state';
 import { toStore } from 'svelte/store';

 const pageUrl = toStore(() => page.url);

 export let label: string;
 export let current: number;
 export let total: number;
 export let pageSize: number;

 $: pages = Math.max(1, Math.ceil(total / pageSize));

 function href(url: Pick<URL, 'search' | 'pathname'>, number: number) {
  const params = new URLSearchParams(url.search);
  if (number === 1) params.delete('page');
  else params.set('page', String(number));
  return url.pathname + (params.size ? '?' + params : '');
 }
</script>

{#if current > 1 || pages > 1}
 <nav aria-label={label}>
  {#if current > 1}<a rel="prev" href={href($pageUrl, Math.min(current - 1, pages))}>Previous</a>{/if}
  <span class="muted">Page {current} of {pages}</span>
  {#if current < pages}<a rel="next" href={href($pageUrl, current + 1)}>Next</a>{/if}
 </nav>
{/if}

<style>
 nav {display:flex;justify-content:center;align-items:center;gap:16px;padding:16px 0;flex-wrap:wrap}
</style>
