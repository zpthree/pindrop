<script lang="ts">
 import { goto } from '$app/navigation';
 import UserAvatar from '#lib/UserAvatar.svelte';
 import FormMessages from './FormMessages.svelte';
 import StatusBadge from './StatusBadge.svelte';
 import { issuesUrl } from './api.ts';
 import { assigneeIds, formatDate, formatDueDate, pendingApproverIds } from './feedback.ts';

 type Item = Record<string, any>;

 export let items: Item[] = [];
 export let totalCount = 0;
 export let filtered = false;
 export let proofResolved = false;
 export let person: (id: string) => string;
 export let userById: (id: string) => Item | null;
 export let targetLabel: (issue: Item) => string;
 export let disabled = false;
 export let error = '';
 export let readOnly = false;
 export let onToggle: (issueId: string, done: boolean) => void | Promise<void>;
 export let onAdd: () => void;
 export let onClearFilter: (() => void) | undefined = undefined;

 let filter: 'open' | 'all' = 'open';

 $: openItems = items.filter((item) => item.status !== 'resolved');
 $: doneItems = items.filter((item) => item.status === 'resolved');
 $: doneCount = doneItems.length;
 $: visibleItems = filter === 'open' ? openItems : [...openItems, ...doneItems];
 $: progress = items.length ? Math.round((doneCount / items.length) * 100) : 0;

 function openRow(event: MouseEvent, id: string) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (window.getSelection()?.toString()) return;
  if ((event.target as HTMLElement | null)?.closest('a,button')) return;
  void goto(issuesUrl(id));
 }
</script>

