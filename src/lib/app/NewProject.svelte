<script lang="ts">
 import { invalidate } from '$app/navigation';
 import FeedbackDialog from './FeedbackDialog.svelte';
 import FormMessages from './FormMessages.svelte';
 import { createFormAction } from './action';
 import { api } from './api';

 export let onClose: () => void;

 const action = createFormAction();
 let name = '', locations = '';

 async function createProject() {
  const origins = locations.split('\n').map(line => line.trim()).filter(Boolean);
  await api('projects', 'POST', { name, origins });
  await invalidate('app:workspace');
  onClose();
 }
</script>

<FeedbackDialog title="New project" {onClose} lockClose={$action.busy}>
 <form onsubmit={event => { event.preventDefault(); action.run(createProject); }}>
  <label>Project name<input bind:value={name} required maxlength="100" disabled={$action.busy} placeholder="Marketing website" /></label>
  <label>Allowed websites or files · one per line<textarea bind:value={locations} required rows="4" disabled={$action.busy} placeholder={'https://example.com\nfile:///C:/Docs/'}></textarea></label>
  <small>Use an exact website origin, a file URL, or a file folder URL ending in / to include its contents. No wildcards.</small>
  <FormMessages error={$action.error} />
  <button disabled={$action.busy}>{$action.busy ? 'Creating…' : 'Create project'}</button>
 </form>
</FeedbackDialog>
