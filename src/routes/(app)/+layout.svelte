<script lang="ts">
 import ConfirmationDialog, { provideConfirmation } from '#lib/app/ConfirmationDialog.svelte';
 import SiteFooter from '#lib/SiteFooter.svelte';
 import { pageHeader } from '#lib/app/navigation.ts';
 import '#lib/app/dashboard.css';
 import { onMount } from 'svelte';
 import { page } from '$app/state';
 import { toStore } from 'svelte/store';
 import { afterNavigate, invalidate } from '$app/navigation';
 import ReviewRequestDialog from '#lib/ReviewRequestDialog.svelte';
 import NewProject from '#lib/app/NewProject.svelte';
 import NewProof from '#lib/app/NewProof.svelte';
 import NewFeedback from '#lib/app/NewFeedback.svelte';
 import AppHeader from '#lib/app/AppHeader.svelte';
 import NotificationBell from '#lib/NotificationBell.svelte';
 import ProfileMenu from '#lib/ProfileMenu.svelte';
 import { DEFAULT_BRANDING } from '#lib/branding.ts';

 let confirmation: ConfirmationDialog;
 provideConfirmation(options => confirmation.ask(options));

 const pageUrl = toStore(() => page.url);
 const reportId = toStore(() => page.params.id);

 export let data;
 let showReview = false, reviewProject = '', showNew = false;
 let showNewProject = false;
 let showNewProof = false;
 let loadedCount = data.notificationsMeta;
 let unreadNotifications = loadedCount.unreadCount;

 $: branding = data.branding ?? DEFAULT_BRANDING;
 $: user = data.user;
 $: projects = data.projects;
 // A child navigation can replace data without reloading the layout.
 $: if (loadedCount !== data.notificationsMeta) {
  loadedCount = data.notificationsMeta;
  unreadNotifications = loadedCount.unreadCount;
 }
 $: pathname = $pageUrl.pathname;
 $: view = pathname.startsWith('/inbox') ? 'feedback' : pathname.split('/')[1];
 $: isFeedbackDetail = view === 'feedback' && Boolean($reportId);
 $: isFeedbackList = view === 'feedback' && !isFeedbackDetail;
 $: isProofDetail = view === 'proofs' && Boolean($reportId);
 $: isProofsList = view === 'proofs' && !isProofDetail;
 $: isFullscreenFileViewer = pathname.startsWith('/folders/view/');
 $: projectId = $pageUrl.searchParams.get('projectId') || (isFeedbackList ? user?.feedbackView?.projectId || '' : '');
 $: header = pageHeader(view, pathname);

 afterNavigate(() => {
  showReview = false;
  showNew = false;
  showNewProject = false;
  showNewProof = false;
 });

 onMount(() => {
  let lastCheck = Date.now();
  const refreshCount = async () => {
   if (document.visibilityState !== 'visible') return;
   const now = Date.now();
   if (now - lastCheck < 10_000) return;
   lastCheck = now;
   const startedWith = loadedCount;
   try {
    const response = await fetch('/api/notifications/unread-count');
    if (response.status === 402) {
     location.replace('/billing?next=' + encodeURIComponent(location.pathname + location.search));
     return;
    }
    if (!response.ok) return;
    const payload = await response.json();
    if (startedWith !== loadedCount) return;
    if (typeof payload.unreadCount === 'number' && payload.unreadCount !== unreadNotifications) {
     if (view === 'notifications') await invalidate('app:notifications');
     else unreadNotifications = payload.unreadCount;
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
 <title>{header.title} · {branding.appName}</title>
 <meta name="referrer" content="no-referrer" />
</svelte:head>

<div class="dashboard" class:fullscreen-viewer={isFullscreenFileViewer}>
 <ConfirmationDialog bind:this={confirmation} />
 {#if isFullscreenFileViewer}
  <slot />
 {:else}
 <div class="app">
  <AppHeader {branding} {view} {isFeedbackList} {isProofsList} feedbackTotal={data.feedbackTotal} proofsTotal={data.proofsTotal ?? 0}>
   <svelte:fragment slot="actions">
    {#if view === 'projects' && user.role === 'admin'}
     <button onclick={() => showNewProject = true}>New project</button>
    {:else if view === 'proofs'}
     <button
      disabled={!projects.length}
      onclick={() => {
       reviewProject = projectId || projects[0]?._id || '';
       showNewProof = true;
      }}
     >New proof</button>
    {:else if view === 'feedback'}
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
    {/if}
   </svelte:fragment>
   <NotificationBell unreadCount={unreadNotifications} active={view === 'notifications'} />
   <ProfileMenu {user} showBilling={data.showBilling} siteOwner={data.siteOwner} active={view === 'settings'} />
  </AppHeader>

  <main class="content" class:list-content={isFeedbackList || isProofsList || view === 'projects' || view === 'folders'} class:settings-content={view === 'settings'}>
   {#if view !== 'settings' && view !== 'folders' && !isFeedbackDetail && !isProofDetail}
    <header class="page-header">
     <div>
      <h1>{header.heading ?? header.title}</h1>
      <p>{header.subtitle}</p>
     </div>
    </header>
   {/if}

   <slot />
  </main>
  <SiteFooter {branding} />
 </div>
 {/if}

 {#if showReview && user.role === 'admin'}
  <ReviewRequestDialog
   {projects}
   initialProject={reviewProject}
   onClose={() => (showReview = false)}
   onSent={() => void invalidate('app:workspace')}
  />
 {/if}
 {#if showNewProject && user.role === 'admin'}
  <NewProject onClose={() => showNewProject = false} />
 {/if}
 {#if showNewProof}
  <NewProof
   canUpload={user.role === 'admin'}
   organizationId={data.organization.id}
   {projects}
   initialProject={reviewProject}
   onClose={() => showNewProof = false}
   onCreated={() => void invalidate('app:workspace')}
  />
 {/if}
 {#if showNew}
  <NewFeedback
   {projects}
   initialProject={projectId}
   search={$pageUrl.search}
   onClose={() => (showNew = false)}
  />
 {/if}
</div>
