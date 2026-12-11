<script lang="ts">
 import { issueLocationUrl } from '$lib/issue-location';
 import PageLink from '$lib/PageLink.svelte';
 import MentionText from '$lib/MentionText.svelte';
 import UserAvatar from '$lib/UserAvatar.svelte';
 import AssigneePicker from '$lib/AssigneePicker.svelte';
 import { page } from '$app/stores';
 import { goto, invalidate } from '$app/navigation';
 import { searchSelect } from '$lib/search-select';
 import ScreenshotPreview from '$lib/ScreenshotPreview.svelte';
 import { api, inboxUrl } from '$lib/app/api';

 export let data;
 type Item = Record<string, any>;

 let comment = '',
  error = '',
  busy = false,
  reportId = '',
  pdfError = '',
  openingPdf = false;

 const statusLabels: Record<string, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved'
 };

 async function openPdf() {
  pdfError = '';
  openingPdf = true;
  try {
   if (!globalThis.chrome?.runtime?.sendMessage)
    throw new Error('Install or reload the Field Notes extension in Chrome, then refresh this page.');
   const result = await chrome.runtime.sendMessage(data.extensionId, {
    type: 'open-pdf-feedback',
    id: selected._id
   });
   if (result?.error) throw new Error(result.error);
  } catch (cause) {
   const message = (cause as Error).message;
   pdfError = /Receiving end|Could not establish connection/.test(message)
    ? 'Install or reload the Field Notes extension, sign in to this portal, then refresh this page.'
    : message;
  } finally {
   openingPdf = false;
  }
 }

 function threadSearch(search:string,offset=0) {
  const params=new URLSearchParams(search);
  if(offset>0)params.set('commentOffset',String(offset));else params.delete('commentOffset');
  return params.toString();
 }
 $: selected = data.detail.report;
 $: offset = data.detail.commentOffset;
 $: limit = data.detail.commentLimit;
 $: comments = data.detail.comments;
 $: mentionable = data.detail.mentionable || [];
 $: if (selected._id !== reportId) {
  reportId = selected._id;
  comment = '';
  error = '';
  pdfError = '';
 }
 $: users = data.users;
 $: projects = data.projects;
 $: selectedAssigneeIds = Array.isArray(selected.assigneeIds)
  ? selected.assigneeIds
  : selected.assigneeId
   ? [selected.assigneeId]
   : [];

 const userById = (id: string) => users.find((u: Item) => u._id === id) || null;
 const person = (id: string) => {
  const found = userById(id);
  return found?.guest
   ? (found.name || 'Guest') + ' · Visitor'
   : found?.name || found?.username || found?.email || 'Unassigned';
 };
 const projectName = (id: string) => projects.find((p: Item) => p._id === id)?.name || 'Project';
 const statusLabel = (value: string) => statusLabels[value] || value.replace('_', ' ');
 const date = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

 async function act(fn: () => Promise<void>) {
  error = '';
  busy = true;
  try {
   await fn();
  } catch (e) {
   error = (e as Error).message;
  } finally {
   busy = false;
  }
 }

 async function update(values: Item) {
  await api('reports/' + selected._id, 'PATCH', values);
  await invalidate('app:detail');
 }

 $: mentionQuery = /(?:^|\s)@([^\s]*)$/.exec(comment)?.[1];
 $: mentionSuggestions =
  mentionQuery === undefined
   ? []
   : mentionable
      .filter((p: Item) =>
       [p.username, p.firstName, p.lastName].some((value) =>
        value?.toLowerCase().startsWith(mentionQuery.toLowerCase())
       )
      )
      .slice(0, 6);

 function tagPerson(address: string) {
  comment = comment.replace(/@[^\s]*$/, '@' + address + ' ');
 }
</script>

<svelte:head>
 <title>{selected.title} · {data.branding?.appName || 'Field Notes'}</title>
</svelte:head>

