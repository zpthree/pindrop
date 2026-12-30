<script lang="ts">
 import { goto } from '$app/navigation';
 import UserAvatar from '#lib/UserAvatar.svelte';
 import FormMessages from './FormMessages.svelte';
 import StatusBadge from './StatusBadge.svelte';
 import { issuesUrl } from './api.ts';
 import { assigneeIds, formatDate, formatDueDate } from './feedback.ts';

 type Item = Record<string, any>;

 export let items: Item[] = [];
 export let totalCount = 0;
 export let loadedCount: number | undefined = undefined;
 export let openTotalCount: number | undefined = undefined;
 export let truncated = false;
 export let filtered = false;
 export let proofResolved = false;
 export let person: (id: string) => string;
 export let userById: (id: string) => Item | null;
 export let targetLabel: (issue: Item) => string;
 export let disabled = false;
 export let error = '';
 export let readOnly = false;
 export let onLink: (issueId: string) => void | Promise<void>;
 export let onClearFilter: (() => void) | undefined = undefined;

 let filter: 'open' | 'all' = 'open';

 $: openItems = items.filter((item) => item.status !== 'resolved');
 $: doneItems = items.filter((item) => item.status === 'resolved');
 $: displayTotal = filtered ? items.length : Math.max(totalCount, items.length);
 $: loadedTotal = loadedCount ?? items.length;
 $: displayOpen = filtered ? openItems.length : Math.max(openTotalCount ?? openItems.length, openItems.length);
 $: displayDone = Math.max(0, displayTotal - displayOpen);
 $: visibleItems = filter === 'open' ? openItems : [...openItems, ...doneItems];
 $: showResolvedNote = !readOnly && proofResolved && openItems.length > 0;

 function openRow(event: MouseEvent, id: string) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (window.getSelection()?.toString()) return;
  if ((event.target as HTMLElement | null)?.closest('a,button')) return;
  void goto(issuesUrl(id));
 }
</script>

