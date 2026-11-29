<script lang="ts">
 import { searchSelect } from '$lib/search-select';
 import { invalidate } from '$app/navigation';
 import { DEFAULT_BRANDING } from '$lib/branding';
 import { api } from '$lib/app/api';

 export let data;
 $: ({ projects, devices } = data);
 $: branding = data.branding ?? DEFAULT_BRANDING;

 let signInProject = '';
 let signIn: { email: string; code: string; expiresAt: string; accessExpiresAt: string } | null = null;
 let notice = '', error = '', busy = false;

 const projectName = (id: string) => projects.find((p: Record<string, any>) => p._id === id)?.name || 'Project';
 const formatDate = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

 async function act(fn: () => Promise<void>) {
  error = '';
  busy = true;
  try { await fn(); } catch (e) { error = (e as Error).message; } finally { busy = false; }
 }

 async function loadDevices() {
  await invalidate('app:devices');
 }
</script>

<section id="devices" class="settings-section" aria-labelledby="devices-heading">
 <h1 id="devices-heading">Browser devices</h1>
 <p class="section-lead">Connect the {branding.appName} browser extension with your account and manage paired browsers.</p>

 {#if error}<p class="error" role="alert">{error}</p>{/if}
 {#if notice}<p class="notice" role="status">{notice}</p>{/if}

 <div class="subsection first" aria-labelledby="extension-signin-heading">
  <h2 id="extension-signin-heading">Sign in to the extension</h2>
  <p class="sub-lead">Use your current account in the {branding.appName} extension. Choose a project and generate a single-use code.</p>

  <form
   class="settings-form"
   onsubmit={(e) => {
    e.preventDefault();
    act(async () => {
     signIn = null;
     notice = '';
     signIn = await api('extension/sign-in', 'POST', { projectId: signInProject });
    });
   }}
  >
   <label>
    <span>Extension project</span>
    <select use:searchSelect={signInProject} bind:value={signInProject} required>
     <option value="">Choose project</option>
     {#each projects as p}<option value={p._id}>{p.name}</option>{/each}
    </select>
   </label>

   <div class="form-actions">
    <button disabled={busy || !projects.length}>Generate extension code</button>
   </div>
  </form>

  {#if !projects.length}
   <p class="sub-lead empty-note">A project must be created before you can sign in to the extension.</p>
  {/if}

  {#if signIn}
   <div class="result-box" role="region" aria-label="Extension sign-in details">
    <p class="sub-lead">Open the {branding.appName} extension and enter this email and code.</p>
    <label>
     <span>Email</span>
     <input readonly value={signIn.email} />
    </label>
    <label>
     <span>Extension sign-in code</span>
     <input readonly value={signIn.code} />
    </label>
    <div class="result-actions">
     <button
      type="button"
      class="secondary"
      onclick={() => act(async () => {
       await navigator.clipboard.writeText(signIn!.code);
       notice = 'Extension code copied.';
      })}
     >Copy code</button>
    </div>
    <small>Code expires {formatDate(signIn.expiresAt)}. Browser access lasts until {formatDate(signIn.accessExpiresAt)} and can be revoked below.</small>
   </div>
  {/if}
 </div>

 <div class="subsection" aria-labelledby="paired-devices-heading">
  <div class="section-head">
   <div>
    <h2 id="paired-devices-heading">Your paired devices</h2>
    <p class="sub-lead">Browsers currently signed in to the extension.</p>
   </div>
   <button type="button" class="secondary refresh-button" disabled={busy} onclick={() => act(loadDevices)}>Refresh devices</button>
  </div>

  {#if devices.length}
   <div class="settings-list">
    {#each devices as d}
     <div class="settings-list-row">
      <div class="settings-list-meta">
       <b>{d.name}</b>
       <p>{projectName(d.projectId)} · expires {formatDate(d.expiresAt)}</p>
      </div>
      <button
       type="button"
       class="secondary"
       disabled={busy}
       onclick={() => act(async () => {
        await api('devices/' + d._id, 'DELETE', {});
        await loadDevices();
       })}
      >Revoke</button>
     </div>
    {/each}
   </div>
  {:else}
   <p class="sub-lead">No paired devices yet. Refresh after pairing.</p>
  {/if}
 </div>
</section>

<style>
 .empty-note {
  margin-top: 14px;
 }

 .refresh-button {
  flex-shrink: 0;
 }
</style>
