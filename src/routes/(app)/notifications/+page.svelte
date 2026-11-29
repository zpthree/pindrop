<script lang="ts">
 import { goto, invalidate } from '$app/navigation';
 import MentionText from '$lib/MentionText.svelte';
 import UserAvatar from '$lib/UserAvatar.svelte';
 import { api, inboxUrl } from '$lib/app/api';

 export let data;

 type Item = Record<string, any>;

 let busyId = '';
 let markingAll = false;
 let error = '';

 $: notifications = data.notifications || [];
 $: total = data.total || 0;
 $: unreadCount = data.unreadCount || 0;
 $: filter = data.filter || 'all';
 $: pageNumber = data.page || 1;
 $: limit = data.limit || 50;
 $: totalPages = Math.max(1, Math.ceil(total / limit));
 $: projects = data.projects || [];
 $: users = data.users || [];

 const filters = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'mention', label: 'Mentions' },
  { id: 'assignment', label: 'Assignments' }
 ] as const;

 function filterHref(id: string, pageNum = 1) {
  const params = new URLSearchParams();
  if (id !== 'all') params.set('filter', id);
  if (pageNum > 1) params.set('page', String(pageNum));
  const query = params.toString();
  return '/notifications' + (query ? '?' + query : '');
 }

 function actorUser(item: Item) {
  return item.actor || users.find((u: Item) => u._id === item.actorId) || null;
 }

 function actorName(item: Item) {
  const actor = actorUser(item);
  if (!actor) return 'Someone';
  if (actor.guest) return (actor.name || 'Guest') + ' · Visitor';
  return actor.name || (actor.username ? '@' + actor.username : actor.email) || 'Someone';
 }

 function projectName(item: Item) {
  return item.projectName || projects.find((p: Item) => p._id === item.projectId)?.name || 'Project';
 }

 function formatDate(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
 }

 function emptyCopy(currentFilter: string) {
  if (currentFilter === 'unread') {
   return { title: 'All caught up', body: 'You have no unread notifications right now.' };
  }
  if (currentFilter === 'mention') {
   return { title: 'No mentions yet', body: 'When someone mentions you in a feedback comment, it will show up here.' };
  }
  if (currentFilter === 'assignment') {
   return { title: 'No assignments yet', body: 'When a piece of feedback is assigned to you, it will show up here.' };
  }
  return { title: 'No notifications yet', body: 'Mentions and feedback assigned to you will show up here.' };
 }

 async function toggleRead(item: Item) {
  error = '';
  busyId = item._id;
  try {
   await api('notifications/' + item._id, 'PATCH', { read: !item.readAt });
   await invalidate('app:notifications');
  } catch (e) {
   error = (e as Error).message || 'Could not update notification.';
  } finally {
   busyId = '';
  }
 }

 async function markAllRead() {
  if (!unreadCount || markingAll) return;
  error = '';
  markingAll = true;
  try {
   await api('notifications/read-all', 'POST', {});
   await invalidate('app:notifications');
  } catch (e) {
   error = (e as Error).message || 'Could not mark all notifications as read.';
  } finally {
   markingAll = false;
  }
 }

 async function openNotification(event: MouseEvent, item: Item) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  if (item.readAt) return;
  event.preventDefault();
  error = '';
  busyId = item._id;
  try {
   await api('notifications/' + item._id, 'PATCH', { read: true });
   await invalidate('app:notifications');
  } catch {
   // Still navigate even if marking read failed transiently.
  } finally {
   busyId = '';
  }
  await goto(inboxUrl(item.reportId));
 }
</script>

