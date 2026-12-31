<script lang="ts">
 import { settingsGroups } from '#lib/app/navigation.ts';
 import { onMount } from 'svelte';
 import { page } from '$app/state';
 import { toStore } from 'svelte/store';
 import { afterNavigate, goto } from '$app/navigation';
 import { api } from '#lib/app/api.ts';
 import StorageIndicator from '#lib/app/StorageIndicator.svelte';
 import type { StorageUsage } from '#lib/billing.ts';
 import UserAvatar from '#lib/UserAvatar.svelte';

 const pageUrl = toStore(() => page.url);

 export let user: {
  _id?: string;
  name?: string;
  email: string;
  role?: string;
  username?: string;
  avatarUrl?: string | null;
  avatarColor?: string | null;
 };
 export let active = false;
 export let siteOwner = false;
 export let showBilling = false;

 const menuId = 'nav-profile-menu';
 let trigger: HTMLButtonElement;
 let panel: HTMLDivElement;
 let expanded = false;
 let busy = false;
 let storage: StorageUsage | null | undefined;
 let storageRequest = 0;

 async function loadStorage(request: number) {
  storage = undefined;
  try {
   const usage = await api('storage');
   if (request === storageRequest) storage = usage;
  } catch {
   if (request === storageRequest) storage = null;
  }
 }
 let error = '';

 $: displayName = user.name || user.email;
 $: pathname = $pageUrl.pathname;

 function position() {
  if (!panel?.matches(':popover-open') || !trigger) return;
  const anchor = trigger.getBoundingClientRect();
  const gap = 8;
  const margin = 12;
  panel.style.maxHeight = Math.max(120, window.innerHeight - margin * 2) + 'px';
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  panel.style.left = Math.max(margin, Math.min(anchor.right - width, window.innerWidth - width - margin)) + 'px';
  const top = anchor.bottom + gap + height <= window.innerHeight - margin ? anchor.bottom + gap : anchor.top - gap - height;
  panel.style.top = Math.max(margin, Math.min(top, window.innerHeight - height - margin)) + 'px';
 }

 function items() {
  return [...panel.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];
 }

 function closeMenu(returnFocus = false) {
  if (panel?.matches(':popover-open')) {
   panel.hidePopover();
  }
  if (returnFocus) trigger?.focus();
 }

 function onTriggerKeydown(event: KeyboardEvent) {
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
  event.preventDefault();
  panel.showPopover();
  position();
  const options = items();
  (event.key === 'ArrowUp' ? options.at(-1) : options[0])?.focus();
 }

 function onPanelKeydown(event: KeyboardEvent) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const options = items();
  if (!options.length) return;
  const index = options.indexOf(document.activeElement as HTMLElement);
  const next =
   event.key === 'Home'
    ? 0
    : event.key === 'End'
     ? options.length - 1
     : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
  options[next]?.focus();
 }

 async function logout() {
  error = '';
  busy = true;
  try {
   await api('auth/logout', 'POST', {});
   closeMenu();
   await goto('/login', { refreshAll: true });
  } catch (e) {
   error = (e as Error).message || 'Could not log out.';
  } finally {
   busy = false;
  }
 }

 afterNavigate(() => {
  closeMenu();
 });

 onMount(() => {
  const resize = new ResizeObserver(position);
  resize.observe(panel);
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, true);
  return () => {
   resize.disconnect();
   window.removeEventListener('resize', position);
   window.removeEventListener('scroll', position, true);
  };
 });
</script>

<button
 bind:this={trigger}
 type="button"
 class="profile-trigger"
 class:active
 popovertarget={menuId}
 aria-label={`Profile menu for ${displayName}`}
 aria-haspopup="menu"
 aria-expanded={expanded}
 title={displayName}
 onkeydown={onTriggerKeydown}
>
 <UserAvatar {user} size={34} />
</button>

<div
 bind:this={panel}
 id={menuId}
 popover="auto"
 class="profile-popover"
 role="menu"
 aria-label="Profile and settings"
 tabindex="-1"
 onkeydown={onPanelKeydown}
 ontoggle={() => {
  storageRequest++;
  expanded = panel.matches(':popover-open');
  if (expanded) {
   error = '';
   void loadStorage(storageRequest);
   position();
  }
 }}
 onclick={(event) => {
  const target = (event.target as HTMLElement).closest('a[role="menuitem"]');
  if (target) closeMenu();
 }}