<section class="linked-issues" aria-labelledby="linked-issues-heading">
 <div class="li-header">
  <div class="li-title-wrap">
   <h2 class="li-title" id="linked-issues-heading">Issues</h2>
   {#if items.length}
    <span class="li-badge">
     {#if openItems.length}
      {openItems.length} open{#if doneCount} · {doneCount} done{/if}
     {:else}
      All {items.length} done
     {/if}
    </span>
   {/if}
   {#if !readOnly}
    <button
     type="button"
     class="li-add"
     disabled={disabled || proofResolved}
     title={proofResolved ? 'Reopen this proof before adding issues' : undefined}
     onclick={onAdd}
    >+ Add issue</button>
   {/if}
   {#if filtered}
    <span class="li-filter-note">
     Showing {items.length} of {totalCount}
     {#if onClearFilter}
      <button type="button" class="li-clear-filter" onclick={onClearFilter}>Clear filter</button>
     {/if}
    </span>
   {/if}
  </div>
  {#if items.length}
   <div class="li-header-actions">
    <div class="li-filters" role="group" aria-label="Filter issues">
     <button
      type="button"
      aria-pressed={filter === 'open'}
      onclick={() => (filter = 'open')}
     >
      Open ({openItems.length})
     </button>
     <button
      type="button"
      aria-pressed={filter === 'all'}
      onclick={() => (filter = 'all')}
     >
      All ({items.length})
     </button>
    </div>
   </div>
  {/if}
 </div>

 {#if items.length}
  <div class="li-progress" aria-hidden="true">
   <div class="li-progress-fill" style:width={`${progress}%`}></div>
  </div>
 {/if}

 <FormMessages {error} />

 {#if visibleItems.length}
  <ul class="li-list">
   {#each visibleItems as issue (issue._id)}
    {@const isDone = issue.status === 'resolved'}
    {@const pendingApprovals = pendingApproverIds(issue).length}
    {@const checkBlockedReason = !isDone && pendingApprovals > 0
     ? 'Approval required before marking done'
     : isDone && proofResolved
      ? 'Reopen this proof before reopening issues'
      : ''}
    {@const assignees = assigneeIds(issue)}
    {@const participants = [...new Set([...(issue.reporterId ? [issue.reporterId] : []), ...assignees])]}
    {@const target = targetLabel(issue)}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions a11y_click_events_have_key_events -->
    <li class="li-row" class:done={isDone} onclick={(e) => openRow(e, issue._id)}>
     <button
      type="button"
      class="li-check"
      disabled={disabled || readOnly || Boolean(checkBlockedReason)}
      aria-pressed={isDone}
      aria-label={isDone ? `Reopen ${issue.title}` : `Mark ${issue.title} as done`}
      title={checkBlockedReason || (isDone ? 'Reopen issue' : 'Mark as done')}
      onclick={() => onToggle(issue._id, !isDone)}
     >
      {#if isDone}
       <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 8.5 6.5 12 13 4.5" />
       </svg>
      {/if}
     </button>
     <div class="li-body">
      <div class="li-top">
       <a class="li-link" href={issuesUrl(issue._id)}>{issue.title}</a>
       <StatusBadge status={issue.status} />
      </div>
      <div class="li-footer">
       <div class="li-meta">
        {#if target}
         <span class="li-target">{target}</span>
         <span>·</span>
        {/if}
        {#if issue.dueDate}
         <time datetime={issue.dueDate}>Due {formatDueDate(issue.dueDate)}</time>
         <span>·</span>
        {/if}
        <time datetime={issue.createdAt}>{formatDate(issue.createdAt)}</time>
       </div>
       {#if participants.length}
        <div class="li-avatars">
         {#each participants.slice(0, 4) as uid (uid)}
          {@const isReporter = uid === issue.reporterId}
          {@const isAssignee = assignees.includes(uid)}
          <span
           class="li-avatar-item"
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
  <p class="li-empty">All issues have been resolved.</p>
 {:else if filtered}
  <p class="li-empty">No issues for this page.</p>
 {:else}
  <p class="li-empty">No issues on this proof yet. Reviewers can comment, require changes, or approve directly below without creating an issue.</p>
 {/if}
</section>

<style>
 .linked-issues {
  padding: 16px;
  border-radius: 12px;
  background: var(--fn-surface);
  border: 1px dashed var(--fn-border);
 }

 .li-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
 }

 .li-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
 }

 .li-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0;
  color: var(--fn-ink);
 }

 .li-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--fn-soft);
  color: var(--fn-muted);
  font-size: 11px;
  font-weight: 700;
 }

 .li-filter-note {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--fn-muted);
 }

 .li-clear-filter {
  background: transparent;
  border: 0;
  padding: 2px 6px;
  border-radius: 4px;
  color: var(--fn-accent-ink);
  font-size: 12px;
  font-weight: 600;
 }

 .li-clear-filter:hover {
  background: var(--fn-soft);
  filter: none;
 }

 .li-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
 }

 .li-add {
  background: transparent;
  border: 0;
  padding: 4px 8px;
  border-radius: 6px;
  color: var(--fn-accent-ink);
  font-size: 13px;
  font-weight: 600;
 }

 .li-add:hover:not(:disabled) {
  background: var(--fn-soft);
  filter: none;
 }

 .li-add:disabled {
  cursor: default;
 }

 .li-filters {
  display: inline-flex;
  padding: 2px;
  border-radius: 8px;
  background: var(--fn-canvas);
  border: 1px solid var(--fn-border);
  gap: 2px;
 }

 .li-filters button {
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--fn-muted);
  font-size: 12px;
  font-weight: 600;
 }

 .li-filters button:hover {
  filter: none;
  color: var(--fn-ink);
 }

 .li-filters button[aria-pressed="true"] {
  background: var(--fn-surface);
  color: var(--fn-ink);
  box-shadow: 0 1px 2px rgb(0 0 0 / 12%);
 }

 .li-progress {
  height: 4px;
  border-radius: 999px;
  background: var(--fn-soft);
  overflow: hidden;
  margin-bottom: 12px;
 }

 .li-progress-fill {
  height: 100%;
  background: var(--fn-accent);
  border-radius: 999px;
  transition: width 180ms ease;
 }

 .li-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
 }

 .li-row {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  gap: 10px;
  align-items: start;
  padding: 10px 12px;
  border-radius: var(--fn-radius);
  border: 1px solid var(--fn-border);
  background: var(--fn-canvas);
  cursor: pointer;
 }

 .li-row:hover {
  border-color: var(--fn-muted);
 }

 .li-row.done {
  opacity: 0.65;
 }

 button.li-check {
  width: 18px;
  height: 18px;
  margin-top: 2px;
  padding: 0;
  border-radius: 5px;
  border: 1.5px solid var(--fn-muted);
  background: var(--fn-surface);
  color: var(--fn-surface);
  display: grid;
  place-items: center;
 }

 button.li-check:hover:not(:disabled) {
  border-color: var(--fn-ink);
  filter: none;
 }

 button.li-check[aria-pressed="true"] {
  background: var(--fn-ink);
  border-color: var(--fn-ink);
 }

 button.li-check:disabled {
  cursor: default;
 }

 .li-body {
  min-width: 0;
 }

 .li-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
 }

 .li-link {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--fn-ink);
  text-decoration: none;
  min-width: 0;
  overflow-wrap: anywhere;
 }

 .li-link:hover {
  color: var(--fn-accent-ink);
  text-decoration: underline;
 }

 .li-row.done .li-link {
  text-decoration: line-through;
  color: var(--fn-muted);
 }

 .li-footer {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
 }

 .li-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
  font-size: 11px;
  color: var(--fn-muted);
 }

 .li-target {
  max-width: 100%;
  overflow-wrap: anywhere;
 }

 .li-avatars {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
 }

 .li-avatar-item {
  display: inline-flex;
 }

 .li-empty {
  margin: 0;
  padding: 12px;
  border-radius: var(--fn-radius);
  background: var(--fn-canvas);
  font-size: 13px;
  color: var(--fn-muted);
  text-align: center;
 }
</style>
