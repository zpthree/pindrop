<script lang="ts">
 import { tick } from 'svelte';
 import { invalidate } from '$app/navigation';
 import { page } from '$app/state';
 import McpKeys from '#lib/app/McpKeys.svelte';
 import AccessList from '#lib/app/AccessList.svelte';
 import McpCopyField from '#lib/app/McpCopyField.svelte';
 import type { McpClient } from '#lib/app/mcp-setup.ts';
 import type { PageData } from './$types';

 export let data: PageData;
 const apps = ['Claude', 'Codex', 'Google Gemini', 'Claude Code', 'T3 Code', 'Other'] as const;
 type App = typeof apps[number];
 let app: App = 'Claude';
 let keyClient: McpClient | 'Other' | null;
 let useKey = false;
 let locked = false;
 let accessHeading: HTMLHeadingElement;
 let setup: HTMLDivElement;
 $: mcpUrl = page.url.origin + '/mcp';
 $: keyOnly = app === 'Claude Code' || app === 'T3 Code';
 $: keyClient = app === 'Claude' ? 'Claude Desktop' : app === 'Google Gemini' ? null : app;
 $: showKey = keyOnly || useKey;

 async function switchMethod() {
  useKey = !useKey;
  await tick();
  setup.focus();
 }

 async function finish() {
  locked = false;
  useKey = false;
  await tick();
  accessHeading.focus();
 }
</script>

<svelte:window onfocus={() => { if (!locked) void invalidate('app:mcp-keys'); }} />

