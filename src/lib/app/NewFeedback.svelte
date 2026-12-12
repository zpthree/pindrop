<script lang="ts">
 import { goto } from '$app/navigation';
 import { api, inboxUrl } from './api';
 import { createFormAction } from './action';
 import type { Project } from './feedback';
 import FeedbackDialog from './FeedbackDialog.svelte';
 import FormMessages from './FormMessages.svelte';
 import ProjectSelect from './ProjectSelect.svelte';

 export let projects: Project[];
 export let initialProject = '';
 export let search = '';
 export let onClose: () => void;

 const action = createFormAction();
 let projectId = initialProject || projects[0]?._id || '';
 let title = '', description = '', page = '', environment = 'production';

 async function saveReport() {
  const created = await api('reports', 'POST', { projectId, title, description, page, environment });
  await goto(inboxUrl(created._id, search), { refreshAll: true });
  onClose();
 }
</script>

<FeedbackDialog title="New feedback" {onClose} lockClose={$action.busy}>
 <form onsubmit={event => { event.preventDefault(); action.run(saveReport); }}>
  <ProjectSelect {projects} label="Project" bind:value={projectId} required />
  <label>Title<input bind:value={title} required maxlength="200" placeholder="What needs attention?" /></label>
  <label>Page or file URL<input type="url" bind:value={page} required placeholder="https://example.com/page" aria-describedby="feedback-url-hint" /></label>
  <small id="feedback-url-hint">Local files can use file:/// URLs.</small>
  <label>Environment<input bind:value={environment} required maxlength="80" /></label>
  <label>Description<textarea bind:value={description} maxlength="10000" placeholder="What happened? What did you expect?"></textarea></label>
  <FormMessages error={$action.error} />
  <button disabled={$action.busy || !projects.length}>Create feedback</button>
 </form>
</FeedbackDialog>
