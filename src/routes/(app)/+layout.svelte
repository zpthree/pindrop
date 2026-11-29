<script lang="ts">
 import '$lib/app/dashboard.css';
 import '$lib/neutral-sidebar.css';
 import { onMount } from 'svelte';
 import { page } from '$app/stores';
 import { afterNavigate, invalidate } from '$app/navigation';
 import ReviewRequestDialog from '$lib/ReviewRequestDialog.svelte';
 import NewFeedback from '$lib/app/NewFeedback.svelte';
 import BrandMark from '$lib/BrandMark.svelte';
 import NotificationBell from '$lib/NotificationBell.svelte';
 import ProfileMenu from '$lib/ProfileMenu.svelte';
 import { DEFAULT_BRANDING } from '$lib/branding';

 export let data;
 let showReview = false, reviewProject = '', showNew = false;
 let unreadNotifications = 0;

 $: branding = data.branding ?? DEFAULT_BRANDING;
 $: user = data.user;
 $: projects = data.projects;
 $: unreadNotifications = data.unreadNotifications ?? 0;
 $: reports = $page.data.reports || [];
 $: projectId = $page.url.searchParams.get('projectId') || '';
 $: pathname = $page.url.pathname;
 $: view = pathname.startsWith('/inbox') ? 'feedback' : pathname.split('/')[1];
 $: isFeedbackDetail = view === 'feedback' && Boolean($page.params.id);
 $: isFeedbackList = view === 'feedback' && !isFeedbackDetail;
 $: settingsPage = view === 'settings' ? pathname.split('/')[2] || '' : '';

 $: pageTitle =
  view === 'feedback'
   ? 'Feedback'
   : view === 'notifications'
    ? 'Notifications'
    : view === 'projects'
     ? 'Projects'
     : view === 'settings'
      ? settingsPage === 'profile'
       ? 'Profile'
       : settingsPage === 'appearance'
        ? 'Appearance'
        : settingsPage === 'white-labeling'
         ? 'White-labeling'
         : settingsPage === 'api-access'
          ? 'API access'
          : settingsPage === 'devices'
           ? 'Browser devices'
           : settingsPage === 'invitations'
            ? 'Invitations'
            : 'Settings'
      : view === 'users'
       ? 'User profile'
       : 'Settings';

 $: headingTitle =
  view === 'feedback'
   ? 'All feedback'
   : view === 'notifications'
    ? 'Notifications'
    : view === 'projects'
     ? 'Projects'
     : view === 'settings'
      ? 'Settings'
      : view === 'users'
       ? 'User profile'
       : 'Settings';

 $: headingSubtitle =
  view === 'feedback'
   ? 'Track, filter, and respond to feedback across your projects.'
   : view === 'notifications'
    ? 'Mentions and feedback assigned to you.'
    : view === 'projects'
     ? 'Keep each product and its allowed origins together.'
     : view === 'settings'
      ? 'Manage your profile, workspace branding, API access, and browser devices.'
      : 'Projects and feedback this person participates in.';

 afterNavigate(() => {
  showReview = false;
  showNew = false;
 });

 onMount(() => {
  let lastCheck = Date.now();
  const refreshCount = async () => {
   if (document.visibilityState !== 'visible') return;
   const now = Date.now();
   if (now - lastCheck < 10_000) return;
   lastCheck = now;
   try {
    const response = await fetch('/api/notifications/unread-count');
    if (!response.ok) return;
    const payload = await response.json();
    if (typeof payload.unreadCount === 'number' && payload.unreadCount !== unreadNotifications) {
     unreadNotifications = payload.unreadCount;
    }
   } catch {}
  };
  const onVisible = () => {
   if (document.visibilityState === 'visible') void refreshCount();
  };
  const timer = window.setInterval(() => void refreshCount(), 60_000);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
   window.clearInterval(timer);
   document.removeEventListener('visibilitychange', onVisible);
  };
 });
</script>

<svelte:head>
 <title>{pageTitle} · {branding.appName}</title>
 <meta name="referrer" content="no-referrer" />
</svelte:head>

<div class="dashboard">
 <div class="app">
  <header class="app-topbar">
   <div class="topbar-brand">
    <a href="/inbox" class="brand-link" aria-label={`${branding.appName} home`}>
     <span class="brand"><BrandMark {branding} size="sm" /></span>
    </a>
    {#if branding.workspaceLabel}
     <span class="workspace-badge">{branding.workspaceLabel}</span>
    {/if}
   </div>

   <nav class="primary-nav" aria-label="Primary navigation">
    <a href="/inbox" class:active={view === 'feedback'} aria-current={isFeedbackList ? 'page' : undefined}>
     <span>All feedback</span>
     {#if isFeedbackList && Array.isArray($page.data.reports)}<b class="nav-count">{reports.length}</b>{/if}
    </a>
    <a href="/projects" class:active={view === 'projects'} aria-current={view === 'projects' ? 'page' : undefined}>
     <span>Projects</span>
    </a>
   </nav>

   {#if view === 'feedback'}
    <div class="topbar-actions">
     {#if user.role === 'admin'}
      <button
       class="secondary"
       disabled={!projects.length}
       onclick={() => {
        reviewProject = projectId || projects[0]?._id || '';
        showReview = true;
       }}
      >Request review</button>
     {/if}
     <button onclick={() => { showNew = true; }}>New feedback</button>
    </div>
   {/if}

   <div class="topbar-end">
    <NotificationBell unreadCount={unreadNotifications} active={view === 'notifications'} />
    <ProfileMenu {user} active={view === 'settings'} />
   </div>
  </header>

  <main class="content" class:feedback-content={isFeedbackList} class:settings-content={view === 'settings'}>
   {#if view !== 'settings' && !isFeedbackDetail}
    <header class="page-header">
     <div>
      <span class="eyebrow">WORKSPACE / {view.toUpperCase()}</span>
      <h1>{headingTitle}</h1>
      <p>{headingSubtitle}</p>
     </div>
    </header>
   {/if}

   <slot />
  </main>
 </div>

 {#if showReview && user.role === 'admin'}
  <ReviewRequestDialog
   {projects}
   initialProject={reviewProject}
   onClose={() => (showReview = false)}
   onSent={() => void invalidate('app:workspace')}
  />
 {/if}
 {#if showNew}
  <NewFeedback
   {projects}
   initialProject={projectId}
   search={$page.url.search}
   onClose={() => (showNew = false)}
  />
 {/if}
</div>
