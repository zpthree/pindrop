<script lang="ts">
 import { settingsGroups } from '#lib/app/navigation.ts';
 import '#lib/app/settings.css';
 import { page } from '$app/state';
 import { toStore } from 'svelte/store';
 import UserAvatar from '#lib/UserAvatar.svelte';

 const pageUrl = toStore(() => page.url);

 export let data;
 $: user = data.user;
 $: displayName = user.name || user.username || user.email;
 $: pathname = $pageUrl.pathname;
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
   {#each settingsGroups(user.role, data.siteOwner) as group}
    <div class="nav-group">
     <span class="nav-group-label">{group.title}</span>
     {#each group.pages as link}
      {@const active = pathname === link.href}
      <a href={link.href} class:active aria-current={active ? 'page' : undefined}>
       <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        {#if link.href === '/settings/profile'}
         <circle cx="12" cy="8" r="4" />
         <path d="M5 20a7 7 0 0 1 14 0" />
        {:else if link.href === '/settings/appearance'}
         <circle cx="12" cy="12" r="4" />
         <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41" />
        {:else if link.href === '/settings/organization'}
         <rect x="4" y="3" width="16" height="18" rx="2" />
         <path d="M9 7h1m4 0h1m-6 4h1m4 0h1m-6 10v-6h6v6" />
        {:else if link.href === '/settings/organization/members'}
         <circle cx="9" cy="8" r="4" />
         <path d="M2 21a7 7 0 0 1 14 0m0-17a4 4 0 0 1 0 8m2 3a6 6 0 0 1 4 6" />
        {:else if link.href === '/settings/white-labeling'}
         <path d="M12 3a9 9 0 1 0 9 9c0-.7-.5-1.2-1.2-1.2h-2.1a2.2 2.2 0 0 1-2.2-2.2c0-.5.2-1 .5-1.4A9 9 0 0 0 12 3Z" />
         <circle cx="8.5" cy="10.5" r="1" fill="currentColor" stroke="none" />
         <circle cx="12" cy="7.5" r="1" fill="currentColor" stroke="none" />
         <circle cx="7.5" cy="14.5" r="1" fill="currentColor" stroke="none" />
        {:else if link.href === '/settings/email-notifications'}
         <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
         <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        {:else if link.href === '/settings/api-access'}
         <circle cx="7.5" cy="15.5" r="4.5" />
         <path d="m11 12 9-9m-3 3 2.5 2.5M14.5 8.5 17 11" />
        {:else if link.href === '/settings/mcp-access'}
         <path d="M9 3v5m6-5v5M5 8h14M6 8v4a6 6 0 0 0 12 0V8m-6 10v3" />
        {:else if link.href === '/settings/access-requests'}
         <circle cx="8" cy="8" r="4" />
         <path d="M1 21a7 7 0 0 1 14 0m-1-10 3 3 6-7" />
        {:else if link.href === '/settings/reviews'}
         <rect x="3" y="5" width="18" height="14" rx="2" />
         <path d="m3 7 9 6 9-6" />
        {/if}
       </svg>
       <span>{link.label ?? link.title}</span>
      </a>
     {/each}
    </div>
   {/each}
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
