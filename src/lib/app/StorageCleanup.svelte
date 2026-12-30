<script lang="ts">
 import { invalidate } from '$app/navigation';
 import { onMount } from 'svelte';
 import { api, sessionChanges } from './api.ts';
 import { formatDate } from './feedback.ts';
 import { dismissBackdrop } from './dismiss-backdrop.ts';
 import { formatBytes } from '../billing.ts';
 import { searchSelect } from '../search-select.ts';
 import type { Row, Target } from '../server/storage-inventory.ts';
 import type { CleanupPreview } from '../server/storage-cleanup.ts';
 import FormMessages from './FormMessages.svelte';

 export let organizationId: string;
 export let billingOnly = false;
 const org: Target = { kind: 'organization', id: '' };
 const categories = ['issue','proof','project'] as const;
 let kind: typeof categories[number] = 'issue';
 let sort = 'size', direction = 'desc';
 $: ascending = direction === 'asc';
 $: orderLabel = sort === 'size' ? (ascending ? 'Smallest first' : 'Largest first') : (ascending ? 'Oldest first' : 'Newest first');
 let query = '', search = '', page = 1;
 let list: { items: Row[]; total: number; unused: Row; pending: number } | undefined;
 let busy = false, loading = false, error = '', notice = '', dialogError = '';
 let dialog: HTMLDialogElement;
 let preview: CleanupPreview | undefined;
 let confirmation = '';
 let sequence = 0;
 const count = (n: number, name: string) => n.toLocaleString('en-US') + ' ' + name + (n === 1 ? '' : 's');

 function recordCounts(plan: CleanupPreview) {
  const parts = [count(plan.projects,'project'), count(plan.proofs,'proof'), count(plan.issues,'issue'), count(plan.comments,'comment')];
  return new Intl.ListFormat('en').format(parts.filter(text => !text.startsWith('0 ')));
 }

 onMount(() => { if (!billingOnly) void load(); });

 function changeSort(field: string, order: string) {
  sort = field;
  direction = order;
  page = 1;
  void load();
 }

 async function load() {
  const request = ++sequence;
  loading = true;
  error = '';
  try {
   const response = await api('storage/manage?' + new URLSearchParams({ kind, q: search, page: String(page), sort, direction }));
   if (request !== sequence) return;
   if (page > 1 && !response.items.length) { page = 1; return void load(); }
   list = response;
  } catch (cause) {
   if (request === sequence) {
    list = undefined;
    error = (cause as Error).message;
   }
  } finally { if (request === sequence) loading = false; }
 }

 async function review({ kind, id }: Target, mode: 'assets' | 'delete') {
  if (busy) return;
  busy = true;
  notice = error = dialogError = confirmation = '';
  try {
   preview = await api('storage/cleanup', 'POST', { kind, id, mode, organizationId });
   dialog.showModal();
  } catch (cause) { error = (cause as Error).message; }
  finally { busy = false; }
 }

 async function apply() {
  if (busy || !preview || confirmation !== preview.confirmation) return;
  busy = true;
  dialogError = '';
  const { kind, id, mode, token } = preview;
  try {
   const result = await api('storage/cleanup', 'DELETE', { kind, id, mode, token, confirmation, organizationId });
   if (result.organizationDeleted) {
    sessionChanges?.postMessage('changed');
    location.replace('/login');
    return;
   }
   dialog.close();
   notice = (mode === 'delete' ? 'Deleted ' + preview.title + '. ' : '') +
    'Removed ' + count(result.count, 'file') + ' (' + formatBytes(result.bytes) + ').' +
    (result.pending ? ' Storage cleanup will continue in the background.' : '');
   await Promise.all([load(), invalidate('app:workspace')]);
  } catch (cause) {
   if (dialog.open) dialogError = (cause as Error).message;
   else error = 'Refresh the page to see updated storage.';
  } finally { busy = false; }
 }
</script>

