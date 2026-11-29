<script lang="ts">
 import { DEFAULT_BRANDING } from '$lib/branding';
 import { invalidateAll } from '$app/navigation';
 import { api } from '$lib/app/api';
 import UserAvatar from '$lib/UserAvatar.svelte';

 export let data;
 $: user = data.user;
 $: branding = data.branding ?? DEFAULT_BRANDING;
 $: displayName = user.name || user.username || user.email;

 let busy = false, error = '', saved = '';
 let avatarBusy = false, avatarError = '', avatarSaved = '';
 let avatarInput: HTMLInputElement | undefined;
 let firstName = data.user.firstName || '', lastName = data.user.lastName || '', username = data.user.username || '';

 async function act(fn: () => Promise<void>) {
  error = '';
  busy = true;
  try { await fn(); } catch (e) { error = (e as Error).message; } finally { busy = false; }
 }

 async function saveProfile() {
  saved = '';
  await act(async () => {
   await api('me', 'PATCH', { firstName, lastName, username });
   await invalidateAll();
   saved = 'Profile saved.';
  });
 }

 async function avatarAct(fn: () => Promise<void>) {
  avatarError = '';
  avatarSaved = '';
  avatarBusy = true;
  try { await fn(); } catch (e) { avatarError = (e as Error).message; } finally { avatarBusy = false; }
 }

 async function uploadAvatar(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  await avatarAct(async () => {
   if (file.size > 2 * 1024 * 1024) {
    throw new Error('Profile picture must be 2 MB or smaller.');
   }
   const response = await fetch('/api/me/avatar', {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file
   });
   const result = await response.json();
   if (!response.ok) throw new Error(result.error || 'Could not upload profile picture.');
   await invalidateAll();
   avatarSaved = 'Profile picture updated.';
  });
  input.value = '';
 }

 async function removeAvatar() {
  await avatarAct(async () => {
   const response = await fetch('/api/me/avatar', { method: 'DELETE' });
   const result = await response.json();
   if (!response.ok) throw new Error(result.error || 'Could not remove profile picture.');
   await invalidateAll();
   avatarSaved = 'Profile picture removed.';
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
   <a class="profile-view-link" href={'/users/' + user._id}>View public profile</a>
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
     class="visually-hidden"
     disabled={avatarBusy}
     aria-label="Upload profile picture"
     onchange={uploadAvatar}
    />
    <button
     type="button"
     class="secondary"
     disabled={avatarBusy}
     onclick={() => avatarInput?.click()}
    >
     {avatarBusy ? 'Updating…' : user.avatarUrl ? 'Change picture' : 'Upload picture'}
    </button>
    {#if user.avatarUrl}
     <button
      type="button"
      class="secondary remove-avatar-btn"
      disabled={avatarBusy}
      onclick={removeAvatar}
     >
      Remove
     </button>
    {/if}
   </div>
   <small class="avatar-hint">PNG, JPEG, WebP, or GIF up to 2 MB.</small>
   {#if avatarError}<p class="error avatar-feedback" role="alert">{avatarError}</p>{/if}
   {#if avatarSaved}<span class="inline-status" role="status">{avatarSaved}</span>{/if}
  </div>
 </div>

 {#if error}<p class="error" role="alert">{error}</p>{/if}

 <form class="settings-form profile-form" onsubmit={(event) => { event.preventDefault(); saveProfile(); }}>
  <label>
   <span>Email</span>
   <input type="email" value={user.email} readonly class="readonly-input" />
  </label>

  <div class="field-row">
   <label>
    <span>First name</span>
    <input bind:value={firstName} autocomplete="given-name" maxlength="80" required />
   </label>
   <label>
    <span>Last name</span>
    <input bind:value={lastName} autocomplete="family-name" maxlength="80" required />
   </label>
  </div>

  <label>
   <span>Username</span>
   <input bind:value={username} autocomplete="username" minlength="3" maxlength="32" pattern={'[A-Za-z][A-Za-z0-9_]{2,31}'} required />
  </label>
  <small class="field-hint">Use 3–32 letters, numbers, or underscores, starting with a letter. Comments tag you as @{username}.</small>

  <div class="form-actions">
   <button disabled={busy}>{busy ? 'Saving…' : 'Update profile'}</button>
   {#if saved}<span class="inline-status" role="status">{saved}</span>{/if}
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

 .visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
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
