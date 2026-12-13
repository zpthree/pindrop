<script lang="ts">
 import Pagination from '#lib/app/Pagination.svelte';
 import FeedbackTable from '#lib/app/FeedbackTable.svelte';
 import {inboxUrl} from '#lib/app/api.ts';
 import UserAvatar from '#lib/UserAvatar.svelte';
 export let data;
 $: ({person,projects,feedback,total,page,pageSize}=data.profile);
 $: name=person.name||(person.guest?'Guest':person.username||person.email);
</script>
<svelte:head><title>{name} · {data.branding?.appName||'pindrop'}</title></svelte:head>
<section class="profile-summary"><UserAvatar user={person} size={64} alt={`${name} profile picture`}/><div><h2>{name}</h2>{#if person.username}<p>@{person.username}</p>{/if}{#if person.contactEmail}<p>{person.contactEmail}</p>{:else if person.name&&person.email}<p>{person.email}</p>{/if}<small>{person.guest?'Visitor':person.role==='admin'?'Workspace admin':'Member'} · {projects.length} projects · {total} feedback</small></div></section>
<section class="profile-projects"><h2>Projects</h2><div class="project-list">{#each projects as project}<a href={inboxUrl('',new URLSearchParams({projectId:project._id}).toString())}><b>{project.name}</b><small>{project.feedbackCount} feedback involving {person.name||'this person'}</small></a>{:else}<p>No project participation yet.</p>{/each}</div></section>
<section><h2>Feedback <span class="muted">{total}</span></h2><p class="muted">Reported, assigned, commented on, or tagged in.</p>
 {#if feedback.length}
  <FeedbackTable reports={feedback} {projects} users={data.users} />
 {:else}
  <p>No feedback on this page.</p>
 {/if}
 <Pagination label="Profile feedback pages" current={page} {total} {pageSize} />
</section>
<style>
 .profile-summary{display:flex;align-items:center;gap:20px;margin:12px 0 32px}h2,p{margin:0 0 8px}small{display:block;color:var(--fn-muted);margin-top:5px}.profile-projects{margin-bottom:32px}.project-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.project-list a{display:block;padding:16px;background:var(--fn-surface);border:1px solid var(--fn-border);border-radius:var(--fn-radius);text-decoration:none;color:var(--fn-ink)}.project-list a:hover{border-color:var(--fn-accent)}
</style>