<section class="cleanup">
 {#if !billingOnly}
  <h2>Manage storage</h2>
  <p>Sizes show how much you can free. Files still used elsewhere are kept.</p>
  {#if list?.pending}<p role="status">{count(list.pending, 'file')} pending removal from storage. Failed deletions retry automatically.</p>{/if}
  <div class="tools">
   <div class="tabs">
    {#each categories as item}
     <button type="button" class="secondary" aria-pressed={kind === item}
      onclick={() => { kind = item; page = 1; query = search = ''; void load(); }}>{item[0].toUpperCase() + item.slice(1)}s</button>
    {/each}
   </div>
   <div class="sort">
    <span>Sort by</span>
    <select use:searchSelect={sort} aria-label="Sort by" value={sort} onchange={event => changeSort(event.currentTarget.value, 'desc')}>
     <option value="size">Size</option>
     <option value="created">Date created</option>
     <option value="activity">Last activity</option>
    </select>
    <button type="button" class="secondary direction" title="Reverse sort order"
     onclick={() => changeSort(sort, ascending ? 'desc' : 'asc')}>
     <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={ascending ? 'M8 14V2M3 7l5-5 5 5' : 'M8 2v12M3 9l5 5 5-5'} />
     </svg>
     {orderLabel}
    </button>
   </div>
   <form onsubmit={event => { event.preventDefault(); page = 1; search = query; void load(); }}>
    <input aria-label="Search by title or project" placeholder="Title or project" type="search" maxlength="200" bind:value={query} />
    <button class="secondary">Search</button>
   </form>
  </div>
 {/if}
 <FormMessages {error} {notice} />
 {#if !billingOnly}
  <div class="panel records" aria-busy={loading}>
   {#if loading}
    <p role="status">Checking files…</p>
   {:else if list}
    {#each list.items as item}
     <div class="entry">
      <div class="name">
       {#if item.kind === 'project'}<strong>{item.title}</strong>
       {:else}<a href={'/' + item.kind + 's/' + item.id}>{item.title}</a>{/if}
       {#if item.project || sort !== 'size'}
        <small>
         {item.project}{item.project && sort !== 'size' ? ' · ' : ''}
         {#if sort !== 'size'}
          {@const date = new Date(sort === 'created' ? item.createdAt : item.lastActivityAt).toISOString()}
          {sort === 'created' ? 'Created' : 'Last activity'} <time datetime={date}>{formatDate(date)}</time>
         {/if}
        </small>
       {/if}
      </div>
      <div class="amount"><b>{formatBytes(item.bytes)}</b>
       <small>{count(item.count,'file')}{item.shared ? ' · ' + item.shared + ' shared' : ''}</small>
      </div>
      <div class="actions">
       <button class="secondary" disabled={busy || (!item.count && !item.shared)} onclick={() => review(item, 'assets')}>Remove assets</button>
       <button class="secondary danger" disabled={busy} onclick={() => review(item, 'delete')}>Delete {item.kind}</button>
      </div>
     </div>
    {:else}
     <p>No {kind}s {search ? 'match your search' : 'yet'}.</p>
    {/each}
   {:else}
    <button class="secondary" onclick={load}>Retry</button>
   {/if}
  </div>
  {#if list && list.total > 10}
   <div class="paging">
    <button class="secondary" disabled={page === 1 || loading} onclick={() => { page--; void load(); }}>Previous</button>
    <span>Page {page} of {Math.ceil(list.total / 10)}</span>
    <button class="secondary" disabled={page * 10 >= list.total || loading} onclick={() => { page++; void load(); }}>Next</button>
   </div>
  {/if}
  {#if list}
   <div class="entry extras">
    <div class="name"><strong>Unused files · {formatBytes(list.unused.bytes)}</strong>
     <small>Unlinked uploads and comment images older than 24 hours.</small></div>
    <button class="secondary" disabled={busy || !list.unused.count} onclick={() => list && review(list.unused, 'assets')}>Clean up unused files</button>
   </div>
  {/if}
 {/if}
 <div class="entry extras">
  {#if !billingOnly}
   <div class="name"><strong>Entire organization</strong><small>Includes all projects and branding. Personal avatars are kept.</small></div>
  {/if}
  <div class="actions">
   {#if !billingOnly}<button class="secondary" disabled={busy} onclick={() => review(org, 'assets')}>Remove all assets</button>{/if}
   <button class="secondary danger" disabled={busy} onclick={() => review(org, 'delete')}>Delete organization</button>
  </div>
 </div>
</section>

<dialog bind:this={dialog} aria-labelledby="cleanup-title" use:dismissBackdrop={() => { if (!busy) dialog.close(); }}
 oncancel={event => { if (busy) event.preventDefault(); }}>
 {#if preview}
  {@const permanent = preview.mode === 'delete'}
  {@const label = permanent ? 'Delete ' + preview.kind : preview.kind === 'unused' ? 'Clean up unused files' : 'Remove assets'}
  <h2 id="cleanup-title">{label}?</h2>
  <p class="target">{preview.title}</p>
  <div class="estimate">
   <strong>{formatBytes(preview.bytes)}</strong> · {count(preview.count, 'file')} to remove
   {#each Object.entries(preview.groups) as [name, amount]}
    {#if amount}<small class="category">{name}<b>{amount}</b></small>{/if}
   {/each}
   {#if preview.shared}<small>{count(preview.shared, 'shared file')} will be unlinked here and stay available elsewhere.</small>{/if}
  </div>
  {#if permanent}
   {#if preview.kind === 'organization'}
    <p>All {count(preview.members, 'membership')}, invitations, sessions and API keys will be revoked. Personal accounts and billing history are kept.</p>
   {/if}
   {#if recordCounts(preview)}
    <p>This permanently deletes {recordCounts(preview)} and all related history.</p>
   {/if}
   {#if preview.kind === 'proof'}<p>Linked issues will be unlinked and kept.</p>{/if}
  {:else if preview.kind === 'unused'}
   <p>These files have no saved references. Check any unfinished drafts before continuing.</p>
  {:else}
   <p>Issues, proofs, comments and activity will remain. Files and saved versions will be removed from storage.</p>
  {/if}
  <p>This cannot be undone.</p>
  {#if preview.confirmation}
   <label>Type <strong>{preview.confirmation}</strong> to confirm
    <input autocomplete="off" spellcheck="false" bind:value={confirmation} />
   </label>
  {/if}
  <FormMessages error={dialogError} />
  <div class="actions">
   <button class="secondary" disabled={busy} onclick={() => dialog.close()}>Cancel</button>
   <button class="confirm" disabled={busy || confirmation !== preview.confirmation || (!permanent && !preview.count && !preview.shared)}
    onclick={apply}>{busy ? 'Removing…' : label}</button>
  </div>
 {/if}
</dialog>

<style>
 .cleanup{margin-top:32px;border-top:1px solid var(--fn-border);padding-top:24px}
 .cleanup h2,dialog h2{margin:0;font-size:21px}
 .cleanup p,dialog p{margin:6px 0 16px;font-size:14px}
 .tools,.entry,.actions,form,.tabs,.paging,.sort{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
 .tools{margin:18px 0 12px;gap:12px 18px}
 .sort{font-size:13px;color:var(--fn-muted);margin-left:auto}
 .sort :global(button.fn-select){width:140px;padding:7px 10px;font-size:13px}
 .direction{display:inline-flex;align-items:center;gap:6px;justify-content:center;min-width:130px}
 .tabs{gap:3px;background:var(--fn-canvas);border-radius:var(--fn-radius);padding:3px}
 .tabs button{border-color:transparent;background:transparent;color:var(--fn-muted)}
 .tabs [aria-pressed=true]{background:var(--fn-surface);color:var(--fn-ink);border-color:var(--fn-border)}
 .cleanup button,form input{padding:7px 12px;font-size:13px}
 form{flex-wrap:nowrap;min-width:0}
 form input{margin:0;min-width:0;width:190px}
 .entry{gap:16px;padding:15px 18px;font-size:14px}
 .records{overflow:hidden}
 .records>p,.records>button{margin:20px}
 .entry+.entry,.extras{border-top:1px solid var(--fn-border)}
 .extras{padding-inline:0}
 .records+.extras{border:0}
 .paging,.actions{justify-content:flex-end}
 .paging{margin:12px 0;font-size:13px}
 .name{flex:1;min-width:100px;overflow-wrap:anywhere}
 .name a{font-weight:600;color:var(--fn-ink);text-decoration:none}
 .name a:hover{color:var(--fn-link);text-decoration:underline}
 .amount{text-align:right;font-variant-numeric:tabular-nums}
 small{display:block;font-size:12px;margin-top:3px;color:var(--fn-muted)}
 button.danger{color:var(--fn-error-ink)}
 dialog{color:var(--fn-ink);background:var(--fn-surface);width:min(460px,calc(100% - 28px));max-height:90dvh;overflow-wrap:anywhere;border:1px solid var(--fn-border);border-radius:16px;padding:24px}
 dialog::backdrop{background:var(--fn-backdrop)}
 dialog .target{font-weight:600}
 .estimate{padding:14px 16px;background:var(--fn-canvas);border-radius:var(--fn-radius);font-size:14px;margin:18px 0}
 .category{display:flex;justify-content:space-between;color:var(--fn-body);margin-top:6px}
 .estimate strong{font-size:20px}
 dialog .actions{margin-top:22px}
 dialog .confirm{background:var(--fn-error-ink);color:var(--fn-error-bg)}
 button:disabled{cursor:default}
 @media(max-width:760px){
  .sort{margin:0;width:100%}
  .sort span{display:none}
  .sort :global(button.fn-select){flex:1;width:auto}
  .entry{gap:12px}
  .actions{flex-basis:100%;justify-content:flex-start}
  .cleanup button{padding:7px 9px;font-size:12px}
  .records .entry{padding:14px}
  form{width:100%}
  form input{flex:1}
 }
</style>
