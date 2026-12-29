<script lang="ts">
 import Pagination from '#lib/app/Pagination.svelte';
 import FeedbackTable from '#lib/app/FeedbackTable.svelte';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import GuestNameForm from '#lib/app/GuestNameForm.svelte';
 import { issuesUrl } from '#lib/app/api.ts';
 import { guestRenameLabel } from '#lib/app/feedback.ts';
 import UserAvatar from '#lib/UserAvatar.svelte';
 export let data;
 let activePersonId = '';
 let editingName = false;
 let renameNotice = '';
 $: ({person,projects,feedback,total,page,pageSize}=data.profile);
 $: name=person.name||(person.guest?'Guest':person.username||person.email);
 $: canRename=data.user?.role==='admin'&&Boolean(person.guest);
 $: if(person._id!==activePersonId){
  activePersonId=person._id;
  editingName=false;
  renameNotice='';
 }
</script>
<svelte:head><title>{name} · {data.branding?.appName||'pindrop'}</title></svelte:head>
<section class="profile-summary">
 <UserAvatar user={person} size={64} alt={`${name} profile picture`}/>
 <div class="profile-details">
  {#if editingName&&canRename}
   {#key person._id}
    <GuestNameForm
     guest={person}
     invalidateKeys={['app:profile','app:workspace']}
     onCancel={()=>{editingName=false;}}
     onSaved={()=>{editingName=false;renameNotice='Guest name saved.';}}
    />
   {/key}
  {:else}
   <div class="profile-heading-row">
    <h2>{name}</h2>
    {#if canRename}
     <button type="button" class="secondary edit-name-btn" onclick={()=>{renameNotice='';editingName=true;}}>
      {guestRenameLabel(person)}
     </button>
    {/if}
   </div>
  {/if}
  <FormMessages notice={renameNotice} />
  {#if person.username}<p>@{person.username}</p>{/if}
  {#if person.contactEmail}<p>{person.contactEmail}</p>{:else if person.name&&person.email}<p>{person.email}</p>{/if}
  <small>{person.guest?'Visitor':person.role==='admin'?'Workspace admin':'Member'} · {projects.length} projects · {total} {total === 1 ? 'issue' : 'issues'}</small>
 </div>
</section>
<section class="profile-projects"><h2>Projects</h2><div class="project-list">{#each projects as project}<a href={issuesUrl('',new URLSearchParams({projectId:project._id}).toString())}><b>{project.name}</b><small>{project.feedbackCount} {project.feedbackCount === 1 ? 'issue' : 'issues'} involving {person.name||'this person'}</small></a>{:else}<p>No project participation yet.</p>{/each}</div></section>
<section><h2>Issues <span class="muted">{total}</span></h2><p class="muted">Reported, assigned, commented on, or tagged in.</p>
 {#if feedback.length}
  <FeedbackTable reports={feedback} {projects} users={data.users} />
 {:else}
  <p>No issues on this page.</p>
 {/if}
 <Pagination label="Profile issue pages" current={page} {total} {pageSize} />
</section>
<style>
 .profile-summary{display:flex;align-items:center;gap:20px;margin:12px 0 32px}.profile-details{min-width:0;flex:1}.profile-heading-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px}.profile-heading-row h2{margin:0}.edit-name-btn{padding:5px 10px;font-size:13px}h2,p{margin:0 0 8px}small{display:block;color:var(--fn-muted);margin-top:5px}.profile-projects{margin-bottom:32px}.project-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.project-list a{display:block;padding:16px;background:var(--fn-surface);border:1px solid var(--fn-border);border-radius:var(--fn-radius);text-decoration:none;color:var(--fn-ink)}.project-list a:hover{border-color:var(--fn-accent)}
</style>
