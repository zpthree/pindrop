<script lang="ts">
 import StorageIndicator from '#lib/app/StorageIndicator.svelte';
 import NotificationSettings from '#lib/app/NotificationSettings.svelte';
 import { invalidate } from '$app/navigation';
 import { api } from '#lib/app/api.ts';
 import { createFormAction } from '#lib/app/action.ts';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import { searchSelect } from '#lib/search-select.ts';
 import {
  effectiveSessionDays,
  MAX_SESSION_DAYS,
  sessionDurationChoice,
  type SessionDays,
  type SessionDurationChoice
 } from '#lib/session-duration.ts';
 import type { PageData } from './$types';

 export let data: PageData;
 const action = createFormAction();
 const sessionAction = createFormAction();
 let saved = data.organization;
 let name = saved.name as string;
 let savedSessionDays: SessionDays = effectiveSessionDays(saved.sessionDays);
 let sessionChoice: SessionDurationChoice = sessionDurationChoice(savedSessionDays);
 let customDays: string | number | null = sessionChoice === 'custom' && savedSessionDays !== null ? String(savedSessionDays) : '';

 function parseCustomDays(raw: string | number | null | undefined): number | undefined {
  if (raw === null || raw === undefined) return undefined;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_SESSION_DAYS ? value : undefined;
 }

 function currentSelection(choice: SessionDurationChoice, custom: string | number | null): SessionDays | undefined {
  if (choice === 'unlimited') return null;
  if (choice === 'custom') return parseCustomDays(custom);
  return Number(choice);
 }

 $: selectedSessionDays = currentSelection(sessionChoice, customDays);

 $: if (saved !== data.organization) {
  const nextSessionDays = effectiveSessionDays(data.organization.sessionDays);
  if (saved.id !== data.organization.id || name === saved.name) name = data.organization.name;
  if (saved.id !== data.organization.id || currentSelection(sessionChoice, customDays) === savedSessionDays) {
   sessionChoice = sessionDurationChoice(nextSessionDays);
   customDays = sessionChoice === 'custom' && nextSessionDays !== null ? String(nextSessionDays) : '';
  }
  saved = data.organization;
  savedSessionDays = nextSessionDays;
 }

 function save() {
  return action.run(async () => {
   const submitted = name;
   await api('organizations/' + data.organization.id + '/rename', 'PATCH', { name });
   await invalidate('app:workspace');
   if (name === submitted) name = data.organization.name;
   return 'Organization name saved.';
  });
 }

 function saveSessionDuration() {
  return sessionAction.run(async () => {
   if (selectedSessionDays === undefined) {
    throw new Error(`Enter a whole number of days between 1 and ${MAX_SESSION_DAYS}.`);
   }
   const submitted = selectedSessionDays;
   await api('organizations/' + data.organization.id + '/session-duration', 'PATCH', { sessionDays: submitted });
   await invalidate('app:workspace');
   const updated = effectiveSessionDays(data.organization.sessionDays);
   if (selectedSessionDays === submitted) {
    sessionChoice = sessionDurationChoice(updated);
    customDays = sessionChoice === 'custom' && updated !== null ? String(updated) : '';
   }
   return 'Session duration saved.';
  });
 }
</script>

<section class="settings-section">
 <h1>General</h1>
 <p class="section-lead">Manage the organization that owns your team’s projects and feedback.</p>
 <form class="settings-form" onsubmit={event => { event.preventDefault(); save(); }}>
  <label>Organization name<input required maxlength="80" bind:value={name} /></label>
  <button disabled={$action.busy || !name.trim() || name.trim() === data.organization.name}>Save name</button>
 </form>
 <FormMessages error={$action.error} notice={$action.notice} />
</section>

{#if data.showBilling}
 <section class="settings-section subsection">
  <h2>Billing</h2>
  <p class="section-lead">View your subscription, update payment details or download invoices.</p>
  {#if data.storage}<StorageIndicator storage={data.storage} />{/if}
  <a class="secondary" href="/billing">Manage billing</a>
  <a class="secondary" href="/storage">View storage</a>
 </section>
{:else}
 <section class="settings-section subsection">
  <h2>Storage</h2>
  <a class="secondary" href="/storage">View storage</a>
 </section>
{/if}

<section class="settings-section subsection" id="session-duration" aria-labelledby="session-duration-heading">
 <h2 id="session-duration-heading">Session duration</h2>
 <p class="section-lead">Choose how long members stay signed in to the web app and browser extension before signing in again. Changes apply to new sign-ins.</p>
 <form class="settings-form" onsubmit={event => { event.preventDefault(); saveSessionDuration(); }}>
  <label>
   <span>Keep users signed in for</span>
   <select use:searchSelect={sessionChoice} bind:value={sessionChoice} disabled={$sessionAction.busy} onchange={() => sessionAction.clear()}>
    <option value="7">7 days</option>
    <option value="14">14 days</option>
    <option value="30">30 days</option>
    <option value="custom">Custom</option>
    <option value="unlimited">No limit</option>
   </select>
  </label>
  {#if sessionChoice === 'custom'}
   <label>
    <span>Custom duration (days)</span>
    <input type="number" min="1" max={MAX_SESSION_DAYS} step="1" inputmode="numeric" required
     placeholder="e.g. 90" bind:value={customDays} disabled={$sessionAction.busy} oninput={() => sessionAction.clear()} />
   </label>
   <small class="field-hint">Enter a whole number between 1 and {MAX_SESSION_DAYS} days.</small>
  {/if}
  <button disabled={$sessionAction.busy || selectedSessionDays === undefined || selectedSessionDays === savedSessionDays}>
   {$sessionAction.busy ? 'Saving…' : 'Save session duration'}
  </button>
 </form>
 <FormMessages error={$sessionAction.error} notice={$sessionAction.notice} />
</section>

{#key data.organization.id + data.user._id}
 <NotificationSettings scope="organization" settings={data.notificationSettings}
  userId={data.user._id} organizationId={data.organization.id} />
{/key}
