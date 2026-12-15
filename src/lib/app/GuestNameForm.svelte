<script lang="ts">
 import { onDestroy, onMount } from 'svelte';
 import { invalidate } from '$app/navigation';
 import FormMessages from './FormMessages.svelte';
 import { createFormAction } from './action.ts';
 import { api } from './api.ts';

 export let guest: { _id: string; name?: string };
 export let invalidateKeys: string[] = ['app:workspace'];
 export let inputId = 'guest-name-input';
 export let placeholder = 'Guest name';
 export let variant: 'inline' | 'bar' = 'inline';
 export let showEmail = false;
 export let onCancel: () => void;
 export let onSaved: () => void;

 const action = createFormAction();
 const targetId = guest._id;
 let draft = guest.name && guest.name !== 'Guest' ? guest.name : '';
 let email = '';
 let input: HTMLInputElement | undefined;
 let alive = true;

 onMount(() => {
  input?.focus();
  input?.select();
  if (showEmail) {
   void api('users/' + encodeURIComponent(targetId) + '?summary=1')
    .then((profile) => {
     if (alive && profile?.person?.contactEmail) email = profile.person.contactEmail;
    })
    .catch(() => {});
  }
 });

 onDestroy(() => {
  alive = false;
 });

 function save() {
  return action.run(async () => {
   await api('users/' + encodeURIComponent(targetId), 'PATCH', { name: draft });
   if (!alive) return;
   await Promise.all(invalidateKeys.map((key) => invalidate(key)));
   if (!alive) return;
   onSaved();
  });
 }
</script>

<form
 class:guest-rename-bar={variant === 'bar'}
 class:guest-name-form={variant === 'inline'}
 onsubmit={(event) => { event.preventDefault(); save(); }}
>
 {#if variant === 'bar'}
  <label class="guest-rename-label" for={inputId}>
   Guest name{#if email} <span class="muted">({email})</span>{/if}
  </label>
 {:else}
  <label class="sr-only" for={inputId}>Guest name</label>
 {/if}
 <div class="guest-rename-controls">
  <input
   id={inputId}
   bind:this={input}
   bind:value={draft}
   disabled={$action.busy}
   maxlength="80"
   {placeholder}
   required
   onkeydown={(event) => { if (event.key === 'Escape' && !$action.busy) onCancel(); }}
  />
  <button type="submit" disabled={$action.busy}>{$action.busy ? 'Saving…' : 'Save'}</button>
  <button type="button" class="secondary" disabled={$action.busy} onclick={onCancel}>Cancel</button>
 </div>
 <FormMessages error={$action.error} />
</form>

<style>
 .guest-rename-bar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 20px;
  background: var(--fn-soft);
  border-bottom: 1px solid var(--fn-border);
 }

 .guest-name-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 8px;
 }

 .guest-rename-label {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--fn-ink);
 }

 .guest-rename-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
 }

 .guest-rename-controls input {
  width: min(280px, 100%);
  margin: 0;
 }

 .guest-rename-controls button {
  padding: 7px 12px;
 }
</style>
