<script lang="ts">
 import SiteFooter from '#lib/SiteFooter.svelte';
 import PageLink from '#lib/PageLink.svelte';
 import ThemeSwitcher from '#lib/ThemeSwitcher.svelte';
 import BrandMark from '#lib/BrandMark.svelte';
 import { DEFAULT_BRANDING } from '#lib/branding.ts';

 let { data } = $props();
 const branding = $derived(data.branding ?? DEFAULT_BRANDING);
 const hasUploads = $derived(data.reviewPages.some(item => item.uploaded));
 const hasPages = $derived(data.reviewPages.some(item => !item.uploaded));
</script>

<svelte:head>
 <title>Review {data.project} · {branding.appName}</title>
 <meta name="referrer" content="no-referrer"/>
 <meta name="robots" content="noindex,nofollow"/>
</svelte:head>

<div class="standalone">
 <main>
  <div class="brand"><BrandMark {branding}/></div>
  <h1>Help improve {data.project}</h1>
  <p>{#if data.expiresAt}This review guide expires {new Date(data.expiresAt).toLocaleString('en-US',{timeZone:'UTC'})} UTC.{:else}This review guide is available until revoked.{/if}</p>
  {#if data.reviewPages.length}
   <section>
    <h2>{hasPages ? hasUploads ? 'Pages and files' : 'Pages' : 'Files'} to review</h2>
    {#if data.reviewNotes}<p class="review-notes">{data.reviewNotes}</p>{/if}
    <ol>
     {#each data.reviewPages as item}
      <li><PageLink url={item.link} label={item.label}/></li>
     {/each}
    </ol>
   </section>
  {:else}
   <p>There are no items available to review.</p>
  {/if}
  {#if hasUploads}<section><h2>Review uploaded files</h2><p>Select a file name above to view the image, PDF, or video and report an issue. Anyone with an active review link can access these files.</p></section>{/if}
  {#if hasPages}
   {#if data.canReviewPages}
    <section>
     <h2>How to report an issue</h2>
     <ol>
      <li>Open a page above and review it.</li>
      <li>Report issues directly on the page or file.</li>
      <li>Write a summary, add any useful details, and send it to the team.</li>
     </ol>
     <p>No account is required.</p>
    </section>
   {:else}
    <p>Reporting website issues is unavailable for this guide. Ask the project owner for a new link.</p>
   {/if}
  {/if}
  <div class="appearance"><ThemeSwitcher/></div>
 </main>
 <SiteFooter />
</div>

<style>
 .appearance{display:flex;justify-content:center;padding:16px 0}
 .review-notes{white-space:pre-wrap}
 :global(body){margin:0;background:var(--fn-canvas);color:var(--fn-ink);font:16px/1.65 system-ui}
 main{max-width:720px;padding-block:48px}
 .brand{font-size:24px;font-weight:750;color:var(--fn-ink)}
 h1{line-height:1.2;font-size:38px}
 h2{margin:0 0 12px}
 p,li{color:var(--fn-body)}
 section{position:relative;background:var(--fn-surface);padding:28px;border:1px solid var(--fn-border);border-radius:var(--fn-radius);margin:24px 0}
 li{margin:12px 0}
</style>
