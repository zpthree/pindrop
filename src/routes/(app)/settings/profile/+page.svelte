<script lang="ts">
 import { createFormAction } from '#lib/app/action.ts';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import { DEFAULT_BRANDING } from '#lib/branding.ts';
 import { refreshAll } from '$app/navigation';
 import { api, updateImage } from '#lib/app/api.ts';
 import UserAvatar from '#lib/UserAvatar.svelte';

 export let data;
 $: user = data.user;
 $: branding = data.branding ?? DEFAULT_BRANDING;
 $: displayName = user.name || user.username || user.email;

 const profile = createFormAction();
 const avatar = createFormAction();
 let avatarInput: HTMLInputElement | undefined;
 let firstName = data.user.firstName || '', lastName = data.user.lastName || '', username = data.user.username || '';

 let synced = { firstName, lastName, username };
 $: syncProfile(data.user);

 function syncProfile(next: typeof data.user) {
  if (firstName === synced.firstName) firstName = next.firstName || '';
  if (lastName === synced.lastName) lastName = next.lastName || '';
  if (username === synced.username) username = next.username || '';
  synced = { firstName: next.firstName || '', lastName: next.lastName || '', username: next.username || '' };
 }

 async function saveProfile() {
  await profile.run(async () => {
   const { user: saved } = await api('me', 'PATCH', { firstName, lastName, username });
   firstName = saved.firstName;
   lastName = saved.lastName;
   username = saved.username;
   synced = { firstName, lastName, username };
   await refreshAll();
   return 'Profile saved.';
  });
 }

 async function uploadAvatar(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  await avatar.run(async () => {
   if (file.size > 2 * 1024 * 1024) {
    throw new Error('Profile picture must be 2 MB or smaller.');
   }
   await updateImage('me/avatar', 'profile picture', file);
   await refreshAll();
   return 'Profile picture updated.';
  });
  input.value = '';
 }

 async function removeAvatar() {
  await avatar.run(async () => {
   await updateImage('me/avatar', 'profile picture', null);
   await refreshAll();
   return 'Profile picture removed.';
  });
 }
</script>

<section id="profile" class="settings-section" aria-labelledby="profile-heading">
 <div class="section-head">
  <div>
   <h1 id="profile-heading">Profile</h1>
   <p class="section-lead">Update your profile info · Signed in to {branding.appName} as {user.role === 'admin' ? 'Administrator' : 'Member'}</p>
  </div>
  {#if user._id}
   <a class="profile-view-link" href={'/users/' + user._id}>View team profile</a>
  {/if}
 </div>

 <div class="avatar-editor" aria-label="Profile picture">
  <div class="avatar-preview-frame">
   <UserAvatar {user} size={72} alt={`${displayName} profile picture`} />
  </div>
  <div class="avatar-controls">
   <span class="avatar-label">Profile picture</span>
   <div class="avatar-buttons">
    <input
     bind:this={avatarInput}
     type="file"
     accept="image/png,image/jpeg,image/webp,image/gif"
     class="sr-only"
     disabled={$avatar.busy}
     aria-label="Upload profile picture"
     onchange={uploadAvatar}
    />
    <button
     type="button"
     class="secondary"
     disabled={$avatar.busy}
     onclick={() => avatarInput?.click()}
    >
     {$avatar.busy ? 'Updating…' : user.avatarUrl ? 'Change picture' : 'Upload picture'}
    </button>
    {#if user.avatarUrl}
     <button
      type="button"
      class="secondary remove-avatar-btn"
      disabled={$avatar.busy}
      onclick={removeAvatar}
     >
      Remove
     </button>
    {/if}
   </div>
   <small class="avatar-hint">PNG, JPEG, WebP, or GIF up to 2 MB.</small>
   {#if $avatar.error}<p class="error avatar-feedback" role="alert">{$avatar.error}</p>{/if}
   {#if $avatar.notice}<span class="inline-status" role="status">{$avatar.notice}</span>{/if}
  </div>
 </div>

 <FormMessages error={$profile.error} />

 <form class="settings-form profile-form" onsubmit={(event) => { event.preventDefault(); saveProfile(); }}>
  <label>
   <span>Email</span>
   <input type="email" value={user.email} readonly class="readonly-input" />
  </label>

  <div class="field-row">
   <label>
    <span>First name</span>
    <input disabled={$profile.busy} bind:value={firstName} autocomplete="given-name" maxlength="80" required />
   </label>
   <label>
    <span>Last name</span>
    <input disabled={$profile.busy} bind:value={lastName} autocomplete="family-name" maxlength="80" required />
   </label>
  </div>

  <label>
   <span>Username</span>
   <input disabled={$profile.busy} bind:value={username} autocomplete="username" minlength="3" maxlength="32" pattern={'[A-Za-z][A-Za-z0-9_]{2,31}'} required />
  </label>
  <small class="field-hint">Use 3–32 letters, numbers, or underscores, starting with a letter. Comments tag you as @{username}.</small>

  <div class="form-actions">
   <button disabled={$profile.busy}>{$profile.busy ? 'Saving…' : 'Update profile'}</button>
   {#if $profile.notice}<span class="inline-status" role="status">{$profile.notice}</span>{/if}
  </div>
 </form>
</section>

<style>
 .profile-view-link {
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  margin-top: 4px;
 }

 .avatar-editor {
  display: flex;
  align-items: center;
  gap: 20px;
  max-width: 480px;
  margin: 0 0 28px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--fn-border);
 }

 .avatar-preview-frame {
  display: inline-flex;
  padding: 2px;
  border-radius: 50%;
  border: 1px solid var(--fn-border);
  background: var(--fn-surface);
  flex-shrink: 0;
 }

 .avatar-controls {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
 }

 .avatar-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--fn-ink);
 }

 .avatar-buttons {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
 }

 .avatar-buttons button {
  padding: 7px 12px;
  font-size: 13px;
 }

 .remove-avatar-btn:hover {
  color: var(--fn-error-ink);
  border-color: var(--fn-error-ink);
 }

 .avatar-hint {
  line-height: 1.4;
 }

 .avatar-feedback {
  margin: 2px 0 0;
  padding: 8px 10px;
  font-size: 12px;
 }

 .profile-form {
  max-width: 480px;
 }

 .field-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
 }

 .readonly-input {
  background: var(--fn-canvas) !important;
  color: var(--fn-muted) !important;
 }

 @media (max-width: 640px) {
  .field-row {
   grid-template-columns: minmax(0, 1fr);
   gap: 0;
  }
 }
</style>