{#key selected._id}
 <article id="feedback-detail" class="feedback-detail-page" aria-label="Feedback detail">
  <nav class="detail-nav" aria-label="Feedback navigation">
   <a class="back-link" href={inboxUrl('', threadSearch($page.url.search))}>
    <svg
     width="15"
     height="15"
     viewBox="0 0 24 24"
     fill="none"
     stroke="currentColor"
     stroke-width="2"
     stroke-linecap="round"
     stroke-linejoin="round"
     aria-hidden="true"
    >
     <path d="m15 18-6-6 6-6" />
    </svg>
    <span>Back to feedback</span>
   </a>
  </nav>

  <header class="detail-header">
   <div class="detail-eyebrow-row">
    <span class="eyebrow">{projectName(selected.projectId)} / {selected.environment}</span>
    <span class="badge {selected.status}">{statusLabel(selected.status)}</span>
   </div>
   <h1>{selected.title}</h1>
   <p class="muted reporter-line">
    Reported by
    <a class="person-chip" href={'/users/' + selected.reporterId}>
     <UserAvatar user={userById(selected.reporterId)} size={20} />
     <span>{person(selected.reporterId)}</span>
    </a>
    {#if selected.visitorSubmitted} · Email unverified{/if}
    {#if selected.apiSubmitted} · Via API{/if}
    {#if selected.source} · {selected.source}{/if}
    {#if selected.externalId} · <code>{selected.externalId}</code>{/if}
    · <time datetime={selected.createdAt}>{date(selected.createdAt)}</time>
   </p>
  </header>

  <div class="detail-grid">
   <div class="detail-main">
    <section class="detail-card" aria-label="Feedback summary">
     <div class="location-block">
      {#if selected.pin && !selected.page.startsWith('file:')}
       <a
        href={issueLocationUrl(selected.page, selected.pin, selected.feedbackNumber)}
        target="_blank"
        rel="noreferrer"
       >Open issue on page</a>
      {:else}
       <PageLink url={selected.page} />
      {/if}
      {#if selected.page.startsWith('file:') && /\.pdf(?:[?#]|$)/i.test(selected.page)}
       <p>
        <button class="secondary" disabled={openingPdf} onclick={openPdf}>
         {openingPdf ? 'Opening PDF…' : 'Open in PDF reviewer'}
        </button>
       </p>
       {#if pdfError}
        <p class="error" role="alert">
         {pdfError} <a href="/settings/devices">Extension setup</a>
        </p>
       {/if}
      {/if}
     </div>

     <p class="description">{selected.description || 'No description provided.'}</p>

     {#if selected.hasScreenshot}
      <ScreenshotPreview
       number={selected.feedbackNumber ?? '–'}
       src={'/api/reports/' + selected._id + '/screenshot'}
       position={selected.screenshotPin || null}
      />
     {/if}
    </section>

    <section id="conversation" class="detail-card" aria-label="Conversation">
     <h2 class="section-heading">Conversation <span class="muted">{comments.length}</span></h2>
     {#if data.detail.hasOlderComments}
      <a href={inboxUrl(selected._id,threadSearch($page.url.search,offset+limit))+'#conversation'}>Older comments</a>
     {/if}
     {#each comments as c}
      <article class="comment">
       <div class="comment-header">
        <b>
         <a class="person-chip" href={'/users/' + c.authorId}>
          <UserAvatar user={userById(c.authorId)} size={24} />
          <span>{person(c.authorId)}</span>
         </a>
        </b>
        <small>{#if c.apiSubmitted}Via API · {/if}{#if c.unverifiedAuthor}Email unverified · {/if}{date(c.createdAt)}</small>
       </div>
       <p><MentionText body={c.body} mentions={c.mentions || []} /></p>
      </article>
     {:else}
      <p class="muted">Start the conversation with a little context.</p>
     {/each}

     {#if offset>0}
      <a href={inboxUrl(selected._id,threadSearch($page.url.search,offset-limit))+'#conversation'}>Newer comments</a>
     {/if}
     <form
      onsubmit={(e) => {
       e.preventDefault();
       act(async () => {
        await api('reports/' + selected._id + '/comments', 'POST', { body: comment });
        comment = '';
        if(offset>0)await goto(inboxUrl(selected._id,threadSearch($page.url.search))+'#conversation');
        else await invalidate('app:detail');
       });
      }}
     >
      <label>
       Add a comment
       <textarea
        bind:value={comment}
        required
        maxlength="5000"
        placeholder="Share an update…"
       ></textarea>
       {#if mentionSuggestions.length}
        <div class="mention-suggestions" aria-label="Mention suggestions">
         {#each mentionSuggestions as person}
          <button
           type="button"
           class="secondary mention-btn"
           onclick={() => tagPerson(person.username)}
          >
           <UserAvatar user={person} size={18} />
           <span>@{person.username}</span>
          </button>
         {/each}
        </div>
       {/if}
       <small>Type @ to tag a project participant.</small>
      </label>
      <button disabled={busy}>Post comment</button>
     </form>
     {#if error}<p class="error">{error}</p>{/if}
    </section>
   </div>

   <aside class="detail-sidebar detail-card" aria-label="Feedback properties">
    <div class="sidebar-fields">
     <label>
      Status
      <select
       use:searchSelect={selected.status}
       value={selected.status}
       onchange={(e) => act(() => update({ status: e.currentTarget.value }))}
      >
       <option value="open">Open</option>
       <option value="in_progress">In progress</option>
       <option value="resolved">Resolved</option>
      </select>
     </label>

     <AssigneePicker
      {users}
      selectedIds={selectedAssigneeIds}
      disabled={busy}
      onChange={(assigneeIds) => act(() => update({ assigneeIds }))}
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

 .detail-nav {
  margin-bottom: 16px;
 }

 .back-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--fn-muted);
  text-decoration: none;
  padding: 6px 10px 6px 6px;
  margin-left: -6px;
  border-radius: 8px;
  transition: background-color 0.14s ease, color 0.14s ease;
 }

 .back-link:hover {
  background: var(--fn-soft);
  color: var(--fn-ink);
 }

 .detail-header {
  margin-bottom: 24px;
 }

 .detail-eyebrow-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
 }

 .detail-header h1 {
  margin: 10px 0 10px;
  line-height: 1.2;
 }

 .detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 24px;
  align-items: start;
 }

 .detail-main {
  display: flex;
  flex-direction: column;
  gap: 20px;
  min-width: 0;
 }

 .detail-card {
  background: var(--fn-surface);
  border: 1px solid var(--fn-border);
  border-radius: 12px;
  padding: 28px;
  min-width: 0;
  overflow-wrap: anywhere;
 }

 .detail-sidebar {
  position: sticky;
  top: 84px;
  padding: 22px 24px;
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
  gap: 5px;
  margin: 0;
 }

 .person-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  vertical-align: middle;
 }

 .comment-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 8px;
 }

 .comment-header small {
  float: none;
 }

 .mention-suggestions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
 }

 .mention-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  font-size: 12px;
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
   gap: 18px;
  }

  .detail-sidebar {
   position: static;
  }
 }

 @media (max-width: 700px) {
  .detail-header h1 {
   font-size: 26px;
  }

  .detail-card {
   padding: 20px;
  }
 }
</style>
