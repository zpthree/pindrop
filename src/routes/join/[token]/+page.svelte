<script lang="ts">
 import { page } from '$app/state';
 import SiteFooter from '#lib/SiteFooter.svelte';
 import PageLink from '#lib/PageLink.svelte';
 import ThemeSwitcher from '#lib/ThemeSwitcher.svelte';
 import BrandMark from '#lib/BrandMark.svelte';
 import { DEFAULT_BRANDING } from '#lib/branding.ts';
 import ConnectionStatus from '#lib/files/components/ConnectionStatus.svelte';
 import { requestHandlePermission, type ReadableFileSystemHandle } from '#lib/files/handles-db.ts';
 import { matchStoredFiles, type ReviewMatch, type ReviewNotice } from '#lib/files/review-matches.ts';

 let { data, form } = $props();
 const branding = $derived(data.branding ?? DEFAULT_BRANDING);
 const hasUploads = $derived(data.reviewPages.some(item => item.uploaded));
 const hasPages = $derived(data.reviewPages.some(item => !item.uploaded));
 let matches = $state.raw<ReviewMatch[]>([]);
 let selected = $state.raw<ReviewMatch | null>(null);
 const hasFiles = $derived(hasUploads || matches.length > 0);
 let checking = $state(false);
 let notices = $state.raw(new Map<ReviewNotice, ReadableFileSystemHandle | undefined>());
 let scan: AbortController;

 $effect(() => {
  const controller = scan = new AbortController();
  matches = [];
  notices = new Map();
  selected = null;
  void checkFiles(controller.signal);
  return () => controller.abort();
 });

 async function checkFiles(signal: AbortSignal, renew?: ReadableFileSystemHandle) {
  const targets = data.connectedFiles;
  const token = page.params.token!;
  checking = targets.length > 0;
  if (!targets.length) return;
  try {
   if (renew) await requestHandlePermission(renew);
   if (signal.aborted) return;
   const result = await matchStoredFiles(targets, token, signal);
   if (signal.aborted) return;
   matches = result.matches;
   notices = result.notices;
  } catch {
   if (!signal.aborted) notices = new Map([['disconnected', undefined]]);
  } finally {
   if (!signal.aborted) checking = false;
  }
 }

 function recheckOnReturn() {
  if (document.visibilityState === 'visible' && !selected && !checking && notices.size) {
   void checkFiles(scan.signal);
  }
 }

 async function openFile(match: ReviewMatch) {
  const { signal } = scan;
  try {
   // Browsers invalidate disk-backed File snapshots after a move or edit.
   await match.file.slice(0, 1).arrayBuffer();
   if (!signal.aborted) selected = match;
  } catch {
   if (signal.aborted) return;
   matches = matches.filter(item => item !== match);
   if (!checking) await checkFiles(signal);
  }
 }
</script>

<svelte:document onvisibilitychange={recheckOnReturn} />

<svelte:head>
 <title>Review {data.project} · {branding.appName}</title>
 <meta name="referrer" content="strict-origin"/>
 <meta name="robots" content="noindex,nofollow"/>
</svelte:head>

{#if selected}
 {#await import('#lib/files/components/ConnectedReviewViewer.svelte')}
  <p role="status">Opening file…</p>
 {:then viewer}
  <viewer.default
   {...selected} {branding} reviewerEmail={data.reviewerEmail}
   reviewForm={form?.reviewKey === selected.reviewKey ? form : null}
   onClose={() => selected = null}
  />
 {/await}
{:else}
 <div class="standalone">
  <main>
   <div class="brand"><BrandMark {branding}/></div>
   <h1>Help improve {data.project}</h1>
   <p>{#if data.expiresAt}This review guide expires {new Date(data.expiresAt).toLocaleString('en-US',{timeZone:'UTC'})} UTC.{:else}This review guide is available until revoked.{/if}</p>
   {#if data.reviewPages.length || data.connectedFiles.length}
    <section>
     <h2>{hasPages ? hasFiles ? 'Pages and files' : 'Pages' : 'Files'} to review</h2>
     {#if data.reviewNotes}<p class="review-notes">{data.reviewNotes}</p>{/if}
     {#if data.reviewPages.length || matches.length}
      <ol>
       {#each data.reviewPages as item}
        <li><PageLink url={item.link} label={item.label}/></li>
       {/each}
       {#each matches as match (match.reviewKey)}
        <li><button type="button" class="file" onclick={() => openFile(match)}>{match.file.name}</button></li>
       {/each}
      </ol>
     {/if}
     {#if checking || notices.size}
      <div class="drive" role="status">
       {#if checking}
        Checking files…
       {:else}
        {#each notices as [state, handle]}
         <ConnectionStatus {state} />
         {#if state === 'needs_permission' && handle}
          <button type="button" onclick={() => checkFiles(scan.signal, handle)}>Grant access</button>
         {:else if state === 'drive_disconnected' || state === 'disconnected'}
          <button type="button" onclick={() => checkFiles(scan.signal)}>Retry</button>
         {/if}
        {/each}
       {/if}
      </div>
     {/if}
    </section>
   {:else}
    <p>There are no items available to review.</p>
   {/if}
   {#if hasUploads}<section><h2>Review uploaded files</h2><p>Select a file name above to view the image or PDF and send feedback. Anyone with an active review link can access these files.</p></section>{/if}
   {#if hasPages}
    {#if data.canReviewPages}
     <section>
      <h2>How to leave feedback</h2>
      <ol>
       <li>Open a page above and review it.</li>
       <li>Leave feedback directly on the page or file.</li>
       <li>Write a summary, add any useful details, and send it to the team.</li>
      </ol>
      <p>No account is required. Your name is optional.</p>
     </section>
    {:else}
     <p>Website feedback is unavailable for this guide. Ask the project owner for a new link.</p>
    {/if}
   {/if}
   <div class="appearance"><ThemeSwitcher/></div>
  </main>
  <SiteFooter />
 </div>
{/if}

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
 button{font:inherit;cursor:pointer}
 .file{color:var(--fn-accent-ink);background:none;border:0;padding:0;text-decoration:underline;overflow-wrap:anywhere;text-align:left}
 .drive{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:14px;color:var(--fn-muted)}
 .drive button{color:var(--fn-accent-ink);background:none;border:0;padding:0;text-decoration:underline}
</style>
