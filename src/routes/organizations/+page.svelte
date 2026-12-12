<script lang="ts">
 import SiteFooter from '#lib/SiteFooter.svelte';
 import { createFormAction } from '#lib/app/action.ts';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import '#lib/app/dashboard.css';
 import AppHeader from '#lib/app/AppHeader.svelte';
 import { api } from '#lib/app/api.ts';
 import type { PageData } from './$types';

 export let data: PageData;
 let name = '';
 const action = createFormAction();

 function join(id: string) {
  return action.run(async () => {
   await api('organizations/' + id + '/accept', 'POST', {});
   location.replace(data.next ?? '/inbox');
  });
 }
 function create() {
  return action.run(async () => {
   await api('organizations', 'POST', { name });
   location.replace(data.next ?? '/projects');
  });
 }
</script>

<svelte:head><title>Organization setup · pindrop</title></svelte:head>
<div class="dashboard standalone">
 <AppHeader onboarding>
  <button class="secondary" disabled={$action.busy} onclick={() => action.run(async () => {
   await api('auth/logout', 'POST', {});
   location.replace('/login');
  })}>Log out</button>
 </AppHeader>
 <main>
  <h1>{data.invitations.length || !data.canCreate ? 'Join your team' : 'Create an organization'}</h1>
  <p>Signed in as <strong>{data.email}</strong>. Each account can belong to one organization.</p>
  <FormMessages error={$action.error} />
  {#if data.invitations.length}
   {#each data.invitations as invitation (invitation.id)}
    <div class="panel">
     <div><strong>{invitation.name}</strong><small>{invitation.role === 'admin' ? 'Administrator' : 'Member'}</small></div>
     <button disabled={$action.busy} onclick={() => join(invitation.id)}>Join</button>
    </div>
   {/each}
  {/if}
  {#if data.canCreate}
   {#if data.invitations.length}<h2>Or create an organization</h2>{/if}
   <form onsubmit={event => { event.preventDefault(); create(); }}>
    <label>Organization name<input required maxlength="80" bind:value={name} placeholder="Your team’s name" /></label>
    <button disabled={$action.busy}>Create organization</button>
   </form>
   <p>Already on a team? Ask its admin to invite this email address, then refresh this page.</p>
  {:else if !data.invitations.length}
   <p>Ask your team’s admin for an invitation or <a href="/#request-access">request access</a> to create your own organization.</p>
  {/if}
 </main>
 <SiteFooter />
</div>

<style>
 main {max-width:516px;padding-block:clamp(32px,8vw,90px);overflow-wrap:anywhere}
 form {margin:24px 0}
 .panel {display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:18px;margin-top:18px}
</style>
