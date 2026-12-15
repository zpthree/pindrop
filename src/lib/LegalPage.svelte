<script lang="ts">
 import MarketingHeader from './MarketingHeader.svelte';
 import MarketingFooter from './MarketingFooter.svelte';
 import './marketing.css';

 export let title: string;
 export let description: string;
 export let updated = '2026-12-12';
</script>

<svelte:head>
 <title>{title} · pindrop</title>
 <meta name="description" content={description} />
</svelte:head>

<div class="marketing standalone">
 <MarketingHeader />
 <main>
  <h1><span class="highlight">{title}</span></h1>
  <p class="updated">Last updated <time datetime={updated}>{new Date(updated).toLocaleDateString('en-US', {dateStyle:'long', timeZone:'UTC'})}</time></p>
  <article><slot /></article>
 </main>
 <MarketingFooter />
</div>

<style>
 main {max-width:720px;padding-block:clamp(44px,6vw,80px)}
 h1 {font:700 clamp(30px,6vw,60px)/1.12 var(--heading);letter-spacing:-.05em;margin:0;text-wrap:balance}
 .highlight {box-decoration-break:clone}
 .updated {font-size:14px;margin:16px 0 36px;color:var(--subtle)}
 article {color:var(--subtle);line-height:1.75}
 article :global(h2) {font:600 clamp(22px,3vw,26px)/1.25 var(--heading);letter-spacing:-.03em;color:var(--text);margin:36px 0 12px}
 article :global(p) {margin:0 0 14px}
 article :global(a) {color:var(--text);font-weight:600;text-underline-offset:3px}
</style>
