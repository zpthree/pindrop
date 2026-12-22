<script lang="ts">
 import PageLink from '#lib/PageLink.svelte';
 import { onDestroy } from 'svelte';
 import { useConfirmation } from '#lib/app/ConfirmationDialog.svelte';
 import {
  type CommentAction,
  assigneeIds,
  formatDate,
  pendingApproverIds,
  projectName,
  proofResolveBlockReason,
  reportApprovals,
  requiredApproverIds,
  statusLabels
 } from '#lib/app/feedback.ts';
 import { createFormAction } from '#lib/app/action.ts';
 import CommentComposer from '#lib/app/CommentComposer.svelte';
 import LinkedIssues from '#lib/app/LinkedIssues.svelte';
 import RequestedChanges from '#lib/app/RequestedChanges.svelte';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import NewFeedback from '#lib/app/NewFeedback.svelte';
 import ReviewRequestDialog from '#lib/ReviewRequestDialog.svelte';
 import CommentMarkdown from '#lib/CommentMarkdown.svelte';
 import CommentReactions from '#lib/CommentReactions.svelte';
 import { toggleReactionLocally, type CommentReactionKey, type CommentReactions as CommentReactionsMap } from '#lib/reactions.ts';
 import UserAvatar from '#lib/UserAvatar.svelte';
 import AssigneePicker from '#lib/AssigneePicker.svelte';
 import { page } from '$app/state';
 import { toStore } from 'svelte/store';
 import { goto, invalidate } from '$app/navigation';
 import { searchSelect } from '#lib/search-select.ts';
 import ProofFileUploader from '#lib/app/ProofFileUploader.svelte';
 import ProofFileRevisions from '#lib/files/components/ProofFileRevisions.svelte';
 import ProofConnectedFilesList from '#lib/files/components/ProofConnectedFilesList.svelte';
 import { isFilePickerSupported, isFileSystemAccessSupported } from '#lib/files/handles-db.ts';
 import { normalizeProofPage, proofPageLabel, proofUploadId, type ProofUpload } from '#lib/app/proof-pages.ts';
 import { fileViewerUrl, indexProofRevisions, type ProofFileRevision } from '#lib/file-feedback.ts';
 import { api, threadSearch } from '#lib/app/api.ts';
 import { reviewTarget } from '#lib/review-target.ts';
 import { reviewPageHref } from '#lib/review-email.ts';

 const ask = useConfirmation();
 const pageUrl = toStore(() => page.url);

 export let data;
 type Item = Record<string, any>;

 let proofId = '';
 let statusSync = 0;
 let pageFilter = '';
 let showNewIssue = false;
 let showReviewRequest = false;
 let replyingTo: Item | null = null;
 let editingId = '';
 let editingRevision = 0;
 const deletion = createFormAction();
 let deletingId = '';
 let changeAction = createFormAction();
 let changeCommentId = '';
 let reactionOverrides: Record<string, CommentReactionsMap> = {};
 let reactionBusy: Record<string, boolean> = {};
 let reactionErrors: Record<string, string> = {};
 const issueAction = createFormAction();
 const notesAction = createFormAction();
 const pagesAction = createFormAction();
 const action = createFormAction();
 let editingNotes = false;
 let notesDraft = '';
 let addingPages = false;
 let newPagesText = '';
 let pendingUploads: ProofUpload[] = [];
 let uploadingFiles = false;
 let uploadError = '';
 let connectedFilesRef: ProofConnectedFilesList;
 $: newUrls = newPagesText.split('\n').map(reviewTarget).filter(Boolean);

 $: selected = data.detail.proof;
 $: histories = indexProofRevisions(selected.fileRevisions);
 $: proofConnections = data.detail.connections || [];
 $: proofConnectedFiles = data.detail.connectedFiles || [];
 $: totalProofItems = (selected.pages?.length || 0) + (selected.connectedFileCount || 0);
 $: linkedIssues = (data.detail.linkedIssues || []) as Item[];
 $: issuesByTarget = groupIssues(linkedIssues, histories, $pageUrl.origin);
 $: fileFilter = /^file:[a-f0-9]{24}$/.test(pageFilter);
 $: if (/^file:[a-f0-9]{24}$/.test(pageFilter) && !proofConnectedFiles.some((f: Item) => 'file:' + f._id === pageFilter)) pageFilter = '';
 $: filteredIssues = pageFilter ? issuesByTarget.get(pageFilter) || [] : linkedIssues;
 $: openIssuesCount = linkedIssues.filter((i: Item) => i.status !== 'resolved').length;
 $: offset = data.detail.commentOffset;
 $: limit = data.detail.commentLimit;
 $: activity = data.detail.activity || [];
 // RequestedChanges uses apiSubmitted to render Markdown images as links.
 $: requestedChanges = (data.detail.requestedChanges || []).map((item: Item) =>
  item.unverifiedAuthor ? { ...item, apiSubmitted: true } : item
 );
 $: openChangesCount = requestedChanges.filter((item: Item) => !item.changeResolvedAt).length;
 $: mentionable = data.detail.mentionable || [];
 $: invitation = data.detail.invitation;
 $: if (selected._id !== proofId) {
  proofId = selected._id;
  statusSync = 0;
  showNewIssue = false;
  showReviewRequest = false;
  pageFilter = '';
  editingId = '';
  deletingId = '';
  deletion.clear();
  clearHighlight();
  changeAction = createFormAction();
  changeCommentId = '';
  replyingTo = null;
  action.clear();
  issueAction.clear();
  notesAction.clear();
  pagesAction.clear();
  editingNotes = false;
  reactionOverrides = {};
  reactionBusy = {};
  reactionErrors = {};
  addingPages = false;
  newPagesText = '';
  pendingUploads = [];
  uploadingFiles = false;
  uploadError = '';
 }
 $: users = data.users;
 $: creator = users.find((u: Item) => u._id === selected.createdBy) || null;
 $: assignableUsers = users.filter((u: Item) => !u.reviewer);
 $: activeMemberIds = new Set(assignableUsers.filter((u: Item) => !u.guest).map((u: Item) => u._id));
 $: projects = data.projects;
 $: widgetEnabled = projects.find((item: Item) => item._id === selected.projectId)?.visitorFeedback === true;
 $: userEmail = !data.detail.guest && data.user?.email ? data.user.email : undefined;
 $: selectedAssigneeIds = assigneeIds(selected);
 $: selectedRequiredIds = requiredApproverIds(selected);
 $: selectedApprovals = reportApprovals(selected);
 $: pendingIds = pendingApproverIds(selected);
 $: resolveBlockReason = proofResolveBlockReason(openIssuesCount, openChangesCount, pendingIds.length);
 $: resolveBlocked = selected.status !== 'resolved' && Boolean(resolveBlockReason);
 $: myApprovalRequired = selectedRequiredIds.includes(data.user._id);
 $: myApproval = selectedApprovals.find((entry) => entry.userId === data.user._id) || null;

 function activityUrl(offset = 0) {
  const query = threadSearch($pageUrl.search, offset);
  return '/proofs/' + selected._id + (query ? '?' + query : '') + '#conversation';
 }

 function groupIssues(issues: Item[], histories: Map<string, ProofFileRevision[]>, origin: string) {
  const groups = new Map<string, Item[]>();
  for (const issue of issues) {
   const id = issue.fileFeedback?.fileId || proofUploadId(issue.page, origin);
   const latest = histories.get(id)?.at(-1);
   const key = latest
    ? latest.source === 'local' ? 'file:' + latest.fileId : origin + '/files/' + latest.fileId
    : issue.fileFeedback && issue.fileFeedback.source !== 'upload' ? 'file:' + id : normalizeProofPage(issue.page, origin);
   const group = groups.get(key) ?? [];
   group.push(issue);
   groups.set(key, group);
  }
  return groups;
 }

 async function revisionSaved() {
  pageFilter = '';
  await Promise.all([invalidate('app:proof-detail'), invalidate('app:workspace'), invalidate('app:proofs')]);
 }

 const userById = (id: string) => users.find((u: Item) => u._id === id) || null;
 const person = (id: string) => {
  const found = userById(id);
  return found?.guest
   ? (found.name || 'Guest') + ' · Visitor'
   : found?.name || found?.username || found?.email || 'Unknown user';
 };

 async function update(values: Item) {
  await api('proofs/' + selected._id, 'PATCH', values);
  await invalidate('app:proof-detail');
  await invalidate('app:workspace');
 }

 function startEditingNotes() {
  notesDraft = selected.notes || '';
  notesAction.clear();
  editingNotes = true;
 }

 async function saveDescription() {
  await notesAction.run(async () => {
   await update({ notes: notesDraft });
   editingNotes = false;
  });
 }

 async function addPagesAndFiles() {
  if ($pagesAction.busy || uploadingFiles) return;
  const additions = [...newUrls, ...pendingUploads.map(file => file.page)];
  if (!additions.length) return;
  uploadError = '';
  await pagesAction.run(async () => {
   const mergedPages = [...(selected.pages || []), ...additions];
   const mergedLabels = {
    ...(selected.fileLabels || {}),
    ...Object.fromEntries(pendingUploads.map(file => [file.id, file.label.trim()]))
   };
   await update({ pages: mergedPages, fileLabels: mergedLabels });
   newPagesText = '';
   pendingUploads = [];
   uploadError = '';
   addingPages = false;
  });
 }

 async function removePage(target: string) {
  if ((selected.pages?.length || 0) <= 1) return;
  await pagesAction.run(async () => {
   const remaining = (selected.pages || []).filter((p: string) => p !== target);
   await update({ pages: remaining });
   if (pageFilter === normalizeProofPage(target, $pageUrl.origin)) pageFilter = '';
  });
 }

 async function toggleIssueStatus(reportId: string, done: boolean) {
  await issueAction.run(async () => {
   await api('reports/' + reportId, 'PATCH', { status: done ? 'resolved' : 'open' });
   await Promise.all([
    invalidate('app:proof-detail'),
    invalidate('app:proofs'),
    invalidate('app:workspace')
   ]);
  });
 }

 function issueTargetLabel(issue: Item) {
  const id = issue.fileFeedback?.fileId || proofUploadId(issue.page, $pageUrl.origin);
  const revision = histories.get(id)?.find(rev => rev.fileId === id);
  if (revision) return revision.name + ' · Revision ' + revision.number;
  if (proofUploadId(issue.page, $pageUrl.origin)) {
   return proofPageLabel(issue.page, $pageUrl.origin, selected.fileLabels);
  }
  return issue.fileFeedback?.relativePath || proofPageLabel(issue.page, $pageUrl.origin, selected.fileLabels);
 }

 let highlightedCommentId = '';
 let highlightTimer: ReturnType<typeof setTimeout> | undefined;

 function clearHighlight() {
  clearTimeout(highlightTimer);
  highlightedCommentId = '';
 }
 onDestroy(clearHighlight);

 function toggleRequestedChange(commentId: string, done: boolean, fromComment = false) {
  const targetId = selected._id;
  return changeAction.run(async () => {
   changeCommentId = fromComment ? commentId : '';
   await api('proofs/' + targetId + '/comments/' + commentId + '/change', 'POST', { done });
   if (selected._id === targetId) await Promise.all([invalidate('app:proof-detail'), invalidate('app:proofs')]);
  });
 }

 function jumpToComment(commentId: string) {
  const el = document.getElementById('comment-' + commentId);
  if (el) {
   el.scrollIntoView({ behavior: 'smooth', block: 'center' });
   highlightedCommentId = commentId;
   clearTimeout(highlightTimer);
   highlightTimer = setTimeout(() => {
    if (highlightedCommentId === commentId) highlightedCommentId = '';
   }, 1400);
   return;
  }
  const params = new URLSearchParams($pageUrl.search);
  params.delete('commentOffset');
  params.set('comment', commentId);
  void goto('/proofs/' + selected._id + '?' + params.toString() + '#comment-' + commentId);
 }

 function toggleRequiredApprover(userId: string, required: boolean) {
  if (required && !activeMemberIds.has(userId)) return;
  const activeRequired = selectedRequiredIds.filter((id) => activeMemberIds.has(id));
  const next = required
   ? (activeRequired.includes(userId) ? activeRequired : [...activeRequired, userId])
   : activeRequired.filter((id) => id !== userId);
  return action.run(() => update({ requiredApproverIds: next }));
 }

 function setMyApproval(approved: boolean) {
  return action.run(async () => {
   await api('proofs/' + selected._id + '/approval', 'POST', { approved });
   await invalidate('app:proof-detail');
  });
 }

 function changeStatus(select: HTMLSelectElement) {
  if ($action.busy) return;
  const previous = selected.status;
  void action.run(async () => {
   try { await update({ status: select.value }); }
   catch (cause) {
    select.value = previous;
    statusSync += 1;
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
  await api('proofs/' + selected._id + '/comments/' + id, 'PATCH', { body, revision: editingRevision });
  await invalidate('app:proof-detail');
  if (editingId === id) editingId = '';
 }

 async function removeComment(id: string) {
  if (!await ask({
   title: 'Delete this comment?',
   message: 'Replies will be kept. You can’t undo this action.',
   label: 'Delete comment'
  })) return;
  deletingId = id;
  deletion.run(async () => {
   await api('proofs/' + selected._id + '/comments/' + id, 'DELETE', {});
   if (replyingTo?._id === id) replyingTo = null;
   await Promise.all([invalidate('app:proof-detail'), invalidate('app:proofs')]);
  });
 }

 async function postComment(body: string, replyToId?: string, commentAction?: CommentAction) {
  const id = selected._id;
  const posted = await api('proofs/' + id + '/comments', 'POST', { body, replyToId, action: commentAction });
  if (id !== selected._id) return;
  const keys = commentAction ? ['app:proof-detail', 'app:proofs'] : ['app:proof-detail'];
  if (offset > 0 && !replyToId) {
   await goto(activityUrl(), { invalidate: keys });
  } else {
   await Promise.all(keys.map(key => invalidate(key)));
  }
  if (replyToId && replyingTo?._id === replyToId) replyingTo = null;
  document.getElementById('comment-' + posted._id)?.scrollIntoView({ block: 'nearest' });
 }

 async function toggleReaction(comment: Item, reaction: CommentReactionKey, active: boolean) {
  const id = selected._id;
  const commentId = comment._id;
  const key = commentId;
  if (reactionBusy[key]) return;
  const hadOverride = Object.hasOwn(reactionOverrides, commentId);
  const previousOverride = reactionOverrides[commentId];
  const current = hadOverride ? previousOverride : comment.reactions;
  reactionOverrides = {
   ...reactionOverrides,
   [commentId]: toggleReactionLocally(current, reaction, data.user._id, active)
  };
  reactionBusy = { ...reactionBusy, [key]: true };
  if (reactionErrors[commentId]) {
   const { [commentId]: _cleared, ...rest } = reactionErrors;
   reactionErrors = rest;
  }
  try {
   const updated = await api(`proofs/${id}/comments/${commentId}/reactions`, 'POST', { reaction, active });
   if (id !== selected._id) return;
   reactionOverrides = { ...reactionOverrides, [commentId]: updated.reactions };
   try {
    await invalidate('app:proof-detail');
   } catch {
    // Keep the server-confirmed reaction if refreshing the thread fails.
    return;
   }
   if (id === selected._id) {
    const { [commentId]: _done, ...rest } = reactionOverrides;
    reactionOverrides = rest;
   }
  } catch (cause) {
   if (id !== selected._id) return;
   if (hadOverride) {
    reactionOverrides = { ...reactionOverrides, [commentId]: previousOverride };
   } else {
    const { [commentId]: _reverted, ...rest } = reactionOverrides;
    reactionOverrides = rest;
   }
   reactionErrors = {
    ...reactionErrors,
    [commentId]: cause instanceof Error ? cause.message : 'Could not update reaction.'
   };
  } finally {
   if (id === selected._id) {
    const { [key]: _done, ...rest } = reactionBusy;
    reactionBusy = rest;
   }
  }
 }
</script>

<svelte:head>
 <title>{selected.title} · {data.branding?.appName || 'pindrop'}</title>
</svelte:head>

{#snippet revisions(fileId: string, name: string)}
 <ProofFileRevisions
  proofId={selected._id} projectId={selected.projectId} organizationId={data.organization.id}
  {fileId} {name} history={histories.get(fileId)}
  canRevise={!data.detail.guest && selected.status !== 'resolved'} canUpload={data.user?.role === 'admin'}
  onSaved={revisionSaved}
 />
{/snippet}

{#key selected._id}
 <article id="proof-detail" class="feedback-detail-page" aria-label="Proof detail">
  <nav class="proof-breadcrumb" aria-label="Breadcrumb">
   <span>{projectName(projects, selected.projectId)}</span>
   <span aria-hidden="true">›</span>
   <a href="/proofs">Proofs</a>
   <span aria-hidden="true">›</span>
   <span>#{selected.proofNumber}</span>
  </nav>

  <div class="detail-grid">
   <header class="detail-header">
    <div class="detail-header-row">
     <h1>{selected.title}</h1>
     <div class="detail-header-actions">
      {#if data.user?.role === 'admin'}
       <button
        type="button"
        class="secondary"
        disabled={selected.status === 'resolved' || !totalProofItems}
        title={selected.status === 'resolved' ? 'Reopen this proof before requesting a review' : totalProofItems ? undefined : 'Add a page, upload a file, or connect a file to create a review guide'}
        onclick={() => showReviewRequest = true}
       >
        Request review
       </button>
      {/if}
      {#if invitation}
       {#if data.user?.role === 'admin'}
        <a class="secondary open-issue" href="/settings/reviews">
         {invitation.active ? 'Review guide active' : 'Review guide inactive'}
        </a>
       {:else}
        <span class="badge environment">
         {invitation.active ? 'Review guide active' : 'Review guide inactive'}
        </span>
       {/if}
      {/if}
     </div>
    </div>
   </header>

   <div class="detail-main">
    {#if editingNotes}
     <form class="inline-editor" onsubmit={(e) => { e.preventDefault(); void saveDescription(); }}>
      <label>
       Description
       <textarea bind:value={notesDraft} rows="4" maxlength="2000" disabled={$notesAction.busy} placeholder="What should reviewers focus on?"></textarea>
      </label>
      <FormMessages error={$notesAction.error} />
      <div class="inline-editor-actions">
       <button type="submit" disabled={$notesAction.busy}>{$notesAction.busy ? 'Saving…' : 'Save description'}</button>
       <button type="button" class="secondary" disabled={$notesAction.busy} onclick={() => { editingNotes = false; notesAction.clear(); }}>Cancel</button>
      </div>
     </form>
    {:else}
     <div class="description-head">
      {#if selected.notes}
       <div class="description">
        <CommentMarkdown docId={'proof-' + selected._id} body={selected.notes} />
       </div>
      {:else}
       <p class="description">No description provided.</p>
      {/if}
      {#if !data.detail.guest}
       <button type="button" class="link-btn" onclick={startEditingNotes}>
        {selected.notes ? 'Edit description' : '+ Add description'}
       </button>
      {/if}
     </div>
    {/if}

    <section class="detail-summary" aria-label="Proof summary">
     <div class="proof-pages">
       <div class="proof-pages-head">
        <h3>Pages &amp; files ({totalProofItems})</h3>
        {#if !data.detail.guest}
         <button type="button" class="link-btn" disabled={$pagesAction.busy || uploadingFiles} onclick={() => { addingPages = !addingPages; pagesAction.clear(); uploadError = ''; }}>
          {addingPages ? 'Cancel' : '+ Add pages or files'}
         </button>
        {/if}
        {#if pageFilter}
         <button type="button" class="link-btn proof-pages-clear" onclick={() => pageFilter = ''}>Show all issues</button>
        {/if}
       </div>

       {#if addingPages && !data.detail.guest}
        <form class="add-pages-box" onsubmit={(e) => { e.preventDefault(); void addPagesAndFiles(); }}>
         <label>
          Page URLs or file paths
          <textarea bind:value={newPagesText} rows="3" maxlength="41000" disabled={$pagesAction.busy} placeholder={'https://example.com/page\n/shared/catalog.pdf'}></textarea>
         </label>
         <small>One website URL, file URL, or absolute path per line. Up to 20 total items per proof.</small>
         <ProofFileUploader
          canUpload={data.user?.role === 'admin'}
          projectId={selected.projectId}
          itemCount={(selected.pages?.length || 0) + pendingUploads.length + newUrls.length}
          busy={$pagesAction.busy}
          bind:uploads={pendingUploads}
          bind:uploading={uploadingFiles}
          bind:error={uploadError}
         />
         {#if isFileSystemAccessSupported() || isFilePickerSupported()}
          <fieldset class="local-connect-assets">
           <legend>Local or shared folders &amp; files</legend>
           <small>Files stay on your computer or shared drive — nothing is uploaded. You can attach multiple folders or files.</small>
           <div class="local-connect-buttons">
            {#if isFileSystemAccessSupported()}
             <button
              type="button"
              class="secondary"
              disabled={$pagesAction.busy || uploadingFiles}
              onclick={async () => {
               addingPages = false;
               await connectedFilesRef?.connectFolder();
              }}
             >
              + Connect folder
             </button>
            {/if}
            {#if isFilePickerSupported()}
             <button
              type="button"
              class="secondary"
              disabled={$pagesAction.busy || uploadingFiles}
              onclick={async () => {
               addingPages = false;
               await connectedFilesRef?.connectFiles();
              }}
             >
              + Connect files
             </button>
            {/if}
           </div>
          </fieldset>
         {/if}
         <FormMessages error={uploadError || $pagesAction.error} />
         <div class="inline-editor-actions">
          <button
           type="submit"
           disabled={$pagesAction.busy || uploadingFiles || (!newPagesText.trim() && !pendingUploads.length)}
          >
           {$pagesAction.busy ? 'Adding…' : 'Add to proof'}
          </button>
          <button type="button" class="secondary" disabled={$pagesAction.busy || uploadingFiles} onclick={() => { addingPages = false; newPagesText = ''; pendingUploads = []; uploadError = ''; pagesAction.clear(); }}>
           Cancel
          </button>
         </div>
        </form>
       {:else}
        <FormMessages error={$pagesAction.error} />
       {/if}

       {#if (selected.pages || []).length}
        <ul class="page-list">
         {#each selected.pages || [] as target (target)}
          {@const uploadId = proofUploadId(target, $pageUrl.origin)}
          {@const isUpload = Boolean(uploadId)}
          {@const label = proofPageLabel(target, $pageUrl.origin, selected.fileLabels)}
          {@const key = normalizeProofPage(target, $pageUrl.origin)}
          {@const count = (issuesByTarget.get(key) || []).filter((i: Item) => i.status !== 'resolved').length}
          {@const activeFilter = pageFilter === key}
          {@const targetHref = uploadId ? fileViewerUrl(uploadId, { source: 'upload', proofId: selected._id }) : reviewPageHref(target, userEmail, widgetEnabled)}
          <li class:filtered={activeFilter}>
           {#if target.startsWith('file:')}
            <PageLink url={target} />
           {:else}
            <a class="page-target" href={targetHref} target={isUpload ? undefined : '_blank'} rel={isUpload ? undefined : 'noreferrer'}>
             {#if isUpload}
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>
             {:else}
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z"/></svg>
             {/if}
             <span>{label}</span>
            </a>
           {/if}
           <div class="page-row-actions">
            {#if uploadId}{@render revisions(uploadId, label)}{/if}
            <button
             type="button"
             class="page-count-btn"
             class:active={activeFilter}
             onclick={() => pageFilter = activeFilter ? '' : key}
            >
             {count} open {count === 1 ? 'issue' : 'issues'}
            </button>
            {#if !data.detail.guest && (selected.pages?.length || 0) > 1}
             <button
              type="button"
              class="page-remove-btn"
              aria-label={'Remove ' + label}
              title="Remove from proof"
              disabled={$pagesAction.busy}
              onclick={() => removePage(target)}
             >
              ×
             </button>
            {/if}
           </div>
          </li>
         {/each}
        </ul>
       {/if}

       <ProofConnectedFilesList
        bind:this={connectedFilesRef}
        organizationId={data.organization.id}
        projectId={selected.projectId}
        proofId={selected._id}
        readOnly={Boolean(data.detail.guest)}
        connections={proofConnections}
        files={proofConnectedFiles}
        {issuesByTarget}
        {revisions}
        {pageFilter}
        onFilterFile={(next) => (pageFilter = next)}
        onRefresh={async () => {
         await Promise.all([invalidate('app:proof-detail'), invalidate('app:workspace')]);
        }}
       />

      {#if !(selected.pages || []).length && !proofConnections.length && !proofConnectedFiles.length}
       <p class="muted empty-pages-note">No pages or files added yet. Click "+ Add pages or files" to add URLs, upload files, or connect local folders and files.</p>
      {/if}
     </div>

     <div class="reporter-line">
      Requested by
      <a class="person-chip" href={'/users/' + selected.createdBy}>
       <UserAvatar user={creator} size={20} />
       <span>{person(selected.createdBy)}</span>
      </a>
      <time datetime={selected.createdAt}>{formatDate(selected.createdAt)}</time>
     </div>
    </section>

    <LinkedIssues
     items={filteredIssues}
     totalCount={linkedIssues.length}
     filtered={Boolean(pageFilter)}
     proofResolved={selected.status === 'resolved'}
     {person}
     {userById}
     targetLabel={issueTargetLabel}
     disabled={$issueAction.busy}
     error={$issueAction.error}
     readOnly={data.detail.guest}
     onToggle={toggleIssueStatus}
     onAdd={() => (showNewIssue = true)}
     onClearFilter={() => (pageFilter = '')}
    />

    <RequestedChanges
     items={requestedChanges}
     {person}
     disabled={$changeAction.busy}
     error={changeCommentId ? '' : $changeAction.error}
     readOnly={data.detail.guest}
     onToggle={toggleRequestedChange}
     onJump={jumpToComment}
    />

    <section id="conversation" aria-labelledby="activity-heading">
     <h2 class="section-heading" id="activity-heading">Proof activity</h2>
     {#if data.detail.hasOlderActivity}
      <a href={activityUrl(offset + limit)}>Older activity</a>
     {:else if data.detail.activityTruncated}
      <p>Older activity is outside the display limit for this proof.</p>
     {/if}
     {#snippet message(c: Item)}
      <article class="message" class:mine={c.authorId === data.user._id} class:flash={highlightedCommentId === c._id} id={'comment-' + c._id}>
       {#if c.kind}
        <span class="activity-icon" aria-hidden="true">
         <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          {#if c.kind === 'status'}
           <path d="M4 12h16m-6-6 6 6-6 6" />
          {:else if c.kind === 'approval'}
           {#if c.approved}
            <circle cx="12" cy="12" r="9" /><path d="m8.5 12.5 2.5 2.5 4.5-5" />
           {:else}
            <circle cx="12" cy="12" r="9" /><path d="m9 9 6 6m0-6-6 6" />
           {/if}
          {:else if c.kind === 'approval_requirement'}
           <path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z" /><path d="m9 12 2 2 4-4" />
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
         <small>{#if c.unverifiedAuthor}{userById(c.authorId)?.hasContactEmail === false ? 'No email provided' : 'Email unverified'} · {/if}<time datetime={c.createdAt}>{formatDate(c.createdAt)}</time>{#if c.editedAt} · edited{/if}</small>
         {#if !c.kind && c.changeRequired}
          <span class="change-pill" class:done={Boolean(c.changeResolvedAt)}>
           {c.changeResolvedAt ? 'Addressed' : 'Changes required'}
          </span>
          {#if !data.detail.guest}
           <button
            type="button"
            class="secondary change-toggle"
            disabled={$changeAction.busy}
            onclick={() => toggleRequestedChange(c._id, !c.changeResolvedAt, true)}
           >
            {c.changeResolvedAt ? 'Reopen' : 'Mark done'}
           </button>
          {/if}
         {/if}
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
           <CommentReactions
            inline
            disabled={Boolean(reactionBusy[c._id])}
            reactions={reactionOverrides[c._id] ?? c.reactions}
            currentUserId={data.user._id}
            {person}
            onToggle={(reaction, active) => toggleReaction(c, reaction, active)}
           />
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
        {:else if c.kind === 'approval_requirement'}
         <div class="change">
          {#if c.removed.length}Removed approval requirement for <strong>{c.removed.map(person).join(', ')}</strong>{/if}
          {#if c.added.length}{c.removed.length ? ' and required approval from ' : 'Required approval from '}<strong>{c.added.map(person).join(', ')}</strong>{/if}
         </div>
        {:else if c.kind === 'approval'}
         <div class="change">
          {c.approved ? 'Approved proof.' : 'Revoked approval.'}
         </div>
        {:else if editingId === c._id}
         <CommentComposer reportId={proofId} mentionsResource="proofs" {mentionable} {editingId} initialBody={c.body} cancel={() => editingId = ''}
          submit={(body) => saveComment(c._id, body)} />
        {:else}
         <div class="bubble"><CommentMarkdown linkImages={Boolean(c.unverifiedAuthor || c.apiSubmitted)} docId={c._id} body={c.body} mentions={c.mentions || []} /></div>
        {/if}
        {#if reactionErrors[c._id]}<FormMessages error={reactionErrors[c._id]} />{/if}
        {#if changeCommentId === c._id}<FormMessages error={$changeAction.error} />{/if}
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
           <CommentComposer reportId={proofId} mentionsResource="proofs" {mentionable} replyingTo={person(target.authorId)}
            cancel={() => replyingTo = null} submit={(body) => postComment(body, target._id)} />
          {/key}
         {/if}
        </div>
       {/if}
      </div>
     {:else}
      <p class="muted">Add the first comment to this proof.</p>
     {/each}

     {#if offset > 0}
      <a href={activityUrl(offset - limit)}>Newer activity</a>
     {/if}
     <CommentComposer
      reportId={proofId}
      mentionsResource="proofs"
      {mentionable}
      allowChanges={!data.detail.guest}
      allowApproval={myApprovalRequired && !myApproval && selected.status !== 'resolved'}
      submit={(body, commentAction) => postComment(body, undefined, commentAction)}
     />
    </section>
   </div>

   <aside class="detail-sidebar detail-card" aria-label="Proof properties">
    <div class="sidebar-project">
     <strong>{projectName(projects, selected.projectId)}</strong>
     <span class="badge environment">Proof #{selected.proofNumber}</span>
    </div>
    <div class="sidebar-fields">
     <label>
      Status
      <select
       use:searchSelect={`${selected.status}:${resolveBlockReason}:${statusSync}`}
       value={selected.status}
       disabled={$action.busy || data.detail.guest}
       onchange={(e) => changeStatus(e.currentTarget)}
      >
       {#each Object.entries(statusLabels) as [value, label]}
        <option {value} disabled={value === 'resolved' && resolveBlocked}>
         {value === 'resolved' && resolveBlocked ? `${label} (${resolveBlockReason})` : label}
        </option>
       {/each}
      </select>
     </label>

     {#if selectedRequiredIds.length}
      <div class="approval-box">
       <div class="approval-box-header">
        <span class="approval-box-title">
         {pendingIds.length ? 'Approval required' : 'Approvals complete'}
        </span>
        <span class="approval-progress" class:complete={!pendingIds.length}>
         {selectedApprovals.length}/{selectedRequiredIds.length}
        </span>
       </div>
       {#if pendingIds.length}
        <p class="approval-note">
         Waiting on {pendingIds.map(person).join(', ')} before this proof can be marked done.
        </p>
       {:else if selected.status === 'resolved'}
        <p class="approval-note">
         Approved by {selectedApprovals.map((entry) => person(entry.userId)).join(', ')}.
        </p>
       {:else if openIssuesCount > 0 || openChangesCount > 0}
        <p class="approval-note">
         All required approvers have signed off. Finish open issues and requested changes to mark this proof done.
        </p>
       {:else}
        <p class="approval-note">
         All required approvers have signed off. This proof can now be marked done.
        </p>
       {/if}
       {#if myApprovalRequired && !data.detail.guest}
        {#if myApproval}
         <div class="approval-mine">
          <span class="approval-mine-label">You approved · {formatDate(myApproval.approvedAt)}</span>
          {#if selected.status !== 'resolved'}
           <button
            type="button"
            class="secondary approval-btn"
            disabled={$action.busy}
            onclick={() => setMyApproval(false)}
           >
            Revoke approval
           </button>
          {/if}
         </div>
        {:else if selected.status !== 'resolved'}
         <button
          type="button"
          class="approval-btn"
          disabled={$action.busy}
          onclick={() => setMyApproval(true)}
         >
          Approve proof
         </button>
        {/if}
       {/if}
      </div>
     {/if}

     <AssigneePicker
      itemLabel="proof"
      users={assignableUsers}
      selectedIds={selectedAssigneeIds}
      requiredApproverIds={selectedRequiredIds}
      approvals={selectedApprovals}
      canAddRequiredApprover={selected.status !== 'resolved'}
      disabled={$action.busy || data.detail.guest}
      onChange={(assigneeIds) => action.run(() => update({ assigneeIds }))}
      onToggleRequired={data.detail.guest ? undefined : toggleRequiredApprover}
     />

     <FormMessages error={$action.error} />
    </div>

    {#if invitation}
     <div class="sidebar-extra">
      <p class="muted">
       {#if invitation.revokedAt}
        Review guide revoked.
       {:else if invitation.expiresAt}
        Review guide expires {formatDate(invitation.expiresAt)}.
       {:else}
        Review guide active until revoked.
       {/if}
      </p>
      {#if invitation.recipientCount}
       <p class="muted">Sent to {invitation.recipientCount} {invitation.recipientCount === 1 ? 'reviewer' : 'reviewers'}.</p>
      {/if}
     </div>
    {/if}
   </aside>
  </div>
 </article>

 {#if showNewIssue}
  <NewFeedback
   {projects}
   initialProject={selected.projectId}
   initialPage={(!fileFilter && pageFilter) || selected.pages?.[0] || ''}
   proofId={selected._id}
   proofTitle={selected.title}
   onCreated={() => {
    showNewIssue = false;
    void invalidate('app:proof-detail');
    void invalidate('app:workspace');
   }}
   onClose={() => (showNewIssue = false)}
  />
 {/if}
 {#if showReviewRequest && data.user?.role === 'admin'}
  <ReviewRequestDialog
   {projects}
   proof={selected}
   onClose={() => (showReviewRequest = false)}
   onSent={() => {
    void invalidate('app:proof-detail');
    void invalidate('app:workspace');
   }}
  />
 {/if}
{/key}

<style>
 .proof-breadcrumb {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--fn-muted);
  margin-bottom: 10px;
 }
 .proof-breadcrumb a {
  color: var(--fn-muted);
  text-decoration: none;
 }
 .proof-breadcrumb a:hover {
  color: var(--fn-accent-ink);
 }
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
 .detail-header {
  grid-column: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 12px;
 }
 .detail-header-row {
  display: flex;
  align-items: center;
  gap: 16px;
 }
 .detail-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  flex: none;
 }
 .detail-header .open-issue {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex: none;
 }
 .open-issue:hover {
  background: var(--fn-soft);
 }
 .detail-header h1 {
  margin: 0;
  line-height: 1.2;
 }
 .detail-main .description {
  --fn-markdown-surface: var(--fn-canvas);
  margin: 0;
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
 .detail-summary {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  overflow-wrap: anywhere;
 }
 .detail-card {
  padding: 28px;
  min-width: 0;
  overflow-wrap: anywhere;
 }
 .detail-sidebar {
  grid-column: 2;
  grid-row: 2;
  position: sticky;
  top: 84px;
  padding: 0 24px;
 }
 .reporter-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
  color: var(--fn-muted);
  font-size: 13px;
 }
 .reporter-line .person-chip {
  color: var(--fn-ink);
  font-weight: 600;
  text-decoration: none;
 }
 .reporter-line .person-chip:hover {
  text-decoration: underline;
 }
 .reporter-line time {
  margin-left: auto;
  font-size: 12px;
 }
 .person-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--fn-ink);
  text-decoration: none;
  font-weight: 600;
 }
 .description-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
 }
 .description-head .link-btn {
  flex: none;
 }
 .inline-editor label {
  margin-top: 0;
 }
 .inline-editor-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
 }
 .inline-editor-actions button {
  padding: 7px 12px;
  font-size: 13px;
 }
 .proof-pages-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
 }
 .proof-pages-clear {
  margin-left: auto;
 }
 .add-pages-box {
  margin: 12px 0 16px;
  padding: 14px;
  border: 1px solid var(--fn-border);
  border-radius: var(--fn-radius);
  background: var(--fn-canvas);
 }
 .add-pages-box label:first-child {
  margin-top: 0;
 }
 .add-pages-box textarea {
  min-height: 0;
 }
 .page-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
 }
 .page-remove-btn {
  background: transparent;
  border: 0;
  color: var(--fn-muted);
  font-size: 16px;
  line-height: 1;
  padding: 4px 6px;
 }
 .page-remove-btn:hover {
  color: var(--fn-error-ink);
  background: var(--fn-error-bg);
 }
 .proof-pages h3 {
  margin: 0;
  font-size: 14px;
 }
 .page-list {
  list-style: none;
  margin: 0;
  padding: 0;
 }
 .page-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  border-top: 1px solid var(--fn-border);
 }
 .page-list li:first-child {
  border-top: 0;
 }
 .page-list li.filtered {
  background: var(--fn-soft);
  margin-inline: -10px;
  padding-inline: 10px;
  border-radius: 6px;
 }
 .page-target {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--fn-ink);
  text-decoration: none;
  font-weight: 500;
  min-width: 0;
 }
 .page-target:hover {
  color: var(--fn-accent-ink);
 }
 .page-count-btn {
  background: transparent;
  border: 0;
  color: var(--fn-muted);
  font-size: 12px;
  font-weight: 600;
  padding: 4px 8px;
  flex: none;
 }
 .page-count-btn:hover,
 .page-count-btn.active {
  color: var(--fn-accent-ink);
  background: var(--fn-soft);
 }
 .section-heading {
  margin: 0 0 12px;
  font-size: 18px;
 }
 .link-btn {
  background: transparent;
  border: 0;
  padding: 4px 8px;
  color: var(--fn-accent-ink);
  font-size: 13px;
  font-weight: 600;
 }
 .link-btn:hover {
  background: var(--fn-soft);
 }
 .sidebar-fields label:first-child {
  margin-top: 0;
 }
 .approval-box {
  margin-top: 14px;
  padding: 12px;
  border: 1px dashed var(--fn-border);
  border-radius: var(--fn-radius);
  display: grid;
  gap: 8px;
 }
 .approval-box-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
 }
 .approval-box-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--fn-ink);
 }
 .approval-progress {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--fn-soft);
  color: var(--fn-muted);
  font-size: 11px;
  font-weight: 700;
 }
 .approval-progress.complete {
  color: var(--fn-ink);
 }
 .approval-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--fn-muted);
 }
 .approval-mine {
  display: grid;
  gap: 6px;
 }
 .approval-mine-label {
  font-size: 11px;
  color: var(--fn-muted);
 }
 .approval-btn {
  width: 100%;
  padding: 8px 12px;
  font-size: 13px;
 }
 .sidebar-extra {
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--fn-border);
 }
 .sidebar-extra p {
  margin: 6px 0;
 }
 .thread {
  margin-bottom: 16px;
 }
 .replies {
  margin: 12px 0 0 42px;
  padding-left: 16px;
  border-left: 2px solid var(--fn-border);
  display: grid;
  gap: 12px;
 }
 .message {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  border-radius: 8px;
  transition: background 0.35s ease, box-shadow 0.35s ease;
 }
 .message.flash {
  background: color-mix(in srgb, var(--fn-focus) 18%, var(--fn-surface));
  box-shadow:
   0 0 0 6px color-mix(in srgb, var(--fn-focus) 18%, var(--fn-surface)),
   0 0 0 8px var(--fn-focus);
 }
 .activity-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--fn-soft);
  color: var(--fn-muted);
 }
 .message-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 4px;
 }
 .comment-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
  line-height: 1;
 }
 .comment-actions > button {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin: 0;
  padding: 0;
  background: transparent;
  border: 0;
  color: var(--fn-muted);
 }
 .comment-actions > button:hover {
  color: var(--fn-ink);
  background: var(--fn-soft);
 }
 .change-pill {
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--fn-error-bg);
  color: var(--fn-error-ink);
 }
 .change-pill.done {
  background: var(--fn-success-bg);
  color: var(--fn-success-ink);
 }
 .change-toggle {
  padding: 3px 8px;
  font-size: 11px;
 }
 .change {
  color: var(--fn-body);
  font-size: 13px;
 }
 .bubble {
  color: var(--fn-ink);
 }
 @supports (color: contrast-color(red)) {
  .bubble {
   color: contrast-color(var(--fn-surface));
  }
 }
 .deleted {
  color: var(--fn-muted);
  font-style: italic;
 }
 .local-connect-assets {
  min-width: 0;
  border: 0;
  padding: 0;
  margin: 14px 0 18px;
 }
 .local-connect-assets legend {
  font-size: 13px;
  font-weight: 600;
  padding: 0;
  margin-bottom: 5px;
 }
 .local-connect-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
 }
 .local-connect-buttons button {
  padding: 7px 12px;
 }
 .empty-pages-note {
  margin: 8px 0 0;
  font-size: 13px;
 }
 @media (max-width: 700px) {
  .detail-header-row {
   flex-wrap: wrap;
  }
  .detail-header h1 {
   font-size: 26px;
  }
 }
 @media (max-width: 620px) {
  .page-list li { flex-wrap: wrap; gap: 6px; }
  .page-row-actions { margin-left: auto; }
 }
 @media (max-width: 960px) {
  .detail-grid {
   grid-template-columns: 1fr;
   grid-template-rows: auto;
  }
  .detail-sidebar {
   grid-column: 1;
   grid-row: auto;
   position: static;
   padding: 24px 0 0;
   margin-top: 24px;
   border-top: 1px solid var(--fn-border);
  }
 }
</style>
