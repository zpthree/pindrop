<script lang="ts">
 import SiteFooter from '#lib/SiteFooter.svelte';
 import PageLink from '#lib/PageLink.svelte';
 import ThemeSwitcher from '#lib/ThemeSwitcher.svelte';
 import BrandMark from '#lib/BrandMark.svelte';
 import {DEFAULT_BRANDING} from '#lib/branding.ts';
 export let data;
 $: branding=data.branding??DEFAULT_BRANDING;
 $: hasFiles=data.reviewPages.some(page=>page.uploaded);
 $: hasPages=data.reviewPages.some(page=>!page.uploaded);
</script>
<svelte:head><title>Review {data.project} · {branding.appName}</title><meta name="referrer" content="no-referrer"/><meta name="robots" content="noindex,nofollow"/></svelte:head>
<div class="standalone">
<main><div class="brand"><BrandMark {branding}/></div><h1>Help improve {data.project}</h1><p>Leave feedback right where you see it. This review guide expires {new Date(data.expiresAt).toLocaleString('en-US',{timeZone:'UTC'})} UTC.</p>
{#if data.reviewPages.length}
 <section>
  <h2>{hasFiles && hasPages ? 'Pages and files' : hasFiles ? 'Files' : 'Pages'} to review</h2>
  {#if data.reviewNotes}<p class="review-notes">{data.reviewNotes}</p>{/if}
  <ol>
   {#each data.reviewPages as page}
    <li>
     <PageLink url={page.link} label={page.label}/>
     {#if !page.uploaded && data.visitorReview}
      <p><a class="button" href={page.feedbackUrl} target="_blank" rel="noreferrer">Leave feedback</a></p>
     {/if}
    </li>
   {/each}
  </ol>
 </section>
{/if}
{#if hasFiles}<section><h2>Review uploaded files</h2><p>Select a file name above to view the image or PDF and send feedback. Anyone with this review link can access these files until the invitation expires or is revoked.</p></section>{/if}
{#if hasPages}
 {#if data.visitorReview}
  <section>
   <h2>How to leave feedback</h2>
   <ol>
    <li>Open a page above and review it.</li>
    <li>Use <b>Leave feedback</b> beside the page above or the website’s <b>Feedback</b> button if available.</li>
    <li>Write a summary, add any useful details, and send it to the team.</li>
   </ol>
   <p>No account is required. Your name is optional.</p>
  </section>
 {:else}
  <p>Website feedback is unavailable for this guide. Ask the project owner for a new link.</p>
 {/if}
{/if}
<div class="appearance"><ThemeSwitcher/></div></main>
<SiteFooter />
</div>
<style>.appearance{display:flex;justify-content:center;padding:16px 0}
.review-notes{white-space:pre-wrap}:global(body){margin:0;background:var(--fn-canvas);color:var(--fn-ink);font:16px/1.65 system-ui}main{max-width:720px;padding-block:48px}.brand{font-size:24px;font-weight:750;color:var(--fn-ink)}h1{line-height:1.2;font-size:38px}h2{margin:0 0 12px}p,li{color:var(--fn-body)}section{position:relative;background:var(--fn-surface);padding:28px;border:1px solid var(--fn-border);border-radius:var(--fn-radius);margin:24px 0}.button{display:inline-block;overflow-wrap:anywhere;background:var(--fn-accent);color:var(--fn-accent-contrast,white);padding:11px 18px;border:0;border-radius:var(--fn-radius);font:inherit;text-decoration:none;cursor:pointer}li{margin:10px 0}</style>
