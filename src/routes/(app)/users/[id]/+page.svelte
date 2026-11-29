<script lang="ts">
 import {inboxUrl} from '$lib/app/api';
 import UserAvatar from '$lib/UserAvatar.svelte';
 export let data;
 $: ({person,projects,feedback,total,page,pageSize}=data.profile);
 const labels:Record<string,string>={reported:'Reported',assigned:'Assigned',commented:'Commented',mentioned:'Tagged'};
 $: name=person.name||(person.guest?'Guest':person.username||person.email);
 $: projectNames=new Map(projects.map((project:Record<string,any>)=>[project._id,project.name]));
</script>
<svelte:head><title>{name} · {data.branding?.appName||'Field Notes'}</title></svelte:head>
<section class="profile-summary"><UserAvatar user={person} size={64} alt={`${name} profile picture`}/><div><h2>{name}</h2>{#if person.username}<p>@{person.username}</p>{/if}{#if person.contactEmail}<p>{person.contactEmail}</p>{:else if person.name&&person.email}<p>{person.email}</p>{/if}<small>{person.guest?'Visitor':person.role==='admin'?'Workspace admin':'Member'} · {projects.length} projects · {total} feedback</small></div></section>
<section class="profile-projects"><h2>Projects</h2><div class="project-list">{#each projects as project}<a href={inboxUrl('',new URLSearchParams({projectId:project._id}).toString())}><b>{project.name}</b><small>{project.feedbackCount} feedback involving {person.name||'this person'}</small></a>{:else}<p>No project participation yet.</p>{/each}</div></section>
<section><h2>Feedback <span class="muted">{total}</span></h2><p class="muted">Reported, assigned, commented on, or tagged in.</p><div class="feedback-list">{#each feedback as report}<a href={inboxUrl(report._id)}><div><b>{report.title}</b><small>{projectNames.get(report.projectId)||'Project'} · {Object.entries(report.involvement).filter(([,included])=>included).map(([key])=>labels[key]).join(' · ')}{#if report.visitorSubmitted} · Email unverified{/if}</small></div><span class="badge {report.status}">{report.status.replace('_',' ')}</span></a>{:else}<p>No feedback on this page.</p>{/each}</div>{#if total>pageSize}<nav aria-label="Profile feedback pages">{#if page>1}<a href={'?page='+(page-1)}>Previous</a>{/if}<span>Page {page} of {Math.ceil(total/pageSize)}</span>{#if page*pageSize<total}<a href={'?page='+(page+1)}>Next</a>{/if}</nav>{/if}</section>
<style>
 .profile-summary{display:flex;align-items:center;gap:20px;margin:12px 0 32px}h2,p{margin:0 0 8px}small{display:block;color:var(--fn-muted);margin-top:5px}.profile-projects{margin-bottom:32px}.project-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.project-list a,.feedback-list a{display:block;padding:16px;background:var(--fn-surface);border:1px solid var(--fn-border);border-radius:9px;text-decoration:none;color:var(--fn-ink)}.project-list a:hover,.feedback-list a:hover{border-color:var(--fn-accent)}.feedback-list{display:grid;gap:8px}.feedback-list a{display:flex;justify-content:space-between;align-items:center;gap:16px}.feedback-list b{overflow-wrap:anywhere}nav{display:flex;gap:20px;align-items:center;margin:20px 0}nav a{color:var(--fn-accent-ink)}
</style>
