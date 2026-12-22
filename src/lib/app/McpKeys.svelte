<script lang="ts">
 import { tick } from 'svelte';
 import { invalidate } from '$app/navigation';
 import { api } from './api';
 import { createFormAction } from './action';
 import type { Project } from './feedback';
 import { keyPlaceholder, mcpSnippet, type McpClient } from './mcp-setup';
 import FormMessages from './FormMessages.svelte';
 import ProjectSelect from './ProjectSelect.svelte';
 import McpCopyField from './McpCopyField.svelte';

 export let keys: { _id: string }[];
 export let projects: Project[];
 export let url: string;
 export let client: McpClient | 'Other';
 export let locked: boolean;
 export let finish: () => void;

 let name = client === 'Other' ? '' : client;
 let projectId = projects.length === 1 ? projects[0]._id : '';
 let read = true, write = false;
 let created: { key: { _id: string; name: string }; token: string } | null = null;
 let loadedKeys = keys;
 let observed = false;
 let heading: HTMLElement;
 let preview = false;
 let showCode = false;
 let code: HTMLElement;
 let message = '';
 const creation = createFormAction();
 $: snippet = client === 'Other' ? '' : mcpSnippet(client, url, created?.token);
 $: locked = $creation.busy || !!created;
 $: if (keys !== loadedKeys) {
  loadedKeys = keys;
  if (created && keys.some(key => key._id === created?.key._id)) observed = true;
  else if (created && observed) done();
 }

 function done() {
  created = null;
  observed = false;
  preview = false;
  showCode = false;
  write = false;
  read = true;
  message = '';
  name = client === 'Other' ? '' : client;
  projectId = projects.length === 1 ? projects[0]._id : '';
  finish();
 }

 async function togglePreview() {
  preview = !preview;
  message = '';
  creation.clear();
  await tick();
  heading.focus();
 }

 function createKey(event: SubmitEvent) {
  event.preventDefault();
  if ($creation.busy) return;
  const scopes = [...(read ? ['issues:read'] : []), ...(write ? ['issues:write'] : [])];
  return creation.run(async () => {
   if (!name.trim()) throw new Error('Enter a name for this key.');
   if (!projectId) throw new Error('Choose a project.');
   if (!scopes.length) throw new Error('Choose at least one permission.');
   created = await api('mcp-keys', 'POST', { name, projectId: projectId === 'all' ? null : projectId, scopes });
   showCode = false;
   message = '';
   await tick();
   heading.focus();
   await invalidate('app:mcp-keys');
  });
 }

 async function copySetup() {
  try {
   await navigator.clipboard.writeText(snippet);
   message = client + ' setup copied.';
  } catch {
   showCode = true;
   await tick();
   window.getSelection()?.selectAllChildren(code);
   message = 'Use your device’s Copy command to copy the selected setup.';
  }
 }
</script>

