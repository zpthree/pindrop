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

 export let data;
 $: projects = data.projects;
 $: admin = data.user.role === 'admin';

 const action = createFormAction();
 let memberProject = '';
 let reviewProject = '';

 function load() {
  return invalidate('app:workspace');
 }

 async function updateProject(id: string, changes: { visitorFeedback?: boolean; shareWebsiteIssues?: boolean; requireVisitorEmail?: boolean }) {
  await api('projects/' + id, 'PATCH', changes);
  await load();
 }
</script>

<FormMessages error={$action.error} notice={$action.notice} />

<TableRegion label="Projects">
 <table class="data-table">
  <thead>
   <tr><th scope="col">Project</th><th scope="col">Visitor feedback</th><th scope="col">Actions</th></tr>
  </thead>
  <tbody>
   {#each projects as project (project._id)}
    {@const id = project._id}
    {@const visitorStatus = project.visitorFeedback ? 'Enabled' : 'Disabled'}
    <tr>
     <th scope="row">{project.name}</th>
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
         <small>Anyone can submit feedback, view open widget issue threads and post replies. Summaries, details, comments and page paths are public while open.</small>
         <label class="visitor-toggle">
          <input type="checkbox" checked={project.shareWebsiteIssues === true} disabled={$action.busy}
           onchange={event => {
            const shareWebsiteIssues = event.currentTarget.checked;
            event.currentTarget.checked = project.shareWebsiteIssues === true;
            action.run(() => updateProject(id, { shareWebsiteIssues }));
           }} />
          Also publish all other open website issues and threads in the widget
         </label>
         <label class="visitor-toggle">
          <input type="checkbox" checked={project.requireVisitorEmail === true} disabled={$action.busy}
           onchange={event => {
            const requireVisitorEmail = event.currentTarget.checked;
            event.currentTarget.checked = project.requireVisitorEmail === true;
            action.run(() => updateProject(id, { requireVisitorEmail }));
           }} />
          Require email in the feedback widget
         </label>
         {#if project.visitorFeedback}
          {@const embedCode = '<script data-fieldnotes-widget src="' + page.url.origin + '/widget/' + id + '?environment=production" defer></' + 'script>'}
          <label>Website embed code<textarea readonly rows="3" value={embedCode}></textarea></label>
          <button class="secondary" onclick={() => action.copy(embedCode, 'Embed code copied.')}>Copy embed code</button>
          <small>Add this script to your website to show its feedback button. Change the <code>environment</code> query parameter for staging or preview deployments (defaults to <code>production</code> if omitted).</small>
         {/if}
        </div>
       </ProjectPopover>
      {:else}
       {visitorStatus}
      {/if}
     </td>
     <td>
      <div class="project-actions">
       <a class="secondary" href={inboxUrl('', new URLSearchParams({ projectId: id }).toString())}>View feedback</a>
       <a class="secondary" href={'/folders?projectId=' + encodeURIComponent(id)}>Files</a>
       {#if admin}
        <button class="secondary" disabled={$action.busy} onclick={() => memberProject = id}>Manage members</button>
        <button class="secondary" onclick={() => reviewProject = id}>Request review</button>
       {/if}
      </div>
     </td>
    </tr>
    {#if admin && memberProject === id}
     <tr><td colspan="3">
      <ProjectMembers {project} onSaved={load} onClose={() => memberProject = ''} />
     </td></tr>
    {/if}
   {:else}
    <tr><td colspan="3" class="projects-empty">No projects yet.</td></tr>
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
 .project-actions {display:flex;flex-wrap:wrap;gap:8px}
 .project-actions .secondary {padding:8px 12px;font-size:13px;line-height:1.4;white-space:nowrap}
</style>
