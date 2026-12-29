<script lang="ts">
 import { formatBytes, formatPlanRate } from '#lib/billing.ts';
 import SiteFooter from '#lib/SiteFooter.svelte';
 import { createFormAction } from '#lib/app/action.ts';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import '#lib/app/dashboard.css';
 import AppHeader from '#lib/app/AppHeader.svelte';
 import OnboardingSteps from '#lib/app/OnboardingSteps.svelte';
 import { api, signOut } from '#lib/app/api.ts';
 import type { PageData } from './$types';

 export let data: PageData;
 let name = '';
 const action = createFormAction();

 function join(id: string) {
  return action.run(async () => {
   await api('organizations/' + id + '/accept', 'POST', {});
   location.replace(data.next ?? '/issues');
  });
 }
 function create() {
  return action.run(async () => {
   const { requiresSubscription } = await api('organizations', 'POST', { name });
   const next = data.next ?? '/projects';
   location.replace(requiresSubscription ? '/billing?next=' + encodeURIComponent(next) : next);
  });
 }
</script>

<svelte:head><title>Organization setup · pindrop</title></svelte:head>
<div class="dashboard standalone">
 <AppHeader onboarding>
  <button class="secondary" disabled={$action.busy} onclick={() => action.run(signOut)}>Log out</button>
 </AppHeader>
 <main>
  {#if data.signup && data.canCreate && !data.invitations.length}
   <OnboardingSteps current={2} align="start" />
  {/if}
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
   {#if data.signup}
    <p>Creating an organization links this email to your new team, even if you leave checkout. To join another team, use its invitation instead.</p>
    <ul class="plans panel">
     {#each data.signup.plans as plan}
      <li>
       <strong>{plan.name}</strong>
       {#if plan.storageBytes !== null}
        <span>{formatBytes(plan.storageBytes)} shared storage</span>
       {/if}
       <span>{formatPlanRate(plan)}</span>
      </li>
     {/each}
    </ul>
    {#if data.signup.trialDays}<p>Your first {data.signup.trialDays} days are free.</p>{/if}
   {/if}
   <form onsubmit={event => { event.preventDefault(); create(); }}>
    <label>Organization name<input required maxlength="80" bind:value={name} placeholder="Your team’s name" /></label>
    <button disabled={$action.busy}>{data.signup ? 'Create organization and choose a plan' : 'Create organization'}</button>
   </form>
   {#if !data.signup || !data.invitations.length}
    <p>Already on a team? Ask its admin to invite this email address, then refresh this page.</p>
   {/if}
  {:else if !data.invitations.length}
   <p>Ask your team’s admin for an invitation or <a href="/request-access">request access</a> to create your own organization.</p>
  {/if}
 </main>
 <SiteFooter />
</div>

<style>
 main {max-width:516px;padding-block:clamp(32px,8vw,90px);overflow-wrap:anywhere}
 form {margin:24px 0}
 div.panel {display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;padding:18px;margin-top:18px}
 .plans {margin:20px 0 0;padding:0 16px;list-style:none}
 .plans li {display:grid;grid-template-columns:1fr auto;gap:2px 12px;padding:12px 0;align-items:center}
 .plans li + li {border-top:1px solid var(--fn-border)}
 .plans span:first-of-type {grid-column:1;color:var(--fn-body);font-size:13px}
 .plans span:last-child {grid-area:1/2/3}
 @media(max-width:440px) {
  .plans li {grid-template-columns:1fr}
  .plans span:last-child {grid-area:auto}
 }
</style>
