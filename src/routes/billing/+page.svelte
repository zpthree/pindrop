<script lang="ts">
 import StorageCleanup from '#lib/app/StorageCleanup.svelte';
 import '#lib/app/dashboard.css';
 import { onMount } from 'svelte';
 import AppHeader from '#lib/app/AppHeader.svelte';
 import OnboardingSteps from '#lib/app/OnboardingSteps.svelte';
 import SiteFooter from '#lib/SiteFooter.svelte';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import StorageIndicator from '#lib/app/StorageIndicator.svelte';
 import { createFormAction } from '#lib/app/action.ts';
 import { api, billingDestination, signOut } from '#lib/app/api.ts';
 import { formatBytes, formatPlanSummary, intervals, type BillingInterval } from '#lib/billing.ts';
 import type { PageData } from './$types';

 export let data: PageData;
 const action = createFormAction();
 const returnKey = 'pindrop:billing-next:' + data.organization.id + ':' + data.userId;
 let next = data.next;
 let selectedPlanId = data.plans[0]?.id ?? '';
 let interval: BillingInterval = 'month';
 $: selectedPlan = data.plans.find(plan => plan.id === selectedPlanId) ?? data.plans[0] ?? null;
 $: currentPlan = data.plans.find(plan => plan.id === data.billing.planId) ?? null;
 $: refreshUrl = '/billing?refresh=1' + (next && next !== '/issues' ? '&next=' + encodeURIComponent(next) : '');
 $: billing = data.billing;
 $: admin = data.organization.role === 'admin';
 $: choosing = admin && billing.configured && billing.canCheckout && !billing.hasAccess && !!selectedPlan;
 $: trial = billing.status === 'trialing';
 $: end = trial && !billing.cancelAtPeriodEnd ? billing.trialEnd ?? billing.currentPeriodEnd : billing.currentPeriodEnd;

 // Keep private workspace URLs out of provider return URLs.
 onMount(() => {
  const params = new URLSearchParams(location.search);
  const checkout = params.get('checkout');
  const returning = checkout === 'success' || checkout === 'canceled' || params.has('refresh');
  try {
   if (returning && !params.has('next')) next = billingDestination(sessionStorage.getItem(returnKey) || data.next);
   if (!returning || data.billing.hasAccess || checkout === 'canceled') sessionStorage.removeItem(returnKey);
  } catch { /* Storage may be disabled. */ }
  if (checkout === 'success' && data.billing.hasAccess) location.replace(next);
 });

 function openProvider(path: 'checkout' | 'portal') {
  return action.run(async () => {
   const { url } = await api('billing/' + path, 'POST', {
    organizationId: data.organization.id, userId: data.userId,
    ...(path === 'checkout' ? { tier: selectedPlan?.id, planId: selectedPlan?.id, interval } : {})
   });
   try { sessionStorage.setItem(returnKey, next); } catch { /* Checkout still works without storage. */ }
   location.assign(url);
  });
 }
</script>

