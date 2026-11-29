<script lang="ts">
 import '$lib/app/settings.css';
 import { page } from '$app/stores';
 import UserAvatar from '$lib/UserAvatar.svelte';

 export let data;
 $: user = data.user;
 $: displayName = user.name || user.username || user.email;
 $: pathname = $page.url.pathname;
</script>

<div class="settings-layout">
 <div class="settings-rail">
  <div class="rail-identity">
   <UserAvatar {user} size={32} shape="rounded" />
   <div class="rail-user">
    <b>{displayName}</b>
    <small>{user.email}</small>
   </div>
  </div>

  <nav class="settings-nav" aria-label="Settings navigation">
   <div class="nav-group">
    <span class="nav-group-label">Profile settings</span>
    <a
     href="/settings/profile"
     class:active={pathname === '/settings/profile'}
     aria-current={pathname === '/settings/profile' ? 'page' : undefined}
    >
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M5 20a7 7 0 0 1 14 0" />
     </svg>
     <span>Profile</span>
    </a>
    <a
     href="/settings/appearance"
     class:active={pathname === '/settings/appearance'}
     aria-current={pathname === '/settings/appearance' ? 'page' : undefined}
    >
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41" />
     </svg>
     <span>Appearance</span>
    </a>
   </div>

   <div class="nav-group">
    <span class="nav-group-label">Account settings</span>
    <a
     href="/settings/white-labeling"
     class:active={pathname === '/settings/white-labeling'}
     aria-current={pathname === '/settings/white-labeling' ? 'page' : undefined}
    >
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 3a9 9 0 1 0 9 9c0-.7-.5-1.2-1.2-1.2h-2.1a2.2 2.2 0 0 1-2.2-2.2c0-.5.2-1 .5-1.4A9 9 0 0 0 12 3Z" />
      <circle cx="8.5" cy="10.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="7.5" r="1" fill="currentColor" stroke="none" />
      <circle cx="7.5" cy="14.5" r="1" fill="currentColor" stroke="none" />
     </svg>
     <span>White-labeling</span>
    </a>
    <a
     href="/settings/api-access"
     class:active={pathname === '/settings/api-access'}
     aria-current={pathname === '/settings/api-access' ? 'page' : undefined}
    >
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="7.5" cy="15.5" r="4.5" />
      <path d="m11 12 9-9m-3 3 2.5 2.5M14.5 8.5 17 11" />
     </svg>
     <span>API access</span>
    </a>
   </div>

   <div class="nav-group">
    <span class="nav-group-label">Browser devices</span>
    <a
     href="/settings/devices"
     class:active={pathname === '/settings/devices'}
     aria-current={pathname === '/settings/devices' ? 'page' : undefined}
    >
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8m-4-4v4" />
     </svg>
     <span>Extension &amp; devices</span>
    </a>
    <a
     href="/settings/invitations"
     class:active={pathname === '/settings/invitations'}
     aria-current={pathname === '/settings/invitations' ? 'page' : undefined}
    >
     <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
     </svg>
     <span>Invitations</span>
    </a>
   </div>
  </nav>
 </div>

 <div class="settings-main">
  <slot />
 </div>
</div>

<style>
 .settings-layout {
  display: grid;
  grid-template-columns: 232px minmax(0, 1fr);
  gap: 56px;
  align-items: start;
 }

 .settings-rail {
  position: sticky;
  top: 96px;
  min-width: 0;
 }

 .rail-identity {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 2px 10px 18px;
 }

 .rail-user {
  min-width: 0;
  flex: 1;
 }

 .rail-user b {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: var(--fn-ink);
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
 }

 .rail-user small {
  display: block;
  font-size: 12px;
  color: var(--fn-muted);
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
 }

 .settings-nav {
  display: flex;
  flex-direction: column;
  gap: 18px;
 }

 .nav-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
 }

 .nav-group-label {
  padding: 0 12px 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--fn-muted);
 }

 .settings-nav a {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 8px;
  color: var(--fn-body);
  font-size: 14px;
  font-weight: 500;
  text-decoration: none;
  transition: background-color 0.14s ease, color 0.14s ease;
 }

 .settings-nav a svg {
  flex-shrink: 0;
  color: var(--fn-muted);
 }

 .settings-nav a:hover {
  background: var(--fn-soft);
  color: var(--fn-ink);
 }

 .settings-nav a:hover svg {
  color: var(--fn-ink);
 }

 .settings-nav a.active {
  background: var(--fn-soft);
  color: var(--fn-ink);
  font-weight: 600;
 }

 .settings-nav a.active svg {
  color: var(--fn-accent-ink);
 }

 .settings-nav a.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 7px;
  bottom: 7px;
  width: 3px;
  border-radius: 999px;
  background: var(--fn-accent);
 }

 .settings-main {
  min-width: 0;
 }

 @media (max-width: 820px) {
  .settings-layout {
   grid-template-columns: minmax(0, 1fr);
   gap: 32px;
  }

  .settings-rail {
   position: static;
   padding-bottom: 16px;
   border-bottom: 1px solid var(--fn-border);
  }

  .settings-nav {
   gap: 12px;
  }

  .nav-group {
   flex-direction: row;
   flex-wrap: wrap;
   align-items: center;
   gap: 6px;
  }

  .nav-group-label {
   width: 100%;
   padding: 0 2px 2px;
  }

  .settings-nav a.active::before {
   left: 10px;
   right: 10px;
   top: auto;
   bottom: 0;
   width: auto;
   height: 2px;
  }
 }
</style>
