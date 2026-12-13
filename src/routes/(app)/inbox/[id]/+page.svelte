<script lang="ts">
 import { useConfirmation } from '#lib/app/ConfirmationDialog.svelte';
 import { assigneeIds, formatDate, projectName, statusLabels } from '#lib/app/feedback.ts';
 import { createFormAction } from '#lib/app/action.ts';
 import CommentComposer from '#lib/app/CommentComposer.svelte';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import { issueLocationUrl } from '#lib/issue-location.ts';
 import IssueFileActions from '#lib/app/IssueFileActions.svelte';
 import PageLink from '#lib/PageLink.svelte';
 import CommentMarkdown from '#lib/CommentMarkdown.svelte';
 import UserAvatar from '#lib/UserAvatar.svelte';
 import AssigneePicker from '#lib/AssigneePicker.svelte';
 import { page } from '$app/state';
 import { toStore } from 'svelte/store';
 import { goto, invalidate } from '$app/navigation';
 import { searchSelect } from '#lib/search-select.ts';
 import ScreenshotPreview from '#lib/ScreenshotPreview.svelte';
 import { api, inboxUrl } from '#lib/app/api.ts';

 const ask = useConfirmation();

 const pageUrl = toStore(() => page.url);

 export let data;
 type Item = Record<string, any>;

 let reportId = '';
 let replyingTo: Item | null = null;
 let editingId = '';
 let editingRevision = 0;
 const deletion = createFormAction();
 let deletingId = '';

 const action = createFormAction();

 function threadSearch(search:string,offset=0) {
  const params=new URLSearchParams(search);
  params.delete('comment');
  if(offset>0)params.set('commentOffset',String(offset));else params.delete('commentOffset');
  return params.toString();
 }
 $: selected = data.detail.report;
 $: isFile = selected.page.startsWith('file:') ||
  (selected.page.startsWith($pageUrl.origin + '/files/') && /^\/files\/[a-f0-9]{24}\/?$/.test(new URL(selected.page).pathname));
 $: issueUrl = selected.pin && !isFile
  ? issueLocationUrl(selected.page, selected.pin, selected.feedbackNumber, {projectId:selected.projectId, reportId:selected._id})
  : null;
 $: offset = data.detail.commentOffset;
 $: limit = data.detail.commentLimit;
 $: activity = data.detail.activity;
 $: mentionable = data.detail.mentionable || [];
 $: if (selected._id !== reportId) {
  reportId = selected._id;
  editingId = '';
  deletingId = '';
  deletion.clear();
  replyingTo = null;
  action.clear();
 }
 $: users = data.users;
 $: projects = data.projects;
 $: selectedAssigneeIds = assigneeIds(selected);

 const userById = (id: string) => users.find((u: Item) => u._id === id) || null;
 const person = (id: string) => {
  const found = userById(id);
  return found?.guest
   ? (found.name || 'Guest') + ' · Visitor'
   : found?.name || found?.username || found?.email || 'Unknown user';
 };

 async function update(values: Item) {
  await api('reports/' + selected._id, 'PATCH', values);
  await invalidate('app:detail');
 }

 function changeStatus(select: HTMLSelectElement) {
  if ($action.busy) return;
  const previous = selected.status;
  void action.run(async () => {
   try { await update({status: select.value}); }
   catch (cause) {
    select.value = previous;
    throw cause;
   }
  });
 }

 function groupActivity(items: Item[]) {
  const replies = new Map<string, Item[]>();
  for (const item of items) {
   if (!item.parentId) continue;
   const siblings = replies.get(item.parentId) ?? [];
   siblings.push(item);
   replies.set(item.parentId, siblings);
  }
  return items.filter(item => !item.parentId).map(root => ({
   root, replies: replies.get(root._id) ?? []
  }));
 }

 $: threads = groupActivity(activity);
 $: authors = new Map<string, string>(activity.map((item: Item) => [item._id, item.authorId]));

 async function saveComment(id: string, body: string) {
  await api('reports/' + selected._id + '/comments/' + id, 'PATCH', { body, revision: editingRevision });
  await invalidate('app:detail');
  if (editingId === id) editingId = '';
 }

 async function removeComment(id: string) {
  if (!await ask({
   title: 'Delete this comment?', message: 'Replies will be kept. You can’t undo this action.',
   label: 'Delete comment'
  })) return;
  deletingId = id;
  deletion.run(async () => {
   await api('reports/' + selected._id + '/comments/' + id, 'DELETE', {});
   if (replyingTo?._id === id) replyingTo = null;
   await invalidate('app:detail');
   await invalidate('app:notifications');
  });
 }

 async function postComment(body: string, replyToId?: string) {
  const id = selected._id;
  const posted = await api('reports/' + id + '/comments', 'POST', { body, replyToId });
  if (id !== selected._id) return;
  if (offset > 0 && !replyToId) {
   await goto(inboxUrl(id, threadSearch($pageUrl.search)) + '#conversation');
  } else {
   await invalidate('app:detail');
  }
  if (replyToId && replyingTo?._id === replyToId) replyingTo = null;
  document.getElementById('comment-' + posted._id)?.scrollIntoView({ block: 'nearest' });
 }
