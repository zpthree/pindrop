<script lang="ts">
 import CommentMarkdown from '#lib/CommentMarkdown.svelte';
 import FormMessages from './FormMessages.svelte';
 import { formatDate } from './feedback.ts';

 type Item = Record<string, any>;

 export let items: Item[] = [];
 export let person: (id: string) => string;
 export let disabled = false;
 export let error = '';
 export let readOnly = false;
 export let onToggle: (commentId: string, done: boolean) => void | Promise<void>;
 export let onJump: (commentId: string) => void;

 let filter: 'open' | 'all' = 'open';

 $: openItems = items.filter((item) => !item.changeResolvedAt);
 $: doneCount = items.length - openItems.length;
 $: visibleItems = filter === 'open' ? openItems : items;
 $: progress = items.length ? Math.round((doneCount / items.length) * 100) : 0;
</script>

{#if items.length}
 <section class="requested-changes" aria-labelledby="requested-changes-heading">
  <div class="rc-header">
   <div class="rc-title-wrap">
    <h2 class="rc-title" id="requested-changes-heading">Requested changes</h2>
    <span class="rc-badge">
     {#if openItems.length}
      {openItems.length} open{#if doneCount} · {doneCount} done{/if}
     {:else}
      All {items.length} done
     {/if}
    </span>
   </div>
   <div class="rc-filters" role="group" aria-label="Filter requested changes">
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

  <div class="rc-progress" aria-hidden="true">
   <div class="rc-progress-fill" style:width={`${progress}%`}></div>
  </div>

  <FormMessages {error} />
  {#if visibleItems.length}
   <ul class="rc-list">
    {#each visibleItems as item (item._id)}
     {@const isDone = Boolean(item.changeResolvedAt)}
     <li class="rc-row" class:done={isDone}>
      <button
       type="button"
       class="rc-check"
       disabled={disabled || readOnly}
       aria-pressed={isDone}
       aria-label={isDone ? 'Reopen requested change' : 'Mark requested change as done'}
       title={isDone ? 'Reopen requested change' : 'Mark as done'}
       onclick={() => onToggle(item._id, !isDone)}
      >
       {#if isDone}
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
         <path d="M3 8.5 6.5 12 13 4.5" />
        </svg>
       {/if}
      </button>
      <div class="rc-body">
       <div class="rc-text">
        <CommentMarkdown linkImages={Boolean(item.unverifiedAuthor || item.apiSubmitted)} docId={'rc-' + item._id} body={item.body} mentions={item.mentions || []} />
       </div>
       <div class="rc-footer">
        <div class="rc-meta">
         <span>Requested by <strong>{person(item.authorId)}</strong></span>
         <span>·</span>
         <time datetime={item.createdAt}>{formatDate(item.createdAt)}</time>
         {#if isDone && item.changeResolvedBy}
          <span>·</span>
          <span>Marked done by <strong>{person(item.changeResolvedBy)}</strong></span>
         {/if}
        </div>
        <button
         type="button"
         class="secondary rc-jump"
         title="Show comment in thread"
         onclick={() => onJump(item._id)}
        >
         Show
        </button>
       </div>
      </div>
     </li>
    {/each}
   </ul>
  {:else}
   <p class="rc-empty">All requested changes have been addressed.</p>
  {/if}
 </section>
{/if}

<style>
 .requested-changes {
  padding: 16px;
  border-radius: 12px;
  background: var(--fn-surface);
  border: 1px dashed var(--fn-border);
 }

 .rc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
 }

 .rc-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
 }

 .rc-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0;
  color: var(--fn-ink);
 }

 .rc-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--fn-soft);
  color: var(--fn-muted);
  font-size: 11px;
  font-weight: 700;
 }

 .rc-filters {
  display: inline-flex;
  padding: 2px;
  border-radius: 8px;
  background: var(--fn-canvas);
  border: 1px solid var(--fn-border);
  gap: 2px;
 }

 .rc-filters button {
  padding: 4px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--fn-muted);
  font-size: 12px;
  font-weight: 600;
 }

 .rc-filters button:hover {
  filter: none;
  color: var(--fn-ink);
 }

 .rc-filters button[aria-pressed="true"] {
  background: var(--fn-surface);
  color: var(--fn-ink);
  box-shadow: 0 1px 2px rgb(0 0 0 / 12%);
 }

 .rc-progress {
  height: 4px;
  border-radius: 999px;
  background: var(--fn-soft);
  overflow: hidden;
  margin-bottom: 12px;
 }

 .rc-progress-fill {
  height: 100%;
  background: var(--fn-accent);
  border-radius: 999px;
  transition: width 180ms ease;
 }

 .rc-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
 }

 .rc-row {
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr);
  gap: 10px;
  align-items: start;
  padding: 10px 12px;
  border-radius: var(--fn-radius);
  border: 1px solid var(--fn-border);
  background: var(--fn-canvas);
 }

 .rc-row.done {
  opacity: 0.65;
 }

 button.rc-check {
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

 button.rc-check:hover:not(:disabled) {
  border-color: var(--fn-ink);
  filter: none;
 }

 button.rc-check[aria-pressed="true"] {
  background: var(--fn-ink);
  border-color: var(--fn-ink);
 }

 button.rc-check:disabled {
  cursor: default;
 }

 .rc-body {
  min-width: 0;
 }

 .rc-text {
  font-size: 13px;
  line-height: 1.45;
  color: var(--fn-ink);
 }

 .rc-row.done .rc-text {
  text-decoration: line-through;
  color: var(--fn-muted);
 }

 .rc-footer {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
 }

 .rc-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
  font-size: 11px;
  color: var(--fn-muted);
 }

 button.rc-jump {
  flex: none;
  padding: 4px 8px;
  font-size: 12px;
  white-space: nowrap;
 }

 button.rc-jump:hover:not(:disabled) {
  background: var(--fn-soft);
  color: var(--fn-ink);
  filter: none;
 }

 .rc-empty {
  margin: 0;
  padding: 12px;
  border-radius: var(--fn-radius);
  background: var(--fn-canvas);
  font-size: 13px;
  color: var(--fn-muted);
  text-align: center;
 }
</style>