<section class="related-issues" aria-labelledby="related-issues-heading">
 <div class="ri-header">
  <div class="ri-title-wrap">
   <h2 class="ri-title" id="related-issues-heading">Related issues</h2>
   {#if displayTotal}
    <span class="ri-badge">
     {#if displayOpen}
      {displayOpen} open{#if displayDone} · {displayDone} done{/if}
     {:else}
      All {displayTotal} done
     {/if}
    </span>
   {/if}
   {#if filtered}
    <span class="ri-filter-note">
     Showing {items.length} of {totalCount}
     {#if onClearFilter}
      <button type="button" class="ri-clear-filter" onclick={onClearFilter}>Clear filter</button>
     {/if}
    </span>
   {/if}
  </div>
  {#if displayTotal}
   <div class="ri-header-actions">
    <div class="ri-filters" role="group" aria-label="Filter related issues">
     <button
      type="button"
      aria-pressed={filter === 'open'}
      onclick={() => (filter = 'open')}
     >
      Open ({displayOpen})
     </button>
     <button
      type="button"
      aria-pressed={filter === 'all'}
      onclick={() => (filter = 'all')}
     >
      All ({displayTotal})
     </button>
    </div>
   </div>
  {/if}
 </div>

 <p class="ri-subtitle">Separate issues on URLs in this proof. They don’t block resolving this proof.</p>
 {#if showResolvedNote}
  <p class="ri-note" id="related-issues-resolved-note">Reopen this proof before linking open issues.</p>
 {/if}
 {#if truncated}
  <p class="ri-note">Showing the newest {loadedTotal} of {totalCount} related issues (open issues shown first).</p>
 {/if}

 <FormMessages {error} />

 {#if visibleItems.length}
  <ul class="ri-list">
   {#each visibleItems as issue (issue._id)}
    {@const isDone = issue.status === 'resolved'}
    {@const linkBlockedReason = !isDone && proofResolved ? 'Reopen this proof before linking an open issue' : ''}
    {@const assignees = assigneeIds(issue)}
    {@const participants = [...new Set([...(issue.reporterId ? [issue.reporterId] : []), ...assignees])]}
    {@const target = targetLabel(issue)}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions a11y_click_events_have_key_events -->
    <li class="ri-row" class:done={isDone} onclick={(e) => openRow(e, issue._id)}>
     <div class="ri-body">
      <div class="ri-top">
       <a class="ri-link" href={issuesUrl(issue._id)}>{issue.title}</a>
       <div class="ri-row-right">
        <StatusBadge status={issue.status} />
        {#if !readOnly}
         <button
          type="button"
          class="ri-attach"
          disabled={disabled || Boolean(linkBlockedReason)}
          aria-describedby={linkBlockedReason ? 'related-issues-resolved-note' : undefined}
          title={linkBlockedReason || 'Attach this issue to the proof'}
          onclick={() => onLink(issue._id)}
         >
          Link to proof
         </button>
        {/if}
       </div>
      </div>
      <div class="ri-footer">
       <div class="ri-meta">
        {#if target}
         <span class="ri-target">{target}</span>
         <span>·</span>
        {/if}
        {#if issue.dueDate}
         <time datetime={issue.dueDate}>Due {formatDueDate(issue.dueDate)}</time>
         <span>·</span>
        {/if}
        <time datetime={issue.createdAt}>{formatDate(issue.createdAt)}</time>
       </div>
       {#if participants.length}
        <div class="ri-avatars">
         {#each participants.slice(0, 4) as uid (uid)}
          {@const isReporter = uid === issue.reporterId}
          {@const isAssignee = assignees.includes(uid)}
          <span
           class="ri-avatar-item"
           title={isReporter && isAssignee
            ? `${person(uid)} (Reporter & assignee)`
            : isReporter
             ? `Reported by ${person(uid)}`
             : `Assigned to ${person(uid)}`}
          >
           <UserAvatar user={userById(uid)} size={20} />
          </span>
         {/each}
        </div>
       {/if}
      </div>
     </div>
    </li>
   {/each}
  </ul>
 {:else if items.length}
  <p class="ri-empty">All related issues have been resolved.</p>
 {:else if filtered}
  <p class="ri-empty">{truncated ? 'No matching related issues in the newest loaded results for this page.' : 'No related issues for this page.'}</p>
 {/if}
</section>

<style>
 .related-issues {
  padding: 16px;
  border-radius: 12px;
  background: var(--fn-surface);
  border: 1px dashed var(--fn-border);
 }

 .ri-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 6px;
 }

 .ri-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
 }

 .ri-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0;
  color: var(--fn-ink);
 }

 .ri-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--fn-soft);
  color: var(--fn-muted);
  font-size: 11px;
  font-weight: 700;
 }

 .ri-subtitle {
  margin: 0 0 12px;
  font-size: 12.5px;
  color: var(--fn-muted);
 }

 .ri-note {
  margin: -6px 0 12px;
  font-size: 12px;
  color: var(--fn-body);
 }

 .ri-filter-note {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--fn-muted);
 }

 .ri-clear-filter {
  background: transparent;
  border: 0;
  padding: 2px 6px;
  border-radius: 4px;
  color: var(--fn-accent-ink);
  font-size: 12px;
  font-weight: 600;
 }

 .ri-clear-filter:hover {
  background: var(--fn-soft);
  filter: none;
 }

 .ri-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
 }

 .ri-filters {
  display: inline-flex;
  padding: 2px;
  border-radius: 8px;
  background: var(--fn-canvas);
  border: 1px solid var(--fn-border);
  gap: 2px;
 }

 .ri-filters button {
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--fn-muted);
  font-size: 12px;
  font-weight: 600;
 }

 .ri-filters button:hover {
  filter: none;
  color: var(--fn-ink);
 }

 .ri-filters button[aria-pressed="true"] {
  background: var(--fn-surface);
  color: var(--fn-ink);
  box-shadow: 0 1px 2px rgb(0 0 0 / 12%);
 }

 .ri-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
 }

 .ri-row {
  padding: 10px 12px;
  border-radius: var(--fn-radius);
  border: 1px solid var(--fn-border);
  background: var(--fn-canvas);
  cursor: pointer;
 }

 .ri-row:hover {
  border-color: var(--fn-muted);
 }

 .ri-row.done {
  opacity: 0.65;
 }

 .ri-body {
  min-width: 0;
 }

 .ri-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
 }

 .ri-row-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
 }

 .ri-attach {
  background: transparent;
  border: 1px solid var(--fn-border);
  padding: 2px 8px;
  border-radius: 6px;
  color: var(--fn-accent-ink);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.5;
 }

 .ri-attach:hover:not(:disabled) {
  background: var(--fn-soft);
  border-color: var(--fn-muted);
  filter: none;
 }

 .ri-attach:disabled {
  cursor: default;
 }

 .ri-link {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--fn-ink);
  text-decoration: none;
  min-width: 0;
  overflow-wrap: anywhere;
 }

 .ri-link:hover {
  color: var(--fn-accent-ink);
  text-decoration: underline;
 }

 .ri-row.done .ri-link {
  text-decoration: line-through;
  color: var(--fn-muted);
 }

 .ri-footer {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
 }

 .ri-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
  font-size: 11px;
  color: var(--fn-muted);
 }

 .ri-target {
  max-width: 100%;
  overflow-wrap: anywhere;
 }

 .ri-avatars {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
 }

 .ri-avatar-item {
  display: inline-flex;
 }

 .ri-empty {
  margin: 0;
  padding: 12px;
  border-radius: var(--fn-radius);
  background: var(--fn-canvas);
  font-size: 13px;
  color: var(--fn-muted);
  text-align: center;
 }
</style>