<section id="mcp-access" class="settings-section" aria-labelledby="mcp-heading">
 <h1 id="mcp-heading">MCP access</h1>
 <p class="section-lead">Connect your AI assistant to investigate pindrop issues or share a chat summary with your team.</p>

 <div class="subsection first">
  <h2 id="connect-heading">Connect a chat app</h2>
  {#if !data.projects.length}
   <p class="sub-lead">
    {#if data.user.role === 'admin'}
     <a href="/projects">Create a project</a> before connecting a chat app.
    {:else}
     Ask an admin to create a project before connecting a chat app.
    {/if}
   </p>
  {:else}
   <div class="apps" role="radiogroup" aria-labelledby="connect-heading">
    {#each apps as label}
     <label>
      <input class="sr-only" type="radio" name="app" value={label} bind:group={app}
       disabled={locked && app !== label} onchange={() => useKey = false} />
      <span>{label}</span>
     </label>
    {/each}
   </div>

   <div class="setup" bind:this={setup} tabindex="-1" role="group" aria-label={app + ' setup'}>
    {#if showKey && keyClient}
     {#key app}
      <McpKeys keys={data.keys} projects={data.projects} url={mcpUrl} client={keyClient} bind:locked {finish} />
     {/key}
    {:else}
     <McpCopyField label="pindrop server URL" value={mcpUrl} />
     <ol>
      {#if app === 'Claude'}
       <li>Open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Connectors in Claude</a> and choose <strong>Add → Custom → Web</strong>.</li>
       <li>Name it <strong>pindrop</strong>, paste the link and select <strong>Continue</strong>. Choose <strong>Sign in now</strong>, then <strong>Add</strong>. If asked, select <strong>Register automatically</strong>.</li>
      {:else if app === 'Codex'}
       <li>In the Codex desktop app, open <strong>Settings → MCP servers → Add server</strong>.</li>
       <li>Name it <strong>pindrop</strong>, choose <strong>Streamable HTTP</strong> and paste the link. Save, restart Codex and select <strong>Authenticate</strong> next to pindrop.</li>
      {:else if app === 'Google Gemini'}
       <li>On a computer, open <a href="https://gemini.google.com/apps" target="_blank" rel="noreferrer">Connected Apps in Gemini</a>.</li>
       <li>Under <strong>Custom apps</strong>, paste the link and choose <strong>Next</strong>. If you already have a custom app, select <strong>Add a custom app</strong> first.</li>
      {:else}
       <li>In your app’s settings, choose <strong>Add MCP server</strong>.</li>
       <li>Name it <strong>pindrop</strong>, paste the link and choose <strong>Streamable HTTP</strong> if asked.</li>
      {/if}
      <li>Sign in to pindrop and choose a project. To share summaries, check <strong>Create issues, update screenshots, and post comments as you</strong>. Select <strong>Allow access</strong>.</li>
      {#if app === 'Google Gemini'}
       <li>In a Gemini 4 Neon chat, type <strong>@</strong> and select pindrop.</li>
      {/if}
     </ol>
     {#if app === 'Google Gemini'}
      <p>Missing Custom apps? Check <a href="https://support.google.com/gemini/answer/17209137" target="_blank" rel="noreferrer">Google’s account and region requirements</a>.</p>
     {/if}
     <small>Sign-in lasts 30 days. You can disconnect at any time.</small>
    {/if}
    {#if !keyOnly && keyClient && !locked}
     <button type="button" class="switch" onclick={switchMethod}>
      {useKey ? 'Sign in with pindrop instead' : app === 'Claude' ? 'Use a personal key with Claude Desktop' : 'Use a personal key instead'}
     </button>
    {/if}
   </div>
  {/if}
 </div>

 <div class="subsection" id="manage-access">
  <h2 tabindex="-1" bind:this={accessHeading}>Manage access</h2>
  {#if !data.current.length}
   <p class="sub-lead">No active connections. Apps you approve and personal keys you create will appear here.</p>
  {/if}
  <AccessList keys={data.current} projects={data.projects} mcp />
  {#if data.past.length}
   <details>
    <summary>Past connections ({data.past.length})</summary>
    <AccessList keys={data.past} projects={data.projects} mcp />
   </details>
  {/if}
 </div>

 <details class="examples">
  <summary>What can I ask my assistant?</summary>
  <p>Paste an issue link and ask, “Read the comments and screenshot. What’s causing this, and how would you fix it?”</p>
  <p>With posting enabled, try “Summarize this chat as a new pindrop issue. Show me the draft before you post it.”</p>
  <small>pindrop only receives what your assistant sends. Review summaries for private details before sharing.</small>
 </details>
</section>

<style>
 .apps { display: flex; flex-wrap: wrap; gap: 4px; margin: 12px 0 18px; }
 .apps label { margin: 0; cursor: pointer; }
 .apps span { padding: 9px 13px; border-radius: var(--fn-radius); font-weight: 500; color: var(--fn-body); }
 .apps input:checked + span { color: var(--fn-accent-ink); background: var(--fn-soft); font-weight: 600; }
 .apps input:enabled + span:hover { background: var(--fn-soft); }
 .apps input:focus-visible + span { outline: 2px solid var(--fn-focus); outline-offset: 2px; }
 .apps input:disabled + span { opacity: .55; cursor: default; }
 #mcp-access, .setup, #manage-access, #manage-access h2 { scroll-margin-top: 116px; }
 .setup:focus, #manage-access h2:focus { outline: none; }
 ol { padding-left: 20px; color: var(--fn-body); }
 li { padding-left: 4px; }
 li + li { margin-top: 8px; }
 .setup .switch {
  border: none; background: transparent; padding: 10px 0 2px; color: var(--fn-accent-ink);
  font-size: 13px; font-weight: 500; text-align: left;
 }
 .switch:hover { text-decoration: underline; }
 summary { cursor: pointer; font-weight: 500; padding: 12px 0; }
 .examples { margin-top: 12px; }
 .examples p { margin-top: 0; }
 @media (max-width: 560px) {
  .apps { display: grid; grid-template-columns: repeat(3, 1fr); text-align: center; }
  .apps span { display: grid; place-items: center; padding: 10px 3px; }
 }
</style>
