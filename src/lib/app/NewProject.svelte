<script lang="ts">
 import { invalidate } from '$app/navigation';
 import FeedbackDialog from './FeedbackDialog.svelte';
 import FormMessages from './FormMessages.svelte';
 import { createFormAction } from './action';
 import { api } from './api';

 export let onClose: () => void;

 const action = createFormAction();
 let name = '';

 async function createProject() {
  await api('projects', 'POST', { name });
  await invalidate('app:workspace');
  onClose();
 }
</script>

<FeedbackDialog title="New project" {onClose} lockClose={$action.busy}>
 <form onsubmit={event => { event.preventDefault(); action.run(createProject); }}>
  <label>Project name<input bind:value={name} required maxlength="100" disabled={$action.busy} placeholder="Marketing website" /></label>
  <FormMessages error={$action.error} />
  <button disabled={$action.busy}>{$action.busy ? 'Creating…' : 'Create project'}</button>
 </form>
</FeedbackDialog>