<div class="notifications-toolbar">
 <nav class="filter-tabs" aria-label="Notification filters">
  {#each filters as tab}
   <a
    href={filterHref(tab.id)}
    class="filter-tab"
    class:active={filter === tab.id}
    aria-current={filter === tab.id ? 'page' : undefined}
   >
    <span>{tab.label}</span>
    {#if tab.id === 'unread' && unreadCount > 0}
     <b class="tab-count">{unreadCount}</b>
    {/if}
   </a>
  {/each}
 </nav>

 <button
  type="button"
  class="secondary mark-all-btn"
  disabled={!unreadCount || markingAll}
  onclick={markAllRead}
 >
  {markingAll ? 'Marking read…' : 'Mark all as read'}
 </button>
</div>

{#if error}
 <p class="error" role="alert">{error}</p>
{/if}

{#if notifications.length}
 <section class="notifications-list" aria-label="Notifications list">
  {#each notifications as item (item._id)}
   <article class="notification-row" class:unread={!item.readAt}>
    <div class="notification-indicator" aria-hidden="true">
     {#if !item.readAt}
      <span class="unread-dot"></span>
     {/if}
    </div>

    <div class="notification-avatar">
     {#if item.actorId}
      <a class="actor-avatar-link" href={'/users/' + item.actorId} aria-label={actorName(item)}>
       <UserAvatar user={actorUser(item)} size={32} />
      </a>
     {:else}
      <UserAvatar user={actorUser(item)} size={32} />
     {/if}
    </div>

    <div class="notification-body">
     <div class="notification-headline">
      <span class="kind-pill" class:mention={item.kind === 'mention'} class:assignment={item.kind === 'assignment'}>
       {item.kind === 'mention' ? 'Mentioned' : 'Assigned'}
      </span>
      <p class="notification-summary">
       {#if item.actorId}
        <a class="actor-link" href={'/users/' + item.actorId}>{actorName(item)}</a>
       {:else}
        <strong>{actorName(item)}</strong>
       {/if}
       {#if item.kind === 'mention'}
        {' '}mentioned you on{' '}
        <a
         class="report-link"
         href={inboxUrl(item.reportId)}
         onclick={(e) => openNotification(e, item)}
        >{item.reportTitle}</a>
       {:else}
        {' '}assigned{' '}
        <a
         class="report-link"
         href={inboxUrl(item.reportId)}
         onclick={(e) => openNotification(e, item)}
        >{item.reportTitle}</a>
        {' '}to you
       {/if}
      </p>
     </div>

     {#if item.kind === 'mention' && item.commentBody}
      <blockquote class="comment-excerpt">
       <MentionText body={item.commentBody} mentions={item.mentions || []} />
      </blockquote>
     {/if}

     <div class="notification-meta">
      <span>{projectName(item)}</span>
      {#if item.reportStatus}
       <span class="badge {item.reportStatus}">{item.reportStatus.replace('_', ' ')}</span>
      {/if}
      <time datetime={item.createdAt}>{formatDate(item.createdAt)}</time>
     </div>
    </div>

    <div class="notification-actions">
     <button
      type="button"
      class="secondary read-toggle"
      disabled={busyId === item._id || markingAll}
      onclick={() => toggleRead(item)}
     >
      {item.readAt ? 'Mark unread' : 'Mark read'}
     </button>
    </div>
   </article>
  {/each}
 </section>

 {#if total > limit}
  <nav class="notifications-pagination" aria-label="Notifications pages">
   {#if pageNumber > 1}
    <a class="secondary" href={filterHref(filter, pageNumber - 1)}>Previous</a>
   {/if}
   <span class="muted">Page {pageNumber} of {totalPages}</span>
   {#if pageNumber < totalPages}
    <a class="secondary" href={filterHref(filter, pageNumber + 1)}>Next</a>
   {/if}
  </nav>
 {/if}
{:else}
 {@const copy = emptyCopy(filter)}
 <div class="notifications-empty">
  <div class="empty">
   <div>◈</div>
   <h2>{copy.title}</h2>
   <p>{copy.body}</p>
   {#if filter !== 'all'}
    <a class="secondary" href="/notifications">View all notifications</a>
   {:else}
    <a class="secondary" href="/inbox">Browse feedback</a>
   {/if}
  </div>
 </div>
{/if}

<style>
 .notifications-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 18px;
 }

 .filter-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
 }

 .filter-tab {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 8px 13px;
  border-radius: 8px;
  border: 1px solid var(--fn-border);
  background: var(--fn-surface);
  color: var(--fn-muted);
  font-size: 13px;
  font-weight: 600;
  text-decoration: none;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
 }

 .filter-tab:hover {
  background: var(--fn-soft);
  color: var(--fn-ink);
 }

 .filter-tab.active {
  background: var(--fn-soft);
  border-color: var(--fn-accent);
  color: var(--fn-accent-ink);
 }

 .tab-count {
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--fn-accent);
  color: var(--fn-accent-contrast, #ffffff);
 }

 .mark-all-btn {
  padding: 8px 14px;
  font-size: 13px;
  white-space: nowrap;
 }

 .notifications-list {
  background: var(--fn-surface);
  border: 1px solid var(--fn-border);
  border-radius: 12px;
  overflow: hidden;
 }

 .notification-row {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 18px 20px;
  border-bottom: 1px solid var(--fn-border);
  background: var(--fn-surface);
 }

 .notification-row:last-child {
  border-bottom: 0;
 }

 .notification-row.unread {
  background: color-mix(in srgb, var(--fn-soft) 50%, var(--fn-surface));
  box-shadow: inset 3px 0 var(--fn-accent);
 }

 .notification-indicator {
  width: 10px;
  padding-top: 7px;
  flex-shrink: 0;
  display: flex;
  justify-content: center;
 }

 .unread-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--fn-accent);
 }

 .notification-avatar {
  flex-shrink: 0;
  padding-top: 1px;
 }

 .actor-avatar-link {
  display: inline-flex;
  border-radius: 50%;
  text-decoration: none;
 }

 .notification-body {
  flex: 1;
  min-width: 0;
 }

 .notification-headline {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
 }

 .kind-pill {
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  padding: 4px 8px;
  border-radius: 999px;
  white-space: nowrap;
  flex-shrink: 0;
 }

 .kind-pill.mention {
  background: var(--fn-info-bg);
  color: var(--fn-info-ink);
 }

 .kind-pill.assignment {
  background: var(--fn-warning-bg);
  color: var(--fn-warning-ink);
 }

 .notification-summary {
  margin: 0;
  color: var(--fn-ink);
  line-height: 1.45;
  overflow-wrap: anywhere;
 }

 .actor-link {
  color: var(--fn-ink);
  font-weight: 600;
  text-decoration: none;
 }

 .actor-link:hover {
  text-decoration: underline;
 }

 .report-link {
  color: var(--fn-accent-ink);
  font-weight: 600;
  text-decoration: none;
 }

 .report-link:hover {
  text-decoration: underline;
 }

 .comment-excerpt {
  margin: 10px 0 0;
  padding: 10px 12px;
  border-left: 2px solid var(--fn-border);
  border-radius: 0 8px 8px 0;
  background: var(--fn-canvas);
  color: var(--fn-body);
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
 }

 .notification-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 10px;
  font-size: 12px;
  color: var(--fn-muted);
 }

 .notification-actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
 }

 .read-toggle {
  padding: 7px 11px;
  font-size: 12px;
  white-space: nowrap;
 }

 .notifications-pagination {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-top: 20px;
 }

 .notifications-empty {
  background: var(--fn-surface);
  border: 1px solid var(--fn-border);
  border-radius: 12px;
 }

 @media (max-width: 700px) {
  .notification-row {
   flex-wrap: wrap;
   padding: 16px;
   gap: 10px;
  }

  .notification-actions {
   width: 100%;
   padding-left: 20px;
  }
 }
</style>
