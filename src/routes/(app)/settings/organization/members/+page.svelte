<script lang="ts">
 import { useConfirmation } from '#lib/app/ConfirmationDialog.svelte';
 import { invalidate } from '$app/navigation';
 import { api } from '#lib/app/api.ts';
 import { createFormAction } from '#lib/app/action.ts';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import { searchSelect } from '#lib/search-select.ts';
 import type { PageData } from './$types';

 const ask = useConfirmation();

 export let data: PageData;
 let email = '', role = 'member';
 const inviteAction = createFormAction();
 const memberAction = createFormAction();
 $: endpoint = 'organizations/' + data.organization.id + '/members';

 function invite() {
  return inviteAction.run(async () => {
   const result = await api(endpoint, 'POST', { email, role });
   const notice = result.delivered ? 'Invitation sent to ' + email + '.' : 'Invitation saved, but delivery failed. Ask them to sign in with the invited address or revoke it and retry.';
   email = '';
   role = 'member';
   await invalidate('app:members');
   return notice;
  });
 }

 async function change(address: string, newRole?: string) {
  if (!newRole && !await ask({
   title: 'Remove access?', message: `${address} will lose access to ${data.organization.name}.`,
   label: 'Remove access'
  })) return;
  if (newRole === 'admin' && !await ask({
   title: 'Make admin?', message: `${address} will have full admin access to ${data.organization.name}.`,
   label: 'Make admin'
  })) return;
  return memberAction.run(async () => {
   await api(endpoint, newRole ? 'PATCH' : 'DELETE', { email: address, role: newRole });
   await Promise.all([invalidate('app:members'), invalidate('app:workspace')]);
  });
 }
</script>

<section class="settings-section">
 <h1>Members &amp; invitations</h1>
 <p class="section-lead">Everyone in {data.organization.name} can see and update its feedback. Admins also manage members, projects, branding and API keys.</p>
 <h2>Invite a teammate</h2>
 <form onsubmit={event => { event.preventDefault(); invite(); }}>
  <label>Email address<input required type="email" bind:value={email} placeholder="teammate@example.org" /></label>
  <label>Role
   <select use:searchSelect={role} bind:value={role}>
    <option value="member">Member</option>
    <option value="admin">Admin</option>
   </select>
  </label>
  <button disabled={$inviteAction.busy}>Send invitation</button>
 </form>
 <small>Invitations expire in seven days. Each account can belong to one organization.</small>
 <FormMessages error={$inviteAction.error} notice={$inviteAction.notice} />
 <div class="subsection">
  <h2>Team access</h2>
  <FormMessages error={$memberAction.error} />
  <div class="settings-list">
   {#each data.members as member (member.email)}
    <div class="settings-list-row">
     <div class="settings-list-meta">
      <strong>{member.email}</strong>
      <small>{member.role === 'admin' ? 'Administrator' : 'Member'}{member.expiresAt ? ' · Invited' : member.email === data.user.email ? ' · You' : ''}</small>
     </div>
     {#if member.email !== data.user.email}
      <div class="actions">
       <button class="secondary" disabled={$memberAction.busy} onclick={() => change(member.email, member.role === 'admin' ? 'member' : 'admin')}>
        {member.role === 'admin' ? 'Make member' : 'Make admin'}
       </button>
       <button class="secondary remove" disabled={$memberAction.busy} onclick={() => change(member.email)}>{member.expiresAt ? 'Revoke' : 'Remove'}</button>
      </div>
     {/if}
    </div>
   {/each}
  </div>
 </div>
</section>

<style>
 form,.actions {display:flex;gap:10px;align-items:end;flex-wrap:wrap}
 form {margin:12px 0}
 form label {margin:0;flex:1 1 120px}
 form label:first-child {flex:2 1 220px}
 .settings-list-row {flex-wrap:wrap}
 .actions button {padding:7px 12px}
 .actions .remove {color:var(--fn-error-ink)}
</style>
