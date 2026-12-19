<script lang="ts">
 import { onDestroy } from 'svelte';
 import {
  COMMENT_REACTIONS,
  formatReactionTooltip,
  reactionUserIds,
  type CommentReactionKey,
  type CommentReactions
 } from './reactions';

 export let reactions: CommentReactions | undefined = undefined;
 export let currentUserId = '';
 export let person: (id: string) => string = () => 'Someone';
 export let disabled = false;
 export let compact = false;
 export let inline = false;
 export let stacked = false;
 export let onToggle: (reaction: CommentReactionKey, active: boolean) => void | Promise<void>;

 let animatingKey = '';
 let animTimer: ReturnType<typeof setTimeout> | undefined;

 function handleClick(key: CommentReactionKey, nextActive: boolean) {
  if (disabled) return;
  if (nextActive) {
   animatingKey = key;
   clearTimeout(animTimer);
   animTimer = setTimeout(() => {
    if (animatingKey === key) animatingKey = '';
   }, 260);
  }
  void onToggle(key, nextActive);
 }

 onDestroy(() => clearTimeout(animTimer));
</script>

<div class="comment-reactions" class:compact class:inline class:stacked role="group" aria-label="Comment reactions">
 {#each COMMENT_REACTIONS as item (item.key)}
  {@const users = reactionUserIds(reactions, item.key)}
  {@const count = users.length}
  {@const active = Boolean(currentUserId) && users.includes(currentUserId)}
  {@const tooltip = formatReactionTooltip(item.key, users, currentUserId, person)}
  <button
   type="button"
   class="reaction-btn"
   class:active
   class:has-count={count > 0}
   class:pop={animatingKey === item.key}
   {disabled}
   aria-pressed={active}
   aria-label={active
    ? `Remove ${item.label.toLowerCase()} (${count})`
    : count > 0
     ? `${item.label} (${count})`
     : item.label}
   title={tooltip}
   onclick={() => handleClick(item.key, !active)}
  >
   {#if item.key === 'thumbs_up'}
    {#if active}
     <svg
      class="reaction-icon"
      width={compact ? 13 : 14}
      height={compact ? 13 : 14}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
     >
      <rect x="2" y="10" width="4" height="12" rx="1.5" />
      <path d="M8 10.2c0-.4.16-.78.44-1.06l3.35-5.86A2.2 2.2 0 0 1 15.6 5.2L14.5 9.5h5.2a2.3 2.3 0 0 1 2.22 2.9l-2.1 7.6A2.5 2.5 0 0 1 17.4 22H9.5A1.5 1.5 0 0 1 8 20.5V10.2Z" />
     </svg>
    {:else}
     <svg
      class="reaction-icon"
      width={compact ? 13 : 14}
      height={compact ? 13 : 14}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
     >
      <path d="M7 10v12" />
      <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z" />
     </svg>
    {/if}
   {/if}
   {#if count > 0}
    <span class="reaction-count">{count}</span>
   {/if}
  </button>
 {/each}
</div>

<style>
 .comment-reactions {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin: 0;
  line-height: 1;
  vertical-align: middle;
 }

 .comment-reactions.stacked {
  display: flex;
  gap: 6px;
  margin-top: 6px;
 }

 .comment-reactions.stacked.compact {
  margin-top: 5px;
  gap: 4px;
 }

 .reaction-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 24px;
  height: 24px;
  margin: 0;
  padding: 0;
  border-radius: var(--fn-radius);
  border: 1px solid transparent;
  background: transparent;
  color: var(--fn-body);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease, opacity 120ms ease;
 }

 .stacked .reaction-btn {
  min-width: 28px;
  height: 26px;
  padding: 0 7px;
  border-radius: 999px;
  color: var(--fn-muted);
 }

 .compact .reaction-btn {
  min-width: 22px;
  height: 22px;
  padding: 0;
  border-radius: 6px;
  color: var(--fn-muted);
  font-size: 11px;
 }

 .stacked.compact .reaction-btn {
  min-width: 24px;
  padding: 0 6px;
  border-radius: 999px;
 }

 .reaction-btn.has-count {
  padding: 0 7px;
  border-radius: 999px;
  border-color: var(--fn-border);
  background: var(--fn-surface);
  color: var(--fn-body);
 }

 .stacked .reaction-btn.has-count {
  padding: 0 9px;
 }

 .compact .reaction-btn.has-count {
  padding: 0 6px;
 }

 .reaction-btn:hover:not(:disabled) {
  background: var(--fn-soft);
  border-color: transparent;
  color: var(--fn-accent-ink);
  filter: none;
 }

 .reaction-btn.has-count:hover:not(:disabled) {
  border-color: var(--fn-border);
  color: var(--fn-ink);
 }

 .reaction-btn.active {
  border-color: color-mix(in srgb, var(--fn-accent) 34%, var(--fn-border));
  background: color-mix(in srgb, var(--fn-accent) 10%, var(--fn-surface));
  color: var(--fn-accent-ink);
  font-weight: 600;
 }

 .reaction-btn.active:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--fn-accent) 48%, var(--fn-border));
  background: color-mix(in srgb, var(--fn-accent) 15%, var(--fn-surface));
  color: var(--fn-accent-ink);
 }

 .reaction-btn:focus-visible {
  outline: 2px solid var(--fn-focus);
  outline-offset: 2px;
 }

 .reaction-btn:disabled {
  opacity: 0.6;
  cursor: default;
 }

 .reaction-icon {
  flex: none;
  display: block;
 }

 .reaction-btn.pop .reaction-icon {
  animation: reaction-pop 240ms cubic-bezier(0.22, 1, 0.36, 1);
 }

 .reaction-count {
  font-variant-numeric: tabular-nums;
 }

 @keyframes reaction-pop {
  0% { transform: scale(1); }
  40% { transform: scale(1.26); }
  100% { transform: scale(1); }
 }

 @media (prefers-reduced-motion: reduce) {
  .reaction-btn.pop .reaction-icon {
   animation: none;
  }
 }
</style>
