<script lang="ts">
 import { goto } from '$app/navigation';
 import { api, issuesUrl } from './api';
 import { createFormAction } from './action';
 import type { Project } from './feedback';
 import FeedbackDialog from './FeedbackDialog.svelte';
 import FormMessages from './FormMessages.svelte';
 import ProjectSelect from './ProjectSelect.svelte';

 export let projects: Project[];
 export let initialProject = '';
 export let initialPage = '';
 export let proofId = '';
 export let proofTitle = '';
 export let search = '';
 export let onCreated: ((created: any) => void) | undefined = undefined;
 export let onClose: () => void;

 const action = createFormAction();
 let projectId = initialProject || projects[0]?._id || '';
 let title = '', description = '', page = initialPage, environment = 'production';
 let dueDate = '';
 let separateIssue = false;

 async function saveReport() {
  const payload: Record<string, unknown> = { projectId, title, description, page, environment };
  if (dueDate) payload.dueDate = dueDate;
  if (proofId && !separateIssue) payload.proofId = proofId;
  else if (separateIssue) payload.separateIssue = true;
  const created = await api('reports', 'POST', payload);
  if (onCreated) {
   onCreated(created);
  } else {
   await goto(issuesUrl(created._id, search), { refreshAll: true });
   onClose();
  }
 }
</script>

<FeedbackDialog title={proofId ? 'Add issue to proof' : 'New issue'} {onClose} lockClose={$action.busy}>
 {#if proofId && proofTitle}
  <p class="info">This issue will be linked to proof <strong>{proofTitle}</strong>.</p>
 {/if}
 <form onsubmit={event => { event.preventDefault(); action.run(saveReport); }}>
  <ProjectSelect {projects} label="Project" bind:value={projectId} required disabled={Boolean(proofId)} />
  <label>Title<input bind:value={title} required maxlength="200" placeholder="What needs attention?" /></label>
  <label>Page or file URL<input type="url" bind:value={page} required placeholder="https://example.com/page" aria-describedby="feedback-url-hint" /></label>
  <small id="feedback-url-hint">Local files can use file:/// URLs.</small>
  <label>Environment<input bind:value={environment} required maxlength="80" /></label>
  <label>Description<textarea bind:value={description} maxlength="10000" placeholder="What happened? What did you expect?" aria-describedby="feedback-description-hint"></textarea></label>
  <small id="feedback-description-hint">Supports Markdown, including task lists (- [ ]) and links.</small>
  <label>Due date (optional)<input type="date" min="0001-01-01" max="9999-12-31" bind:value={dueDate} /></label>
  {#if !proofId}
   <label class="visitor-toggle">
    <input type="checkbox" bind:checked={separateIssue} />
    <span>Add as a separate issue (do not link to an active proof for this URL)</span>
   </label>
  {/if}
  <FormMessages error={$action.error} />
  <button disabled={$action.busy || !projects.length}>{proofId ? 'Add issue to proof' : 'Create issue'}</button>
 </form>
</FeedbackDialog>