>
 <div class="profile-header">
  <UserAvatar {user} size={34} />
  <div class="profile-header-meta">
   <b>{displayName}</b>
   {#if user.name}<small>{user.email}</small>{/if}
   <small class="profile-role">{user.role === 'admin' ? 'Administrator' : 'Member'}</small>
  </div>
 </div>

 <a class="usage" href="/storage" role="menuitem" aria-current={pathname === '/storage' ? 'page' : undefined}>
  {#if !expanded || storage === undefined}
   Checking storage…
  {:else if storage}
   <StorageIndicator {storage} compact />
  {:else}
   View storage
  {/if}
 </a>

 <hr />

 <div class="profile-group">
  {#each settingsGroups(user.role, siteOwner) as group}
   {@const current = group.pages.some(page => pathname === page.href)}
   <a
    href={group.pages[0].href}
    role="menuitem"
    class="profile-item"
    class:current
    aria-current={current ? 'page' : undefined}
   >
    <span>{group.title}</span>
   </a>
  {/each}
  {#if showBilling}
   <a href="/billing" role="menuitem" class="profile-item">Billing</a>
  {/if}
 </div>

 <hr />

 <div class="profile-group">
  <a
   href="/changelog?ref=app"
   role="menuitem"
   class="profile-item"
   class:current={pathname === '/changelog'}
   aria-current={pathname === '/changelog' ? 'page' : undefined}
  >
   <span>Changelog</span>
  </a>
 </div>

 <hr />

 <div class="profile-group">
  <button
   type="button"
   role="menuitem"
   class="profile-item logout-item"
   disabled={busy}
   onclick={logout}
  >
   <span>{busy ? 'Logging out…' : 'Log out'}</span>
  </button>
 </div>

 {#if error}
  <p class="profile-error" role="alert">{error}</p>
 {/if}
</div>

<style>
 .profile-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border-radius: 50%;
  overflow: hidden;
  background: var(--fn-soft);
  color: var(--fn-ink);
  border: 1px solid var(--fn-border);
  font-weight: 700;
  font-size: 14px;
  line-height: 1;
  flex-shrink: 0;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
 }

 .profile-trigger:hover {
  filter: none;
  border-color: var(--fn-focus);
  color: var(--fn-accent-ink);
 }

 .profile-trigger.active,
 .profile-trigger[aria-expanded='true'] {
  border-color: var(--fn-accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--fn-accent) 22%, transparent);
  color: var(--fn-accent-ink);
 }

 .profile-trigger:focus-visible {
  outline: 2px solid var(--fn-focus);
  outline-offset: 2px;
 }

 .profile-popover {
  position: fixed;
  inset: auto;
  margin: 0;
  box-sizing: border-box;
  width: 248px;
  max-width: calc(100vw - 24px);
  padding: 6px;
  overflow: auto;
  border: 1px solid var(--fn-border);
  border-radius: var(--fn-radius);
  background: var(--fn-surface);
  color: var(--fn-ink);
  box-shadow: 0 12px 36px #0002;
  font: 14px/1.45 var(--fn-font-body);
 }

 .profile-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px 10px;
 }

 .profile-header-meta {
  min-width: 0;
  flex: 1;
 }

 .profile-header-meta b {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: var(--fn-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
 }

 .profile-header-meta small {
  display: block;
  font-size: 12px;
  color: var(--fn-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
 }

 .profile-role {
  margin-top: 2px;
  font-size: 11px !important;
 }

 .usage {display:block;padding:8px 10px;border-radius:7px;color:var(--fn-muted);font-size:12px;text-decoration:none}
 .usage:hover, .usage:focus-visible, .usage[aria-current] {background:var(--fn-soft)}
 hr {margin:4px 0}

 .profile-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
 }

 .profile-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  box-sizing: border-box;
  margin: 0;
  padding: 9px 10px;
  border: 0;
  border-radius: var(--fn-radius);
  background: transparent;
  color: var(--fn-ink);
  font: 500 13px/1.35 inherit;
  text-align: left;
  text-decoration: none;
  cursor: pointer;
 }

 .profile-item:hover,
 .profile-item:focus-visible {
  filter: none;
  background: var(--fn-soft);
  color: var(--fn-link);
 }

 .profile-item.current {
  background: var(--fn-soft);
  color: var(--fn-link);
  font-weight: 600;
 }

 .usage:focus-visible,
 .profile-item:focus-visible {
  outline: 2px solid var(--fn-focus);
  outline-offset: -2px;
 }

 .logout-item {
  color: var(--fn-body);
 }

 .logout-item:hover,
 .logout-item:focus-visible {
  color: var(--fn-error-ink);
  background: var(--fn-error-bg);
 }

 .profile-error {
  margin: 6px 6px 2px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--fn-error-bg);
  color: var(--fn-error-ink);
  font-size: 12px;
 }
</style>
