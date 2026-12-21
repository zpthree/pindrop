<script lang="ts">
 import { searchSelect } from '#lib/search-select.ts';
 import SiteFooter from '#lib/SiteFooter.svelte';
 import '@fontsource-variable/rubik';
 import '#lib/app/dashboard.css';
 import BrandMark from '#lib/BrandMark.svelte';
 import type { PageData } from './$types';

 export let data: PageData;
 let read = data.scopes.includes('issues:read');
 let write = !read;
</script>

<svelte:head>
 <title>Connect a chat app · pindrop</title>
 <meta name="referrer" content="strict-origin" />
</svelte:head>

<div class="dashboard standalone">
<main>
 <BrandMark />
 <h1>Connect to {data.team}</h1>
 <p><strong><bdi>{data.name}</bdi></strong> wants to connect to pindrop as {data.email}. Only continue if you started this request and trust the site you’ll return to.</p>
 <bdi>{data.callback}</bdi>
 <form method="POST" autocomplete="off">
  <input type="hidden" name="account" value={data.account} />
  <label>Project
   <select use:searchSelect name="projectId" required>
    <option value="">Choose a project</option>
    {#each data.projects as project}
     <option value={project.id}>{project.name}</option>
    {/each}
   </select>
  </label>
  {#if data.scopes.includes('issues:read')}
   <label class="visitor-toggle"><input type="checkbox" name="issues:read" bind:checked={read} /> Read issues, comments and screenshots</label>
  {/if}
  {#if data.scopes.includes('issues:write')}
   <label class="visitor-toggle"><input type="checkbox" name="issues:write" bind:checked={write} /> Create issues, update screenshots, and post comments as you</label>
  {/if}
  <p>Access lasts 30 days. Disconnect the app anytime in Settings → MCP access.</p>
  {#if !data.projects.length}<p>Create a project in pindrop before connecting.</p>{/if}
  <div class="form-actions">
   <button name="decision" value="allow" disabled={!data.projects.length || (!read && !write)}>Allow access</button>
   <button name="decision" value="deny" class="secondary" formnovalidate>Cancel</button>
  </div>
 </form>
</main>
<SiteFooter />
</div>

<style>
 main { max-width: 510px; margin-block: 8vh; padding-block: 24px; overflow-wrap: anywhere; }
 h1 { margin-top: 24px; }
 main > bdi { display: block; background: var(--fn-soft); padding: 12px; border-radius: 7px; font-weight: 600; }
</style>
