<script lang="ts">
 import { page } from '$app/stores';
 import { invalidate } from '$app/navigation';
 import { searchSelect } from '$lib/search-select';
 import { DEFAULT_BRANDING } from '$lib/branding';
 import { api } from '$lib/app/api';

 export let data;
 $: ({ user, projects, apiKeys } = data);
 $: branding = data.branding ?? DEFAULT_BRANDING;

 let keyName = '', keyProjectId = '', days = '0', scopeWrite = true, scopeRead = true;
 let createdToken = '', createdKey: Record<string, any> | null = null;
 let exampleProject = '', apiError = '', apiNotice = '', apiBusy = false;

 $: if (!exampleProject && projects.length) exampleProject = projects[0]._id;
 $: apiBase = $page.url.origin + '/api/v1';

 const projectName = (id: string | null) => !id ? 'All projects' : projects.find((p: Record<string, any>) => p._id === id)?.name || 'Project';
 const formatDate = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
 const isExpired = (key: Record<string, any>) => Boolean(key.expiresAt && new Date(key.expiresAt).getTime() <= Date.now());

 $: samplePayload = JSON.stringify({
  ...(exampleProject ? { projectId: exampleProject } : {}),
  title: 'Checkout button unresponsive on mobile Safari',
  description: 'Customer reported tapping Pay Now does nothing on iOS 18.',
  environment: 'production',
  source: 'support-desk',
  externalId: 'TICKET-1042',
  reporter: { email: 'customer@example.com', name: 'Jordan Rivera' },
  metadata: { plan: 'pro', browser: 'Safari iOS' }
 }, null, 2);

 $: curlExample = `curl -X POST "${apiBase}/issues" \\\n  -H "Authorization: Bearer ${createdToken || 'YOUR_API_KEY'}" \\\n  -H "Content-Type: application/json" \\\n  -d '${samplePayload}'`;

 async function apiAct(fn: () => Promise<void>) {
  apiError = '';
  apiBusy = true;
  try { await fn(); } catch (e) { apiError = (e as Error).message; } finally { apiBusy = false; }
 }

 async function reloadKeys() {
  await invalidate('app:api-keys');
 }

 async function createKey(event: SubmitEvent) {
  event.preventDefault();
  const scopes = [...(scopeWrite ? ['issues:write'] : []), ...(scopeRead ? ['issues:read'] : [])];
  if (!scopes.length) {
   apiError = 'Choose at least one permission.';
   return;
  }
  await apiAct(async () => {
   createdToken = '';
   createdKey = null;
   apiNotice = '';
   const result = await api('api-keys', 'POST', { name: keyName, projectId: keyProjectId || null, scopes, days: Number(days) || null });
   createdToken = result.token;
   createdKey = result.key;
   if (result.key?.projectId) exampleProject = result.key.projectId;
   keyName = '';
   await reloadKeys();
   apiNotice = 'API key created. Copy it now; it will not be shown again.';
  });
 }
</script>

