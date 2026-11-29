<script lang="ts">
 export let unreadCount = 0;
 export let active = false;

 $: badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount);
 $: label = unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications';
</script>

<a
 href="/notifications"
 class="notifications-bell"
 class:active
 aria-label={label}
 aria-current={active ? 'page' : undefined}
 title={label}
>
 <svg
  width="18"
  height="18"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.9"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
 >
  <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
 </svg>
 {#if unreadCount > 0}
  <span class="notifications-badge" aria-hidden="true">{badgeLabel}</span>
 {/if}
</a>

<style>
 .notifications-bell {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border-radius: 50%;
  background: var(--fn-soft);
  color: var(--fn-ink);
  border: 1px solid var(--fn-border);
  text-decoration: none;
  flex-shrink: 0;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, color 0.15s ease, background-color 0.15s ease;
 }

 .notifications-bell:hover {
  border-color: var(--fn-focus);
  color: var(--fn-accent-ink);
 }

 .notifications-bell.active {
  border-color: var(--fn-accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--fn-accent) 22%, transparent);
  color: var(--fn-accent-ink);
 }

 .notifications-bell:focus-visible {
  outline: 2px solid var(--fn-focus);
  outline-offset: 2px;
 }

 .notifications-badge {
  position: absolute;
  top: -4px;
  right: -4px;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--fn-accent);
  color: var(--fn-accent-contrast, #ffffff);
  border: 2px solid var(--fn-surface);
  font-size: 10px;
  font-weight: 700;
  line-height: 14px;
  text-align: center;
  box-sizing: border-box;
  pointer-events: none;
 }
</style>