</script>

<svelte:head>
 <title>{selected.title} · {data.branding?.appName || 'pindrop'}</title>
</svelte:head>

{#key selected._id}
 <article id="feedback-detail" class="feedback-detail-page" aria-label="Feedback detail">
  <div class="detail-grid">
   <header class="detail-header">
    <h1>{selected.title}</h1>
    {#if isFile}
     <IssueFileActions url={selected.page} reportId={selected._id} extensionId={data.detail.extensionId} />
    {:else if issueUrl}
     <a class="secondary open-issue" href={issueUrl} target="_blank" rel="noreferrer">
      Open issue on page
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
       <path d="M15 3h6v6M21 3 10 14M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      </svg>
     </a>
    {/if}
   </header>

   <div class="detail-main">
    <section class="panel" aria-label="Feedback summary">
     <header class="reporter-line">
      Reported by
      <a class="person-chip" href={'/users/' + selected.reporterId}>
       <UserAvatar user={userById(selected.reporterId)} size={20} />
       <span>{person(selected.reporterId)}</span>
      </a>
      {#if selected.visitorSubmitted} · Email unverified{/if}
      {#if selected.apiSubmitted} · Via API{/if}
      {#if selected.source} · {selected.source}{/if}
      {#if selected.externalId} · <code>{selected.externalId}</code>{/if}
      <time datetime={selected.createdAt}>{formatDate(selected.createdAt)}</time>
     </header>
     <div class="detail-card">
      {#if !issueUrl && !isFile}
       <div class="location-block">
        <PageLink url={selected.page} />
       </div>
      {/if}

      <p class="description">{selected.description || 'No description provided.'}</p>

      {#if selected.hasScreenshot}
       <ScreenshotPreview
        number={selected.feedbackNumber ?? '–'}
        src={'/api/reports/' + selected._id + '/screenshot'}
        position={selected.screenshotPin || null}
       />
      {/if}
     </div>
    </section>

    <section id="conversation" aria-labelledby="activity-heading">
     <h2 class="section-heading" id="activity-heading">Issue activity</h2>
     {#if data.detail.hasOlderActivity}
      <a href={inboxUrl(selected._id,threadSearch($pageUrl.search,offset+limit))+'#conversation'}>Older activity</a>
     {:else if data.detail.activityTruncated}
      <p>Older activity is outside the display limit for this issue.</p>
     {/if}
     {#snippet message(c: Item)}
      <article class="message" class:mine={c.authorId === data.user._id} id={'comment-' + c._id}>
       {#if c.kind}
        <span class="activity-icon" aria-hidden="true">
         <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          {#if c.kind === 'status'}
           <path d="M4 12h16m-6-6 6 6-6 6" />
          {:else}
           <circle cx="9" cy="7" r="4" />
           <path d="M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2m0-11 2 2 4-4" />
          {/if}
         </svg>
        </span>
       {:else}
        <UserAvatar user={userById(c.authorId)} size={32} />
       {/if}
       <div>
        <div class="message-heading">
         <a class="person-chip" href={'/users/' + c.authorId}>
          <strong>{person(c.authorId)}</strong>
         </a>
         {#if c.replyToId && c.replyToId !== c.parentId && authors.has(c.replyToId)}
          <a class="muted" href={'#comment-' + c.replyToId}>to {person(authors.get(c.replyToId)!)}</a>
         {/if}
         <small>{#if c.apiSubmitted}Via API · {/if}{#if c.unverifiedAuthor}Email unverified · {/if}<time datetime={c.createdAt}>{formatDate(c.createdAt)}</time>{#if c.editedAt} · edited{/if}</small>
         {#if !c.kind}
          <div class="comment-actions">
           {#if c.authorId === data.user._id && editingId !== c._id}
            <button type="button" class="edit" aria-label="Edit comment" title="Edit comment"
             disabled={$deletion.busy} onclick={() => { editingId = c._id; editingRevision = c.revision ?? 0; }}>
             <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m15 5 4 4M3 21l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L4 16Z" />
             </svg>
            </button>
            <button type="button" class="delete" aria-label="Delete comment" title="Delete comment"
             disabled={$deletion.busy} onclick={() => removeComment(c._id)}>
             <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
             </svg>
            </button>
           {/if}
           <button type="button" class="reply" title="Reply" aria-label={'Reply to ' + person(c.authorId)} aria-expanded={replyingTo?._id === c._id}
            onclick={() => replyingTo = replyingTo?._id === c._id ? null : c}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
             <path d="m9 5-7 7 7 7M2 12h11a8 8 0 0 1 8 8" />
            </svg>
           </button>
          </div>
         {/if}
        </div>
        {#if c.kind === 'status'}
         <div class="change">Changed status from <strong>{statusLabels[c.from]}</strong> to <strong>{statusLabels[c.to]}</strong></div>
        {:else if c.kind === 'assignment'}
         <div class="change">
          {#if c.removed.length}Unassigned <strong>{c.removed.map(person).join(', ')}</strong>{/if}
          {#if c.added.length}{c.removed.length ? ' and assigned ' : 'Assigned to '}<strong>{c.added.map(person).join(', ')}</strong>{/if}
         </div>
        {:else if editingId === c._id}
         <CommentComposer {reportId} {mentionable} {editingId} initialBody={c.body} cancel={() => editingId = ''}
          submit={(body) => saveComment(c._id, body)} />
        {:else}
         <div class="bubble"><CommentMarkdown linkImages={!!c.apiSubmitted} docId={c._id} body={c.body} mentions={c.mentions || []} /></div>
        {/if}
        {#if deletingId === c._id}<FormMessages error={$deletion.error} />{/if}
       </div>
      </article>
     {/snippet}
     {#each threads as thread (thread.root._id)}
      {@const active = replyingTo && (replyingTo.parentId ?? replyingTo._id) === thread.root._id}
      <div class="thread">
       {#if thread.root.deletedAt}
        <small class="deleted">Comment deleted</small>
       {:else}
        {@render message(thread.root)}
       {/if}
       {#if thread.replies.length || active}
        <div class="replies">
         {#each thread.replies as reply (reply._id)}
          {@render message(reply)}
         {/each}
         {#if active && replyingTo}
          {@const target = replyingTo}
          {#key target._id}
           <CommentComposer {reportId} {mentionable} replyingTo={person(target.authorId)}
            cancel={() => replyingTo = null} submit={(body) => postComment(body, target._id)} />
          {/key}
         {/if}
        </div>
       {/if}
      </div>
     {:else}
      <p class="muted">Add the first comment to this issue.</p>
     {/each}
     {#if offset>0}
      <a href={inboxUrl(selected._id,threadSearch($pageUrl.search,offset-limit))+'#conversation'}>Newer activity</a>
     {/if}
     <CommentComposer {reportId} {mentionable} submit={postComment} />
     <FormMessages error={$action.error} />
    </section>
   </div>

   <aside class="detail-sidebar detail-card" aria-label="Feedback properties">
    <div class="sidebar-project">
     <strong>{projectName(projects, selected.projectId)}</strong>
     <span class="badge environment">{selected.environment}</span>
    </div>
    <div class="sidebar-fields">
     <label>
      Status
      <select
       use:searchSelect={selected.status}
       value={selected.status}
       disabled={$action.busy}
       onchange={(e) => changeStatus(e.currentTarget)}
      >
       {#each Object.entries(statusLabels) as [value, label]}<option {value}>{label}</option>{/each}
      </select>
     </label>

     <AssigneePicker
      users={users.filter((u:Record<string,any>)=>!u.reviewer)}
      selectedIds={selectedAssigneeIds}
      disabled={$action.busy}
      onChange={(assigneeIds) => action.run(() => update({ assigneeIds }))}
     />
    </div>

    {#if selected.externalUrl || selected.pdfPin || selected.pin || (selected.metadata && Object.keys(selected.metadata).length)}
     <div class="sidebar-extra">
      {#if selected.externalUrl}
       <p class="muted">
        <a href={selected.externalUrl} target="_blank" rel="noreferrer">Open external source link</a>
       </p>
      {/if}
      {#if selected.pdfPin}
       <p class="muted">PDF page {selected.pdfPin.pageNumber}</p>
      {/if}
      {#if selected.pin}
       <p class="muted">
        Pin: <code>{selected.pin.selector}</code> · {Math.round(selected.pin.x * 100)}%, {Math.round(
         selected.pin.y * 100
        )}%
       </p>
      {/if}
      {#if selected.metadata && Object.keys(selected.metadata).length}
       <dl class="issue-metadata" aria-label="Issue metadata">
        {#each Object.entries(selected.metadata) as [metaKey, metaValue]}
         <div>
          <dt>{metaKey}</dt>
          <dd>{String(metaValue)}</dd>
         </div>
        {/each}
       </dl>
      {/if}
     </div>
    {/if}
   </aside>
  </div>
 </article>
{/key}

<style>
 .feedback-detail-page {
  min-width: 0;
  overflow-wrap: anywhere;
 }

 .sidebar-project {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 20px;
 }

 .badge.environment {
  background: var(--fn-soft);
  color: var(--fn-body);
  white-space: normal;
 }

 .detail-header {
  display: flex;
  align-items: center;
  gap: 16px;
  padding-bottom: 24px;
  margin-bottom: 24px;
 }

 .detail-header .open-issue {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  flex: none;
 }

 .open-issue:hover {
  background: var(--fn-soft);
 }

 .detail-header h1 {
  margin: 0;
  line-height: 1.2;
 }

 .detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 324px;
  align-items: start;
 }

 .detail-main {
  grid-column: 1;
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0;
 }

 .detail-card {
  padding: 28px;
  min-width: 0;
  overflow-wrap: anywhere;
 }

 .detail-sidebar {
  position: sticky;
  top: 84px;
  padding: 0 24px;
 }

 .sidebar-fields label:first-child {
  margin-top: 0;
 }

 .sidebar-fields label:last-child {
  margin-bottom: 0;
 }

 .sidebar-extra {
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--fn-border);
 }

 .sidebar-extra > :first-child {
  margin-top: 0;
 }

 .sidebar-extra > :last-child {
  margin-bottom: 0;
 }

 .location-block {
  margin-bottom: 16px;
 }

 .section-heading {
  margin-top: 0;
 }

 .reporter-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 14px 20px;
  border-radius: var(--fn-radius) var(--fn-radius) 0 0;
  background: #313131;
  color: #e5e5e5;
  font-size: 13px;
 }

 .reporter-line .person-chip {
  color: white;
  font-weight: 600;
 }

 .reporter-line time {
  margin-left: auto;
  font-size: 12px;
 }

 .detail-card > .description:first-child {
  margin-top: 0;
 }

 .person-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  vertical-align: middle;
 }

 #conversation {
  padding-top: 12px;
  scroll-margin-top: 84px;
 }

 .thread {
  padding-block: 6px 20px;
 }

 .replies {
  margin-left: 15px;
  padding-left: clamp(14px, 3vw, 28px);
  border-left: 2px solid var(--fn-border);
 }

 .replies .message { padding-top: 18px; }

 .message {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  scroll-margin-top: 84px;
 }

 .activity-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--fn-canvas);
  color: var(--fn-muted);
 }

 .change {
  margin-top: 3px;
  color: var(--fn-body);
  font-size: 13px;
 }

 .message-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px 10px;
 }

 .message-heading .person-chip {
  color: var(--fn-ink);
  text-decoration: none;
 }

 .message-heading .person-chip:hover { text-decoration: underline; }

 .bubble {
  margin-top: 6px;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--fn-canvas);
  line-height: 1.6;
 }

 .mine .bubble { background: var(--fn-soft); }

 .deleted { padding-left: 44px; }

 .comment-actions {
  display: flex;
  gap: 5px;
 }

 @media (hover: hover) and (pointer: fine) {
  .comment-actions {
   opacity: 0;
   transition: opacity 120ms ease;
  }

  .message:hover .comment-actions,
  .message:focus-within .comment-actions {
   opacity: 1;
  }
 }

 .comment-actions button {
  flex: none;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--fn-body);
 }

 .comment-actions button:hover, .comment-actions button[aria-expanded="true"] {
  color: var(--fn-accent-ink);
  background: var(--fn-soft);
 }

 @media (max-width: 540px) {
  .message { column-gap: 8px; }
 }

 .issue-metadata {
  margin: 14px 0 0;
  border-top: 1px solid var(--fn-border);
 }

 .issue-metadata > div {
  display: grid;
  grid-template-columns: minmax(80px, 110px) minmax(0, 1fr);
  gap: 10px;
  padding: 8px 0;
  border-bottom: 1px solid var(--fn-border);
  font-size: 13px;
 }

 .issue-metadata > div:last-child {
  border-bottom: 0;
 }

 .issue-metadata dt {
  color: var(--fn-muted);
  overflow-wrap: anywhere;
 }

 .issue-metadata dd {
  margin: 0;
  overflow-wrap: anywhere;
 }

 @media (max-width: 900px) {
  .detail-grid {
   grid-template-columns: minmax(0, 1fr);
  }

  .detail-sidebar {
   margin-top: 18px;
   position: static;
  }
 }

 @media (max-width: 700px) {
  .detail-header {
   flex-wrap: wrap;
  }

  .detail-header h1 {
   font-size: 26px;
  }

  .detail-card {
   padding: 20px;
  }

  .detail-sidebar {
   padding-block: 0;
  }
 }
</style>
