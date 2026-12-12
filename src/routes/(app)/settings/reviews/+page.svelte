<script lang="ts">
 import { formatDate, projectName } from '#lib/app/feedback.ts';
 import { createFormAction } from '#lib/app/action.ts';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import { invalidate } from '$app/navigation';
 import { api } from '#lib/app/api.ts';

 export let data;
 $: ({ projects, invitations } = data);
 const action = createFormAction();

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
   {#each invitations as invite}
    <div class="settings-list-row">
     <div class="settings-list-meta">
      <b>{projectName(projects, invite.projectId)}</b>
      <p>{invite.rules.join(', ')}</p>
      <small>{invite.revokedAt ? 'Revoked' : 'Expires ' + formatDate(invite.expiresAt)}</small>
     </div>
     {#if !invite.revokedAt}
      <button
       type="button"
       class="secondary"
       disabled={$action.busy}
       onclick={() => action.run(async () => {
        await api('invitations/' + invite._id, 'DELETE', {});
        await loadInvitations();
       })}
      >Revoke guide</button>
     {/if}
    </div>
   {/each}
  </div>
 {:else}
  <p class="sub-lead">No review guides yet.</p>
 {/if}
</section>
