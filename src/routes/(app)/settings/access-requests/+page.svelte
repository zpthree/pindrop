<script lang="ts">
 import { invalidate } from '$app/navigation';
 import { api } from '#lib/app/api.ts';
 import { createFormAction } from '#lib/app/action.ts';
 import { useConfirmation } from '#lib/app/ConfirmationDialog.svelte';
 import { formatDate } from '#lib/app/feedback.ts';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import Pagination from '#lib/app/Pagination.svelte';
 import type { PageData } from './$types';

 export let data: PageData;
 const action = createFormAction();
 const ask = useConfirmation();

 async function decide(request: PageData['requests'][number], decision: 'approve' | 'decline' | 'revoke') {
  const { email, _id } = request;
  const label = { approve: 'Approve', decline: 'Decline', revoke: 'Revoke' }[decision];
  const message = decision === 'approve'
   ? `We’ll email ${email}. After verifying this address, they can create one organization and invite teammates. Your workspace stays private.`
   : `Remove ${email} from this list? They can submit a new request later. No email will be sent.`;
  if (!await ask({ title: label + (decision === 'revoke' ? ' approval?' : ' request?'), message, label })) return;
  await action.run(async () => {
   const result = await api('access-requests/' + _id, 'PATCH', { decision });
   await invalidate('app:access-requests');
   if (decision === 'approve') return result.delivered
    ? 'Approval sent to ' + email + '.'
    : 'Approved, but email delivery failed. Ask ' + email + ' to sign in directly.';
   return decision === 'decline' ? 'Request declined.' : 'Approval revoked.';
  });
 }
</script>

<section class="settings-section">
 <div class="section-head">
  <h1>Access requests</h1>
  <button class="secondary" disabled={$action.busy} onclick={() => invalidate('app:access-requests')}>Refresh</button>
 </div>
 {#if data.signup}
  <p class="section-lead">New teams can subscribe directly. They no longer need your approval.</p>
 {:else}
  <p class="section-lead">Only you can approve new organizations. Each address must be verified at sign-in. Unused approvals can be revoked here.</p>
 {/if}
 <p class="usage"><strong>{data.organizations}</strong> {data.organizations === 1 ? 'organization' : 'organizations'} · <strong>{data.members}</strong> {data.members === 1 ? 'member' : 'members'} across the site</p>
 <FormMessages error={$action.error} notice={$action.notice} />
 {#if !data.signup && data.requests.length}
  <div class="settings-list">
   {#each data.requests as request (request._id)}
    <div class="settings-list-row">
     <div class="settings-list-meta">
      <strong>{request.email}</strong>
      <p>{request.approvedAt ? 'Approved ' + formatDate(request.approvedAt) + ' · Awaiting setup' : 'Requested ' + formatDate(request.requestedAt)}</p>
     </div>
     <div class="actions">
      {#if request.approvedAt}
       <button class="secondary" disabled={$action.busy} onclick={() => decide(request, 'revoke')}>Revoke</button>
      {:else}
       <button class="secondary" disabled={$action.busy} onclick={() => decide(request, 'decline')}>Decline</button>
       <button disabled={$action.busy} onclick={() => decide(request, 'approve')}>Approve</button>
      {/if}
     </div>
    </div>
   {/each}
  </div>
  <Pagination label="Access requests" current={data.pageNumber} total={data.total} pageSize={data.limit} />
 {:else if !data.signup}
  <p class="muted">No pending requests or unused approvals.</p>
 {/if}
</section>

<style>
 .usage {margin:0 0 20px;font-size:14px}
 .settings-list-row {flex-wrap:wrap}
 .settings-list-meta p {font-size:13px;color:var(--fn-muted)}
 .actions {display:flex;gap:8px;flex-wrap:wrap}
 .actions button {padding:7px 12px}
</style>
