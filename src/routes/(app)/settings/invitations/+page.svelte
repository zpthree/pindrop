<script lang="ts">
 import { searchSelect } from '$lib/search-select';
 import { invalidate } from '$app/navigation';
 import { api } from '$lib/app/api';

 export let data;
 $: ({ user, projects, invitations } = data);

 let pairProject = '', accessRules = '', accessHours = 24;
 let inviteUrl = '', inviteExpiry = '', notice = '', error = '', busy = false;

 const projectName = (id: string) => projects.find((p: Record<string, any>) => p._id === id)?.name || 'Project';
 const formatDate = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

 async function act(fn: () => Promise<void>) {
  error = '';
  busy = true;
  try { await fn(); } catch (e) { error = (e as Error).message; } finally { busy = false; }
 }

 async function loadInvitations() {
  await invalidate('app:invitations');
 }
</script>

<section id="invitations" class="settings-section" aria-labelledby="invitations-heading">
 <h1 id="invitations-heading">Invitations</h1>

 {#if user.role === 'admin'}
  <p class="section-lead">Invite people to leave feedback on a project with a time-limited link and extension setup instructions.</p>

  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if notice}<p class="notice" role="status">{notice}</p>{/if}

  <div class="subsection first" aria-labelledby="invite-people-heading">
   <h2 id="invite-people-heading">Invite people</h2>
   <p class="sub-lead">Create a link with setup instructions. Only approved emails can request a sign-in code.</p>

   <form
    class="settings-form"
    onsubmit={(e) => {
     e.preventDefault();
     act(async () => {
      notice = '';
      const result = await api('invitations', 'POST', {
       projectId: pairProject,
       hours: accessHours,
       rules: accessRules.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean)
      });
      inviteUrl = result.url;
      inviteExpiry = result.expiresAt;
      await loadInvitations();
     });
    }}
   >
    <label>
     <span>Project</span>
     <select use:searchSelect={pairProject} bind:value={pairProject} required>
      <option value="">Choose project</option>
      {#each projects as p}<option value={p._id}>{p.name}</option>{/each}
     </select>
    </label>

    <label>
     <span>Approved emails or domains</span>
     <textarea bind:value={accessRules} required placeholder={'alex@example.com\nexample.org'}></textarea>
    </label>
    <small class="field-hint">One per line. Domains include all addresses at that exact domain.</small>

    <label>
     <span>Invitation and access duration</span>
     <select use:searchSelect={accessHours} bind:value={accessHours}>
      <option value={1}>1 hour</option>
      <option value={24}>24 hours</option>
      <option value={72}>3 days</option>
      <option value={168}>7 days</option>
     </select>
    </label>
    <small class="field-hint">The clock starts when you create the link. Codes and browser access end at the same time.</small>

    <div class="form-actions">
     <button disabled={busy}>Create invitation link</button>
    </div>
   </form>

   {#if inviteUrl}
    <div class="result-box" role="region" aria-label="New invitation link">
     <label>
      <span>Share this link</span>
      <input readonly value={inviteUrl} />
     </label>
     <div class="result-actions">
      <button
       type="button"
       onclick={() => act(async () => {
        await navigator.clipboard.writeText(inviteUrl);
        notice = 'Invitation link copied.';
       })}
      >Copy link</button>
     </div>
     <small>Expires {formatDate(inviteExpiry)}. Save the link now; it is shown only once.</small>
    </div>
   {/if}
  </div>

  <div class="subsection" aria-labelledby="active-invitations-heading">
   <h2 id="active-invitations-heading">Active invitations</h2>
   {#if invitations.length}
    <div class="settings-list">
     {#each invitations as invite}
      <div class="settings-list-row">
       <div class="settings-list-meta">
        <b>{projectName(invite.projectId)}</b>
        <p>{invite.rules.join(', ')}</p>
        <small>{invite.revokedAt ? 'Revoked' : 'Expires ' + formatDate(invite.expiresAt)}</small>
       </div>
       {#if !invite.revokedAt}
        <button
         type="button"
         class="secondary"
         disabled={busy}
         onclick={() => act(async () => {
          await api('invitations/' + invite._id, 'DELETE', {});
          await loadInvitations();
         })}
        >Revoke access</button>
       {/if}
      </div>
     {/each}
    </div>
   {:else}
    <p class="sub-lead">No invitations yet. Create one above to invite external reviewers.</p>
   {/if}
  </div>
 {:else}
  <p class="section-lead">Ask a workspace administrator to create invitation links for external reviewers. You can connect your own browser on <a href="/settings/devices">Browser devices</a>.</p>
 {/if}
</section>
