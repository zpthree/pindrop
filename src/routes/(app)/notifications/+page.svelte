<script lang="ts">
 import Pagination from '#lib/app/Pagination.svelte';
 import EmptyState from '#lib/app/EmptyState.svelte';
 import StatusBadge from '#lib/app/StatusBadge.svelte';
 import { formatDate, projectName } from '#lib/app/feedback.ts';
 import { beforeNavigate, goto, invalidate } from '$app/navigation';
 import CommentMarkdown from '#lib/CommentMarkdown.svelte';
 import UserAvatar from '#lib/UserAvatar.svelte';
 import { api, issuesUrl } from '#lib/app/api.ts';

 export let data;

 type Item = Record<string, any>;

 let pending = new Set<string>();
 let navigation = 0;
 beforeNavigate(() => { navigation++; });

 function begin(id: string) {
  if (pending.has(id) || markingAll) return false;
  pending = new Set(pending).add(id);
  return true;
 }
 function finish(id: string) {
  pending.delete(id);
  pending = new Set(pending);
 }
 let markingAll = false;
 let error = '';

 $: notifications = data.notifications || [];
 $: total = data.total || 0;
 $: unreadCount = data.unreadCount || 0;
 $: filter = data.filter || 'all';
 $: pageNumber = data.page || 1;
 $: limit = data.limit || 50;
 $: projects = data.projects || [];
 $: users = data.users || [];

 const filters = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'mention', label: 'Mentions' },
  { id: 'assignment', label: 'Assignments' },
  { id: 'newIssue', label: 'New issues' }
 ] as const;

 function notificationUrl(item:Item) {
  return issuesUrl(item.reportId)+(item.commentId?'?comment='+item.commentId+'#comment-'+item.commentId:'');
 }

 function filterHref(id: string) {
  return id === 'all' ? '/notifications' : '/notifications?filter=' + id;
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
  if (currentFilter === 'newIssue') {
   return { title: 'No new issues yet', body: 'Turn on New issues under Account settings → Email notifications to follow all projects.' };
  }
  return { title: 'No notifications yet', body: 'Mentions, assignments, and new issue alerts will show up here.' };
 }

 async function toggleRead(item: Item) {
  if (!begin(item._id)) return;
  error = '';
  try {
   await api('notifications/' + item._id, 'PATCH', { read: !item.readAt });
   await invalidate('app:notifications');
  } catch (e) {
   error = (e as Error).message || 'Could not update notification.';
  } finally {
   finish(item._id);
  }
 }

 async function markAllRead() {
  if (!unreadCount || markingAll || pending.size > 0) return;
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
  if (!begin(item._id)) return;
  const current = ++navigation;
  error = '';
  try {
   await api('notifications/' + item._id, 'PATCH', { read: true });
  } catch {
   // Still navigate even if marking read failed transiently.
  } finally {
   finish(item._id);
  }
  if (current === navigation) await goto(notificationUrl(item), { invalidate: ['app:notifications'] });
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

 <a class="preferences" href="/settings/email-notifications">Email preferences</a>
 <button
  type="button"
  class="secondary mark-all-btn"
  disabled={!unreadCount || markingAll || pending.size > 0}
  onclick={markAllRead}
 >
  {markingAll ? 'Marking read…' : 'Mark all as read'}
 </button>
</div>

{#if error}
 <p class="error" role="alert">{error}</p>
{/if}

{#if notifications.length}
 <section class="panel notifications-list" aria-label="Notifications list">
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
      <span class="badge" class:mention={item.kind === 'mention'}>
       {item.kind === 'mention' ? 'Mentioned' : item.kind === 'newIssue' ? 'New issue' : 'Assigned'}
      </span>
      <p class="notification-summary">
       {#if item.actorId}
        <a class="actor-link" href={'/users/' + item.actorId}>{actorName(item)}</a>
       {:else}
        <strong>{actorName(item)}</strong>
       {/if}
       {item.kind === 'mention' ? ' mentioned you on ' : item.kind === 'newIssue' ? ' submitted ' : ' assigned '}
       <a class="report-link" href={notificationUrl(item)} onclick={(e) => openNotification(e, item)}>{item.reportTitle}</a>
       {#if item.kind === 'assignment'}{' '}to you{/if}
      </p>
     </div>

     {#if item.kind === 'mention' && item.commentBody}
      <blockquote class="comment-excerpt">
       <CommentMarkdown linkImages docId={item._id} body={item.commentBody} mentions={item.mentions || []} />
      </blockquote>
     {/if}

     <div class="notification-meta">
      <span>{item.projectName || projectName(projects, item.projectId)}</span>
      {#if item.reportStatus}
       <StatusBadge status={item.reportStatus} />
      {/if}
      <time datetime={item.createdAt}>{formatDate(item.createdAt)}</time>
     </div>
    </div>

    <div class="notification-actions">
     <button
      type="button"
      class="secondary read-toggle"
      disabled={pending.has(item._id) || markingAll}
      onclick={() => toggleRead(item)}
     >
      {item.readAt ? 'Mark unread' : 'Mark read'}
     </button>
    </div>
   </article>
  {/each}
 </section>

 <Pagination label="Notifications pages" current={pageNumber} {total} pageSize={limit} />
{:else}
 {@const copy = emptyCopy(filter)}
 <EmptyState title={copy.title} body={copy.body} showGlyph={!data.branding?.logoUrl}>
  {#if filter !== 'all'}
   <a class="secondary" href="/notifications">View all notifications</a>
  {:else}
   <a class="secondary" href="/issues">Browse feedback</a>
  {/if}
 </EmptyState>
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
  border-radius: var(--fn-radius);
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

 .preferences { margin-left:auto; font-size:13px }

 .mark-all-btn {
  padding: 8px 14px;
  font-size: 13px;
  white-space: nowrap;
 }

 .notifications-list {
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
