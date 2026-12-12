<script lang="ts">
 import { page } from '$app/state';
 import { invalidate } from '$app/navigation';
 import ProjectPopover from '#lib/ProjectPopover.svelte';
 import ProjectMembers from '#lib/ProjectMembers.svelte';
 import ReviewRequestDialog from '#lib/ReviewRequestDialog.svelte';
 import TableRegion from '#lib/app/TableRegion.svelte';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import { createFormAction } from '#lib/app/action.ts';
 import { api, inboxUrl } from '#lib/app/api.ts';
 import type { Project } from '#lib/app/feedback.ts';

 export let data;
 $: projects = data.projects;
 $: admin = data.user.role === 'admin';

 const action = createFormAction();
 let memberProject = '', editingProject = '', editLocations = '';
 let reviewProject = '';

 function locations(value: string) {
  return value.split('\n').map(line => line.trim()).filter(Boolean);
 }

 function load() {
  return invalidate('app:workspace');
 }

 async function updateProject(id: string, changes: { visitorFeedback: boolean } | { origins: string[] }) {
  await api('projects/' + id, 'PATCH', changes);
  await load();
 }

 function edit(project: Project & { origins: string[] }) {
  memberProject = '';
  editingProject = project._id;
  editLocations = project.origins.join('\n');
  action.clear();
 }

 function saveLocations(project: Project) {
  return action.run(async () => {
   await updateProject(project._id, { origins: locations(editLocations) });
   editingProject = '';
   return 'Allowed locations updated for ' + project.name + '.';
  });
 }
</script>

<FormMessages error={$action.error} notice={$action.notice} />

<TableRegion label="Projects">
 <table class="data-table">
  <thead>
   <tr><th scope="col">Project</th><th scope="col">Locations</th><th scope="col">Visitor feedback</th><th scope="col">Actions</th></tr>
  </thead>
  <tbody>
   {#each projects as project (project._id)}
    {@const id = project._id}
    {@const visitorStatus = project.visitorFeedback ? 'Enabled' : 'Disabled'}
    <tr>
     <th scope="row">{project.name}</th>
     <td class="project-origins">{#each project.origins as origin}<code>{origin}</code>{/each}</td>
     <td>
      {#if admin}
       <ProjectPopover id={'visitor-' + id} label={'Visitor feedback · ' + project.name} text={visitorStatus}>
        <div class="visitor-settings">
         <label class="visitor-toggle">
          <input type="checkbox" checked={project.visitorFeedback === true} disabled={$action.busy}
           onchange={event => {
            const visitorFeedback = event.currentTarget.checked;
            event.currentTarget.checked = project.visitorFeedback === true;
            action.run(() => updateProject(id, { visitorFeedback }));
           }} />
          Allow feedback from anyone
         </label>
         <small>Visitors can submit feedback without signing in. Existing feedback stays private.</small>
         {#if project.visitorFeedback}
          {@const embedCode = '<script data-fieldnotes-widget src="' + page.url.origin + '/widget/' + id + '" defer></' + 'script>'}
          <label>Website embed code<textarea readonly rows="3" value={embedCode}></textarea></label>
          <button class="secondary" onclick={() => action.copy(embedCode, 'Embed code copied.')}>Copy embed code</button>
          <small>Add this script to the approved website to show its feedback button.</small>
         {/if}
        </div>
       </ProjectPopover>
      {:else}
       {visitorStatus}
      {/if}
     </td>
     <td>
      <ProjectPopover id={'actions-' + id} label={'Actions for ' + project.name} menu>
       <a role="menuitem" href={inboxUrl('', new URLSearchParams({ projectId: id }).toString())}>View feedback</a>
       {#if admin}
        <button role="menuitem" disabled={$action.busy} onclick={() => edit(project)}>Edit locations</button>
        <button role="menuitem" disabled={$action.busy} onclick={() => { memberProject = id; editingProject = ''; }}>Manage members</button>
        <button role="menuitem" onclick={() => reviewProject = id}>Request review</button>
       {/if}
      </ProjectPopover>
     </td>
    </tr>
    {#if admin && memberProject === id}
     <tr><td colspan="4">
      <ProjectMembers {project} onSaved={load} onClose={() => memberProject = ''} />
     </td></tr>
    {:else if admin && editingProject === id}
     <tr><td colspan="4">
      <form class="location-editor" aria-label={'Edit locations for ' + project.name}
       onsubmit={event => { event.preventDefault(); saveLocations(project); }}>
       <h3>Edit locations · {project.name}</h3>
       <label>Allowed locations · one per line<textarea bind:value={editLocations} required rows="5" disabled={$action.busy}></textarea></label>
       <small>Keep existing entries you still need. Use a website origin, a full file URL, or a folder URL ending in / to include its files.</small>
       <div class="form-actions">
        <button disabled={$action.busy}>{$action.busy ? 'Saving…' : 'Save locations'}</button>
        <button type="button" class="secondary" disabled={$action.busy} onclick={() => editingProject = ''}>Cancel</button>
       </div>
      </form>
     </td></tr>
    {/if}
   {:else}
    <tr><td colspan="4" class="projects-empty">No projects yet.</td></tr>
   {/each}
  </tbody>
 </table>
</TableRegion>

{#if !admin}
 <p>Ask your workspace admin to create projects.</p>
{/if}

{#if reviewProject}
 <ReviewRequestDialog {projects} initialProject={reviewProject} onClose={() => reviewProject = ''} onSent={() => void action.run(load)} />
{/if}

<style>
 .location-editor {max-width:850px}
 .location-editor h3 {margin-top:0}
 .location-editor textarea {min-height:130px;overflow-wrap:anywhere}
</style>
