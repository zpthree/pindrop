<script lang="ts">
 import { invalidate } from '$app/navigation';
 import { api } from '#lib/app/api.ts';
 import { createFormAction } from '#lib/app/action.ts';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import type { PageData } from './$types';

 export let data: PageData;
 const action = createFormAction();
 $: name = data.organization.name as string;

 function save() {
  return action.run(async () => {
   await api('organizations/' + data.organization.id + '/rename', 'PATCH', { name });
   await invalidate('app:workspace');
   return 'Organization name saved.';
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