<section id="api-access" class="settings-section" aria-labelledby="api-access-heading">
 <h1 id="api-access-heading">API access</h1>
 <p class="section-lead">Bring external feedback into your portal as issues with scoped API keys.</p>

 {#if apiError}<p class="error" role="alert">{apiError}</p>{/if}
 {#if apiNotice}<p class="notice" role="status">{apiNotice}</p>{/if}

 {#if user.role === 'admin'}
  <div class="subsection first" aria-labelledby="create-key-heading">
   <h2 id="create-key-heading">Create an API key</h2>
   <p class="sub-lead">Use API keys to send feedback from forms, support desks, scripts, webhooks, or other tools directly into your portal as issues.</p>

   <form class="settings-form" onsubmit={createKey}>
    <label>
     <span>Key name</span>
     <input bind:value={keyName} required maxlength="100" placeholder="Support webhook" />
    </label>

    <label>
     <span>Project scope</span>
     <select use:searchSelect={keyProjectId} bind:value={keyProjectId}>
      <option value="">All projects (workspace-wide)</option>
      {#each projects as p}<option value={p._id}>{p.name}</option>{/each}
     </select>
    </label>
    <small class="field-hint">Restricting a key to one project automatically defaults new issues to that project and blocks access to other projects.</small>

    <fieldset class="scope-fieldset">
     <legend>Permissions</legend>
     <label class="visitor-toggle"><input type="checkbox" bind:checked={scopeWrite} /> <span>Create and update issues (<code>issues:write</code>)</span></label>
     <label class="visitor-toggle"><input type="checkbox" bind:checked={scopeRead} /> <span>Read projects, issues, and screenshots (<code>issues:read</code>)</span></label>
    </fieldset>

    <label>
     <span>Expiration</span>
     <select use:searchSelect={days} bind:value={days}>
      <option value="0">Never expires</option>
      <option value="30">30 days</option>
      <option value="90">90 days</option>
      <option value="365">1 year</option>
     </select>
    </label>

    <div class="form-actions">
     <button disabled={apiBusy}>{apiBusy ? 'Creating…' : 'Create API key'}</button>
    </div>
   </form>

   {#if createdToken}
    <div class="result-box" role="region" aria-label="Newly created API key">
     <label>
      <span>Your new API key · shown once</span>
      <input readonly value={createdToken} aria-describedby="new-key-warning" />
     </label>
     <p id="new-key-warning"><small>Store this key privately. {branding.appName} keeps only a one-way hash and cannot display it again.</small></p>
     <div class="result-actions">
      <button type="button" onclick={() => apiAct(async () => { await navigator.clipboard.writeText(createdToken); apiNotice = 'API key copied to clipboard.'; })}>Copy API key</button>
      <button type="button" class="secondary" onclick={() => { createdToken = ''; createdKey = null; }}>Dismiss key</button>
     </div>
     {#if createdKey}<small>Scope: {projectName(createdKey.projectId)} · Permissions: {createdKey.scopes.join(', ')}</small>{/if}
    </div>
   {/if}
  </div>

  <div class="subsection" aria-labelledby="keys-heading">
   <h2 id="keys-heading">API keys</h2>
   {#if apiKeys.length}
    <div class="settings-list">
     {#each apiKeys as key}
      <div class="settings-list-row">
       <div class="settings-list-meta">
        <b>{key.name}</b>
        <p><code>{key.prefix}…</code> · {projectName(key.projectId)} · {key.scopes.join(', ')}</p>
        <small>
         Created {formatDate(key.createdAt)}
         {#if key.lastUsedAt} · Last used {formatDate(key.lastUsedAt)}{:else} · Never used{/if}
         {#if key.revokedAt} · Revoked {formatDate(key.revokedAt)}{:else if key.expiresAt} · {isExpired(key) ? 'Expired' : 'Expires'} {formatDate(key.expiresAt)}{:else} · No expiration{/if}
        </small>
       </div>
       {#if !key.revokedAt}
        <button class="secondary" disabled={apiBusy} onclick={() => apiAct(async () => { await api('api-keys/' + key._id, 'DELETE', {}); await reloadKeys(); apiNotice = `Revoked API key "${key.name}".`; })}>Revoke</button>
       {/if}
      </div>
     {/each}
    </div>
   {:else}
    <p class="sub-lead">No API keys yet. Create one above to connect an external feedback source.</p>
   {/if}
  </div>
 {:else}
  <div class="subsection first">
   <h2>API keys</h2>
   <p class="sub-lead">Ask a workspace administrator to generate an API key for your integration. You can review the API endpoints below.</p>
  </div>
 {/if}

 <div class="subsection api-docs" aria-labelledby="docs-heading">
  <h2 id="docs-heading">Quick start and API reference</h2>
  <p class="sub-lead">Write-only keys receive IDs for duplicate issues, updates and comments. Include <code>issues:read</code> to receive full records.</p>
  <p class="sub-lead">Send requests with <code>Authorization: Bearer &lt;api-key&gt;</code> or <code>X-API-Key: &lt;api-key&gt;</code>. Session cookies are ignored on <code>/api/v1/*</code>. Full machine-readable schema: <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer">OpenAPI 3.1 JSON</a>.</p>

  {#if projects.length}
   <label class="example-select">
    <span>Example project</span>
    <select use:searchSelect={exampleProject} bind:value={exampleProject}>
     {#each projects as p}<option value={p._id}>{p.name} ({p._id})</option>{/each}
    </select>
   </label>
  {/if}

  <label>
   <span>Example request to create an issue</span>
   <textarea class="code-sample" readonly rows="13" value={curlExample}></textarea>
  </label>

  <div class="result-actions">
   <button type="button" class="secondary" onclick={() => apiAct(async () => { await navigator.clipboard.writeText(curlExample); apiNotice = 'Example curl command copied.'; })}>Copy curl example</button>
  </div>

  <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to focus this region to scroll the table horizontally.) -->
  <div class="projects-table-wrap api-table-wrap" role="region" aria-label="API endpoints" tabindex="0">
   <table class="projects-table">
    <thead><tr><th scope="col">Endpoint</th><th scope="col">Permission</th><th scope="col">Purpose</th></tr></thead>
    <tbody>
     <tr><th scope="row"><code>POST /api/v1/issues</code></th><td><code>issues:write</code></td><td>Create an issue from external feedback. Supports optional <code>page</code>/<code>url</code>, <code>reporter</code>, <code>source</code>, <code>externalId</code> (or <code>Idempotency-Key</code> header) for deduplication, <code>externalUrl</code>, <code>metadata</code>, and PNG <code>screenshot</code>.</td></tr>
     <tr><th scope="row"><code>GET /api/v1/issues</code></th><td><code>issues:read</code></td><td>List issues with <code>projectId</code>, <code>status</code>, <code>environment</code>, <code>source</code>, <code>externalId</code>, <code>q</code>, <code>limit</code>, and <code>offset</code> filters.</td></tr>
     <tr><th scope="row"><code>GET /api/v1/issues/:id</code></th><td><code>issues:read</code></td><td>Fetch one issue and its comments.</td></tr>
     <tr><th scope="row"><code>PATCH /api/v1/issues/:id</code></th><td><code>issues:write</code></td><td>Update issue <code>status</code> (<code>open</code>, <code>in_progress</code>, <code>resolved</code>) or assignees (<code>assigneeIds</code>, <code>assigneeEmails</code>, <code>assigneeId</code>, or <code>assigneeEmail</code>).</td></tr>
     <tr><th scope="row"><code>POST /api/v1/issues/:id/comments</code></th><td><code>issues:write</code></td><td>Append a comment (supports optional <code>author: &#123; email, name &#125;</code>).</td></tr>
     <tr><th scope="row"><code>GET /api/v1/issues/:id/screenshot</code></th><td><code>issues:read</code></td><td>Download the PNG screenshot attached to an issue.</td></tr>
     <tr><th scope="row"><code>GET /api/v1/projects</code></th><td><code>issues:read</code></td><td>List projects accessible to the API key.</td></tr>
     <tr><th scope="row"><code>GET /api/v1/me</code></th><td>Any valid key</td><td>Verify authentication and inspect the key’s scope and expiration.</td></tr>
    </tbody>
   </table>
  </div>
 </div>
</section>

<style>
 .scope-fieldset {
  border: 0;
  padding: 0;
  margin: 0 0 18px;
 }

 .scope-fieldset legend {
  font-size: 13px;
  font-weight: 500;
  color: var(--fn-body);
  padding: 0;
  margin-bottom: 8px;
 }

 .scope-fieldset label {
  margin: 8px 0 !important;
  font-weight: 400 !important;
  color: var(--fn-ink) !important;
 }

 .api-docs {
  max-width: 780px;
 }

 .example-select {
  max-width: 420px;
 }

 .code-sample {
  font: 12px/1.5 ui-monospace, monospace;
  min-height: 210px;
 }

 .api-table-wrap {
  margin-top: 20px;
  margin-bottom: 0;
 }
</style>