<svelte:head><title>Billing · pindrop</title></svelte:head>
<div class="dashboard standalone">
 <AppHeader onboarding>
  <button class="secondary" disabled={$action.busy} onclick={() => action.run(signOut)}>Log out</button>
 </AppHeader>
 <main>
  {#if choosing && billing.status === 'none'}
   <OnboardingSteps current={3} align="start" />
  {/if}
  <h1>{choosing ? 'Choose a plan' : 'Organization billing'}</h1>
  <p class="identity"><strong>{data.organization.name}</strong> · {data.email}</p>
  {#if data.notice}<p class="info" role="status">{data.notice}</p>{/if}
  {#if !admin}
   {#if billing.hasAccess}
    <p>Your team has access to pindrop. An organization admin can manage the subscription.</p>
   {:else}
    <p>Your team needs an active subscription to use pindrop. Ask an organization admin to update billing, then check your access again.</p>
   {/if}
  {:else if choosing && selectedPlan}
   <p>
    {#if billing.status === 'canceled'}Your subscription has ended.{/if}
    {#if billing.trialDays}Try pindrop free for {billing.trialDays} days.{/if}
    One subscription covers your whole team.
   </p>
   <form onsubmit={event => { event.preventDefault(); openProvider('checkout'); }}>
    {#if data.plans.length > 1}
     <fieldset disabled={$action.busy}>
      <legend>Plan</legend>
      {#each data.plans as plan}
       <label class="panel" class:selected={selectedPlanId === plan.id}>
        <span class="term">
         <input type="radio" name="tier" value={plan.id} bind:group={selectedPlanId} />
         {plan.name}
        </span>
        {#if plan.storageBytes !== null}
         <span>{formatBytes(plan.storageBytes)} shared storage</span>
        {/if}
        <span class="price"><strong>${plan.prices[interval]}</strong> / {interval}</span>
        <span>{interval === 'month' ? 'or $' + plan.prices.year + ' a year' : 'or $' + plan.prices.month + ' a month'}</span>
       </label>
      {/each}
     </fieldset>
    {:else}
     <p><strong>{selectedPlan.name}</strong> {formatPlanSummary(selectedPlan)}</p>
    {/if}
    <fieldset disabled={$action.busy}>
     <legend>Billing interval</legend>
     {#each intervals as term}
      <label class="panel interval" class:selected={interval === term}>
       <span class="term">
        <input type="radio" name="interval" value={term} bind:group={interval} />
        {term === 'month' ? 'Monthly' : 'Yearly'}
       </span>
       {#if term === 'year' && selectedPlan.prices.month * 12 > selectedPlan.prices.year}
        <span class="saving">Save ${selectedPlan.prices.month * 12 - selectedPlan.prices.year}</span>
       {/if}
      </label>
     {/each}
    </fieldset>
    <button disabled={$action.busy}>Continue to {data.providerName}</button>
    <small aria-live="polite">
     {#if billing.trialDays}After your trial, you’ll be billed{:else}You’ll be billed{/if}
     ${selectedPlan.prices[interval]} USD per {interval} for {selectedPlan.name} until you cancel.
    </small>
   </form>
  {:else if billing.hasAccess}
   <section class="panel summary">
    <h2>{billing.planName ?? 'Subscription'} · {trial ? 'Free trial' : 'Active subscription'}</h2>
    {#if currentPlan && billing.interval}
     <p>${currentPlan.prices[billing.interval]} per {billing.interval}</p>
    {/if}
    {#if end}
     <p>{billing.cancelAtPeriodEnd ? 'Access ends' : trial ? 'Trial ends' : 'Renews'}
      {new Date(end).toLocaleDateString('en-US', { dateStyle: 'long' })}.</p>
    {/if}
   </section>
  {:else if billing.status === 'past_due' || billing.status === 'unpaid'}
   <p>Payment is overdue. Update your payment method in {data.providerName} and pay the outstanding invoice to restore access.</p>
  {:else if billing.status === 'paused'}
   <p>Your subscription is paused. Resume it in {data.providerName} to restore access.</p>
  {:else if billing.status === 'unsupported'}
   <p>Your existing subscription doesn’t match a current plan. Review it in {data.providerName} or contact the site owner for help.</p>
  {:else if billing.configured}
   <p>Your subscription is pending. Check your payment details in {data.providerName} or refresh your subscription status.</p>
  {/if}
  {#if data.storage && (billing.hasAccess || data.storage.usedBytes > 0)}
   <StorageIndicator storage={billing.hasAccess ? data.storage : { usedBytes: data.storage.usedBytes, planName: null, limitBytes: null }} />
  {/if}
  {#if admin && billing.configured && billing.hasAccess && billing.hasCustomer}
   {#each data.plans.filter(plan => plan.id !== billing.planId) as option}
    {@const upgrade = currentPlan?.storageBytes != null && option.storageBytes != null && option.storageBytes > currentPlan.storageBytes}
    <p><strong>{option.name}</strong> {formatPlanSummary(option)}
     {upgrade ? 'Upgrade' : 'Switch plans'} in {data.providerName}.</p>
   {/each}
  {/if}
  {#if admin && !billing.configured}
   <p class="error" role="alert">Billing is unavailable. Contact the site owner for help.</p>
  {/if}
  <FormMessages error={$action.error} />
  <div class="form-actions">
   {#if admin && billing.configured && billing.hasCustomer}
    <button class:secondary={choosing} disabled={$action.busy} onclick={() => openProvider('portal')}>Manage billing in {data.providerName}</button>
   {/if}
   {#if billing.hasAccess}
    <a class="secondary" href={next}>Return to workspace</a>
   {:else}
    <a class="secondary" href={refreshUrl} data-sveltekit-reload>Check access again</a>
   {/if}
  </div>
  {#if admin && !billing.hasAccess && billing.canCheckout}
   <StorageCleanup organizationId={data.organization.id} billingOnly />
  {/if}
 </main>
 <SiteFooter />
</div>

<style>
 main {max-width:570px;padding-block:clamp(32px,8vw,90px);overflow-wrap:anywhere}
 .identity {margin:0 0 24px}
 strong {color:var(--fn-ink)}
 fieldset {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;min-width:0;margin:20px 0;padding:0;border:0}
 legend {margin-bottom:8px;padding:0;font-weight:600}
 .summary,fieldset label {padding:18px}
 fieldset label {margin:0;font-weight:400;color:var(--fn-body);cursor:pointer;align-content:start}
 fieldset label:hover {background:var(--fn-canvas)}
 fieldset label.selected {border-color:var(--fn-accent);box-shadow:inset 0 0 0 1px var(--fn-accent);background:color-mix(in srgb,var(--fn-accent) 4%,var(--fn-surface))}
 .term {display:flex;align-items:center;gap:8px;color:var(--fn-ink);font-weight:600;font-size:16px}
 .term input {margin:0;padding:0;width:17px;height:17px;accent-color:var(--fn-accent)}
 .price {margin-top:8px;font-size:14px}
 .price strong {font:600 28px/1.1 var(--fn-font-heading);letter-spacing:-1px}
 fieldset label.interval {display:flex;align-items:center;flex-wrap:wrap;justify-content:space-between;padding-block:12px}
 .saving {color:var(--fn-success-ink);font-weight:600}
 form button {width:100%;padding:12px}
 form small {margin-top:9px;text-align:center}
 .summary {margin-bottom:20px}
 .summary h2 {margin:0}
 .summary p {margin:4px 0 0}
 @media(max-width:520px) {
  fieldset {gap:10px}
  fieldset label {gap:4px;padding:14px 12px}
  .term {font-size:15px}
  .price strong {font-size:24px}
  .saving {font-size:12px}
 }
 @media(max-width:410px) {
  fieldset {grid-template-columns:1fr}
  fieldset label:not(.interval) {grid-template-columns:1fr auto;align-items:center}
  .price {grid-row:1;grid-column:2;margin:0}
 }
</style>
