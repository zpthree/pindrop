<script lang="ts">
 import { onMount } from 'svelte';
 import { useConfirmation } from '#lib/app/ConfirmationDialog.svelte';
 import { formatDate, projectName } from '#lib/app/feedback.ts';
 import { createFormAction } from '#lib/app/action.ts';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import { invalidate } from '$app/navigation';
 import { api } from '#lib/app/api.ts';

 const ask = useConfirmation();
 let now = Date.now();
 onMount(() => {
  const timer = setInterval(() => now = Date.now(), 30000);
  return () => clearInterval(timer);
 });

 export let data;
 $: ({ projects, invitations } = data);
 const action = createFormAction();

 function summary(guide:{createdAt?:string;targets:string[];_id:string}){
  const created=guide.createdAt?'Created '+formatDate(guide.createdAt)+' · ':'';
  return created+'Guide '+guide._id.slice(-6)+' · '+guide.targets.join(', ');
 }

 async function loadInvitations() {
  await invalidate('app:invitations');
 }
</script>

<section class="settings-section" aria-labelledby="reviews-heading">
 <h1 id="reviews-heading">Review guides</h1>
 <p class="section-lead">Manage links shared through Request review. Revoking a guide also removes access to its uploaded files through that link.</p>
 <FormMessages error={$action.error} notice={$action.notice} />
 {#if invitations.length}
  <div class="settings-list">
   {#each invitations as invite (invite._id)}
    {@const expired = invite.expiresAt && Date.parse(invite.expiresAt) <= now}
    <div class="settings-list-row">
     <div class="settings-list-meta">
      <b>{projectName(projects, invite.projectId)}</b>
      <p style="overflow-wrap:anywhere">{summary(invite)}</p>
      <p>{invite.rules.join(', ')}</p>
      <small>{invite.revokedAt ? 'Revoked' : invite.expiresAt ? (expired ? 'Expired ' : 'Expires ') + formatDate(invite.expiresAt) : 'Until revoked'}</small>
     </div>
     {#if !invite.revokedAt && !expired}
      <button
       type="button"
       class="secondary"
       disabled={$action.busy}
       onclick={async () => {
        if (!await ask({
         title: 'Revoke review guide?',
         message: `Revoke access for ${invite.rules.join(', ')} to ${projectName(projects, invite.projectId)}? ${summary(invite)}. This link will stop working, including access to uploaded files.`,
         label: 'Revoke guide'
        })) return;
        await action.run(async () => {
         await api('invitations/' + invite._id, 'DELETE', {});
         await loadInvitations();
        });
       }}
      >Revoke guide</button>
     {/if}
    </div>
   {/each}
  </div>
 {:else}
  <p class="sub-lead">No review guides yet.</p>
 {/if}
</section>