{#if created}
 <h3 tabindex="-1" bind:this={heading}>Finish setting up {client === 'Other' ? created.key.name : client}</h3>
 <p>Copy your {snippet ? 'setup or key' : 'key'} now. You won’t see this key again after you select Done or leave this page.</p>
{:else if preview}
 <h3 tabindex="-1" bind:this={heading}>Use a saved key with {client}</h3>
{:else}
 <p class="sub-lead" tabindex="-1" bind:this={heading}>Create a personal key for {client === 'Other' ? 'your app' : client}. It stays active until you revoke it.</p>
 {#if client === 'Claude Desktop'}
  <p>This method requires Node.js and the third-party <code>mcp-remote</code> bridge. Sign in with pindrop to skip the installation.</p>
 {/if}
 {#if keys.length >= 20}
  <p>You have 20 active keys. <a href="#manage-access">Revoke a key</a> to create another.</p>
 {:else}
  <form class="settings-form" onsubmit={createKey}>
   <div class="fields">
    <label>Key name
     <input required maxlength="80" placeholder="My laptop" bind:value={name} />
    </label>
    <ProjectSelect projects={[...projects, { _id: 'all', name: 'All projects' }]} label="Project" placeholder="Choose a project" required bind:value={projectId} />
   </div>
   <fieldset>
    <legend>Allow this app to</legend>
    <label class="visitor-toggle"><input type="checkbox" bind:checked={read} /> Read issues, comments and screenshots</label>
    <label class="visitor-toggle"><input type="checkbox" bind:checked={write} /> Create issues, update screenshots, and post comments as you</label>
   </fieldset>
   {#if write && !read && projectId === 'all'}
    <small>Choose one project to let the app post without asking you for a project ID.</small>
   {/if}
   <div class="form-actions">
    <button disabled={$creation.busy}>{$creation.busy ? 'Creating…' : 'Create MCP key'}</button>
    <small>{keys.length} of 20 keys in use</small>
   </div>
  </form>
 {/if}
{/if}
<FormMessages error={$creation.error} />

{#if snippet}
 {#if created || preview}
  <div class="instructions">
   {#if client === 'Claude Code'}
    <p>Run the command in your terminal, then restart Claude Code.</p>
   {:else if client === 'Claude Desktop'}
    <p>Add the pindrop entry to <code>claude_desktop_config.json</code> and restart Claude. This setup runs the third-party <code>mcp-remote</code> bridge with Node.js.</p>
   {:else if client === 'Codex'}
    <p>Add this to <code>~/.codex/config.toml</code> and restart Codex.</p>
   {:else}
    <p>Add the pindrop entry in T3 Code’s MCP settings. Keep any other servers you already have.</p>
   {/if}
   {#if created}
    <small>This setup contains your key. Keep it private. It can appear in command history and configuration files.</small>
   {:else}
    <small>Replace <code>{keyPlaceholder}</code> with your saved key before using the setup.</small>
   {/if}
   <div class="result-actions">
    <button type="button" onclick={copySetup}>Copy {client} setup</button>
    {#if created}
     <button type="button" class="secondary" aria-expanded={showCode} onclick={() => showCode = !showCode}>{showCode ? 'Hide' : 'Show'} setup</button>
    {/if}
   </div>
   {#if message}<small role="status">{message}</small>{/if}
   {#if showCode || !created}<pre><code bind:this={code}>{snippet}</code></pre>{/if}
  </div>
 {/if}
 {#if !created}
  <button type="button" class="existing" disabled={$creation.busy} onclick={togglePreview}>{preview ? 'Create a new personal key' : 'I already have a key'}</button>
 {/if}
{:else if created}
 <McpCopyField label="pindrop server URL" value={url} />
 <p>Paste the server URL and your personal key into your app’s MCP settings. Choose <strong>Streamable HTTP</strong> if asked.</p>
{/if}

{#if created}
 <McpCopyField label={'Personal key · ' + created.key.name} value={created.token} secret />
 <div class="form-actions">
  <button type="button" class="secondary" onclick={done}>Done</button>
  <small>Hides the key and keeps it active.</small>
 </div>
{/if}

<style>
 .fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 14px; }
 fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
 legend { font-size: 13px; font-weight: 500; padding: 0; }
 .settings-form fieldset label { margin: 9px 0; font-weight: 400; }
 button.existing { display: block; padding: 12px 0 2px; border: 0; background: transparent; color: var(--fn-accent-ink); font-weight: 500; font-size: 13px; }
 .existing:hover { text-decoration: underline; }
 [tabindex="-1"] { scroll-margin-top: 116px; outline: none; }
 .instructions { margin: 16px 0; padding: 16px; background: var(--fn-canvas); border-radius: var(--fn-radius); }
 .instructions p { margin: 0 0 8px; color: var(--fn-body); }
 h3 { overflow-wrap: anywhere; }
 pre { white-space: pre-wrap; overflow-wrap: anywhere; margin-bottom: 0; }
 @media (max-width: 560px) { .fields { grid-template-columns: minmax(0, 1fr); } }
</style>
