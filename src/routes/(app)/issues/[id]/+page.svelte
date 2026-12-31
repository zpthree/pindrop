<script lang="ts">
 import { useConfirmation } from '#lib/app/ConfirmationDialog.svelte';
 import { type CommentAction, assigneeIds, formatDate, formatDueDate, guestRenameLabel, pendingApproverIds, projectName, reportApprovals, requiredApproverIds, resolveBlockReason as resolveBlocker, statusLabels, unverifiedEmailLabel } from '#lib/app/feedback.ts';
 import { createFormAction } from '#lib/app/action.ts';
 import AgentInstructions from '#lib/app/AgentInstructions.svelte';
 import CommentComposer from '#lib/app/CommentComposer.svelte';
 import GuestNameForm from '#lib/app/GuestNameForm.svelte';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import { issueLocationUrl } from '#lib/issue-location.ts';
 import { reviewPageHref } from '#lib/review-email.ts';
 import IssueFileActions from '#lib/app/IssueFileActions.svelte';
 import PageLink from '#lib/PageLink.svelte';
 import CommentMarkdown from '#lib/CommentMarkdown.svelte';
 import { toggleTaskCheckbox } from '#lib/comment-markdown.ts';
 import CommentReactions from '#lib/CommentReactions.svelte';
 import { toggleReactionLocally, type CommentReactionKey, type CommentReactions as CommentReactionsMap } from '#lib/reactions.ts';
 import UserAvatar from '#lib/UserAvatar.svelte';
 import AssigneePicker from '#lib/AssigneePicker.svelte';
 import { page } from '$app/state';
 import { toStore } from 'svelte/store';
 import { goto, invalidate } from '$app/navigation';
 import { searchSelect } from '#lib/search-select.ts';
 import ScreenshotPreview from '#lib/ScreenshotPreview.svelte';
 import IssueVideos from '#lib/IssueVideos.svelte';
 import { proofUploadId } from '#lib/app/proof-pages.ts';
 import { api, issuesUrl, threadSearch } from '#lib/app/api.ts';
 import { fileViewerUrl, formatTimestamp } from '#lib/file-feedback.ts';
 import { mediaDescriptor } from '#lib/files/registry.ts';

 const ask = useConfirmation();

 const pageUrl = toStore(() => page.url);

 export let data;
 type Item = Record<string, any>;

 let reportId = '';
 let statusSync = 0;
 let preview: ScreenshotPreview;
 let replyingTo: Item | null = null;
 let editingId = '';
 let editingRevision = 0;
 const deletion = createFormAction();
 let deletingId = '';
 let renamingGuest = false;
 let reactionOverrides: Record<string, CommentReactionsMap> = {};
 let reactionBusy: Record<string, boolean> = {};
 let reactionErrors: Record<string, string> = {};
 let descriptionOverride: string | null = null;
 let descriptionBusy = false;
 let descriptionError = '';
 let commentBodyOverrides: Record<string, string> = {};
 let commentTaskBusy: Record<string, boolean> = {};
 let commentTaskErrors: Record<string, string> = {};

 const action = createFormAction();

 $: selected = data.detail.report;
 $: profileBase = data.detail.profileBase;
 $: canonicalOrigin = typeof profileBase === 'string' && /^https?:\/\//i.test(profileBase) && URL.canParse(profileBase)
  ? new URL(profileBase).origin
  : $pageUrl.origin;
 $: parentProof = data.detail.parentProof || null;
 $: fileFeedback = selected.fileFeedback || null;
 $: uploadId = fileFeedback?.source === 'upload' ? fileFeedback.fileId : proofUploadId(selected.page, $pageUrl.origin);
 $: fileViewerHref = uploadId
  ? fileViewerUrl(uploadId, { pinId: selected._id, proofId: selected.proofId || undefined })
  : '';
 $: isLegacyFile = !fileViewerHref && selected.page.startsWith('file:');
 $: isFile = Boolean(fileViewerHref || isLegacyFile);
 $: widgetEnabled = projects.find((item: Item) => item._id === selected.projectId)?.visitorFeedback === true;
 $: userEmail = !selected.visitorSubmitted && !selected.apiSubmitted && !data.detail.guest && data.user?.email ? data.user.email : undefined;
 $: captureIssueUrl = selected.pin && !isFile
  ? issueLocationUrl(selected.page, selected.pin, selected.feedbackNumber, {projectId:selected.projectId, reportId:selected._id})
  : null;
 $: issueUrl = selected.pin && !isFile
  ? issueLocationUrl(selected.page, selected.pin, selected.feedbackNumber, {projectId:selected.projectId, reportId:selected._id, ...(widgetEnabled && userEmail ? {email:userEmail} : {})})
  : null;
 $: offset = data.detail.commentOffset;
 $: limit = data.detail.commentLimit;
 $: activity = data.detail.activity;
 $: mentionable = data.detail.mentionable || [];
 $: if (selected._id !== reportId) {
  reportId = selected._id;
  statusSync = 0;
  editingId = '';
  deletingId = '';
  deletion.clear();
  replyingTo = null;
  action.clear();
  renamingGuest = false;
  reactionOverrides = {};
  reactionBusy = {};
  reactionErrors = {};
  descriptionOverride = null;
  descriptionBusy = false;
  descriptionError = '';
  commentBodyOverrides = {};
  commentTaskBusy = {};
  commentTaskErrors = {};
 }
 $: users = data.users;
 $: reporter = users.find((u: Item) => u._id === selected.reporterId) || null;
 $: canRenameReporter = data.user?.role === 'admin' && Boolean(reporter?.guest);
 $: assignableUsers = users.filter((u: Item) => !u.reviewer);
 $: activeMemberIds = new Set(assignableUsers.filter((u: Item) => !u.guest).map((u: Item) => u._id));
 $: projects = data.projects;
 $: selectedAssigneeIds = assigneeIds(selected);
 $: selectedRequiredIds = requiredApproverIds(selected);
 $: selectedApprovals = reportApprovals(selected);
 $: pendingIds = pendingApproverIds(selected);
 $: resolveBlockReason = resolveBlocker(pendingIds.length);
 $: resolveBlocked = selected.status !== 'resolved' && Boolean(resolveBlockReason);
 $: myApprovalRequired = selectedRequiredIds.includes(data.user._id);
 $: myApproval = selectedApprovals.find((entry) => entry.userId === data.user._id) || null;

 const userById = (id: string) => users.find((u: Item) => u._id === id) || null;
 const person = (id: string) => {
  const found = userById(id);
  return found?.guest
   ? (found.name || 'Guest') + ' · Visitor'
   : found?.name || found?.username || found?.email || 'Unknown user';
 };

 async function update(values: Item) {
  await api('reports/' + selected._id, 'PATCH', values);
  await Promise.all([invalidate('app:detail'), invalidate('app:reports')]);
 }

 function removeParentProof() {
  return action.run(async () => {
   await api('reports/' + selected._id, 'PATCH', { proofId: null });
   await Promise.all([
    invalidate('app:detail'),
    invalidate('app:proofs'),
    invalidate('app:workspace')
   ]);
  });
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
   await api('reports/' + selected._id + '/approval', 'POST', { approved });
   await invalidate('app:detail');
  });
 }

 function changeDueDate(input: HTMLInputElement) {
  const previous = selected.dueDate ?? '';
  if ($action.busy) {
   input.value = previous;
   return;
  }
  if (input.value === previous || !input.validity.valid) return;
  void action.run(async () => {
   try { await update({ dueDate: input.value || null }); }
   catch (cause) {
    input.value = previous;
    throw cause;
   }
  });
 }

 function changeStatus(select: HTMLSelectElement) {
  if ($action.busy) return;
  const previous = selected.status;
  void action.run(async () => {
   try { await update({status: select.value}); }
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

 async function postComment(body: string, replyToId?: string, commentAction?: CommentAction) {
  const id = selected._id;
  const posted = await api('reports/' + id + '/comments', 'POST', { body, replyToId, action: commentAction });
  if (id !== selected._id) return;
  if (offset > 0 && !replyToId) {
   await goto(issuesUrl(id, threadSearch($pageUrl.search)) + '#conversation', { invalidate: ['app:detail'] });
  } else {
   await invalidate('app:detail');
  }
  if (replyToId && replyingTo?._id === replyToId) replyingTo = null;
  document.getElementById('comment-' + posted._id)?.scrollIntoView({ block: 'nearest' });
 }

 async function toggleDescriptionTask(index: number, checked: boolean) {
  const id = selected._id;
  if (data.detail.guest || descriptionBusy) return;
  const previousOverride = descriptionOverride;
  const current = descriptionOverride ?? selected.description ?? '';
  const next = toggleTaskCheckbox(current, index, checked);
  if (next === null || next === current) return;
  descriptionOverride = next;
  descriptionBusy = true;
  descriptionError = '';
  try {
   const updated = await api('reports/' + id, 'PATCH', { description: next });
   if (id !== selected._id) return;
   descriptionOverride = typeof updated?.description === 'string' ? updated.description : next;
   try {
    await invalidate('app:detail');
   } catch {
    // Keep the server-confirmed markdown if refreshing the issue fails.
    return;
   }
   if (id === selected._id) descriptionOverride = null;
  } catch (cause) {
   if (id !== selected._id) return;
   descriptionOverride = previousOverride;
   descriptionError = cause instanceof Error ? cause.message : 'Could not update issue description.';
  } finally {
   if (id === selected._id) descriptionBusy = false;
  }
 }

 async function toggleCommentTask(comment: Item, index: number, checked: boolean) {
  const id = selected._id;
  const commentId = comment._id;
  if (comment.authorId !== data.user._id || commentTaskBusy[commentId] || $deletion.busy) return;
  const hadOverride = Object.hasOwn(commentBodyOverrides, commentId);
  const previousOverride = commentBodyOverrides[commentId];
  const current = hadOverride ? previousOverride : comment.body;
  const next = toggleTaskCheckbox(current, index, checked);
  if (next === null || next === current) return;
  commentBodyOverrides = { ...commentBodyOverrides, [commentId]: next };
  commentTaskBusy = { ...commentTaskBusy, [commentId]: true };
  if (commentTaskErrors[commentId]) {
   const { [commentId]: _cleared, ...rest } = commentTaskErrors;
   commentTaskErrors = rest;
  }
  try {
   const updated = await api('reports/' + id + '/comments/' + commentId, 'PATCH', {
    body: next,
    revision: comment.revision ?? 0
   });
   if (id !== selected._id) return;
   commentBodyOverrides = {
    ...commentBodyOverrides,
    [commentId]: typeof updated?.body === 'string' ? updated.body : next
   };
   try {
    await invalidate('app:detail');
   } catch {
    // Keep the server-confirmed markdown if refreshing the thread fails.
    return;
   }
   if (id === selected._id) {
    const { [commentId]: _done, ...rest } = commentBodyOverrides;
    commentBodyOverrides = rest;
   }
  } catch (cause) {
   if (id !== selected._id) return;
   if (hadOverride) {
    commentBodyOverrides = { ...commentBodyOverrides, [commentId]: previousOverride };
   } else {
    const { [commentId]: _reverted, ...rest } = commentBodyOverrides;
    commentBodyOverrides = rest;
   }
   commentTaskErrors = {
    ...commentTaskErrors,
    [commentId]: cause instanceof Error ? cause.message : 'Could not update comment.'
   };
  } finally {
   if (id === selected._id) {
    const { [commentId]: _done, ...rest } = commentTaskBusy;
    commentTaskBusy = rest;
   }
  }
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
   const updated = await api(`reports/${id}/comments/${commentId}/reactions`, 'POST', { reaction, active });
   if (id !== selected._id) return;
   reactionOverrides = { ...reactionOverrides, [commentId]: updated.reactions };
   try {
    await invalidate('app:detail');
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

{#key selected._id}
 <article id="feedback-detail" class="feedback-detail-page" aria-label="Issue detail">
  <div class="detail-grid">
   <header class="detail-header">
    <div class="detail-header-row">
     <h1>{selected.title}</h1>
     {#if fileViewerHref}
      <a class="secondary open-issue" href={fileViewerHref}>
       Open in file viewer
       <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
        <path d="M14 2v6h6" />
       </svg>
      </a>
     {:else if isLegacyFile}
      <IssueFileActions url={selected.page} />
     {:else if issueUrl}
      <a class="secondary open-issue" href={issueUrl} target="_blank" rel="noreferrer">
       Open issue on page
       <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M15 3h6v6M21 3 10 14M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
       </svg>
      </a>
     {/if}
    </div>
   </header>

   <div class="detail-main">
    {#if selected.description}
     <div class="description">
      <CommentMarkdown
       linkImages={Boolean(selected.apiSubmitted || selected.visitorSubmitted)}
       docId={'report-' + selected._id}
       body={descriptionOverride ?? selected.description}
       disabled={descriptionBusy}
       onToggleTask={data.detail.guest ? undefined : toggleDescriptionTask}
      />
      {#if descriptionError}<FormMessages error={descriptionError} />{/if}
     </div>
    {:else}
     <p class="description">No description provided.</p>
    {/if}

    <section class="detail-summary" aria-label="Issue summary">
     {#if fileFeedback}
      <div class="folder-file-context">
       <div class="folder-file-row">
        <code>{fileFeedback.relativePath}</code>
        {#if parentProof?.fileRevision}
         <span class="badge environment">Revision {parentProof.fileRevision} of {parentProof.revisionCount}</span>
        {/if}
        {#if fileFeedback.pin?.pageNumber}
         <span class="badge environment">Page {fileFeedback.pin.pageNumber}</span>
        {/if}
        {#if typeof fileFeedback.pin?.timestamp === 'number'}
         <span class="badge environment">{formatTimestamp(fileFeedback.pin.timestamp)}</span>
        {/if}
        {#if fileFeedback.pin && mediaDescriptor(fileFeedback.mediaKind).supportsSpatialPins}
         <span class="badge environment">
          Pin ({Math.round(fileFeedback.pin.x * 100)}%, {Math.round(fileFeedback.pin.y * 100)}%)
         </span>
        {/if}
       </div>
      </div>
     {:else if selected.fileRemoved}
      <p class="muted">The original file was removed from this issue.</p>
     {:else if !issueUrl && !isFile}
      <div class="location-block">
       <PageLink url={reviewPageHref(selected.page, userEmail, widgetEnabled)} label={selected.page} />
      </div>
     {/if}

     <ScreenshotPreview
      bind:this={preview}
      {reportId}
      {person}
      number={selected.feedbackNumber ?? '–'}
      screenshots={data.detail.screenshots}
      originalSource={parentProof?.fileRevision && fileFeedback ? {
       fileId:fileFeedback.fileId, revisionNumber:parentProof.fileRevision, pageNumber:fileFeedback.pin?.pageNumber
      } : undefined}
      issueUrl={data.detail.guest?null:captureIssueUrl}
      projectId={selected.projectId}
      {widgetEnabled}
      fileViewerHref={!data.detail.guest && fileFeedback && ['pdf', 'image', 'video'].includes(fileFeedback.mediaKind) ? fileViewerHref : ''}
     />

     <IssueVideos videos={selected.videos || []} {person} guest={Boolean(data.detail.guest)} />

     <div class="reporter-line">
      Reported by
      <a class="person-chip" href={'/users/' + selected.reporterId}>
       <UserAvatar user={reporter} size={20} />
       <span>{person(selected.reporterId)}</span>
      </a>
      {#if canRenameReporter && !renamingGuest}
       <button type="button" class="guest-rename-trigger" onclick={() => renamingGuest = true}>
        {guestRenameLabel(reporter)}
       </button>
      {/if}
      {#if selected.visitorSubmitted && unverifiedEmailLabel(reporter)} · {unverifiedEmailLabel(reporter)}{/if}
      {#if selected.apiSubmitted} · Via API{/if}
      {#if selected.source} · {selected.source}{/if}
      {#if selected.externalId} · <code>{selected.externalId}</code>{/if}
      <time datetime={selected.createdAt}>{formatDate(selected.createdAt)}</time>
     </div>
     {#if renamingGuest && canRenameReporter && reporter}
      {#key reporter._id}
       <GuestNameForm
        guest={reporter}
        invalidateKeys={['app:detail', 'app:workspace']}
        inputId="reporter-guest-name"
        placeholder="e.g. Jane Doe"
        variant="bar"
        showEmail
        onCancel={() => renamingGuest = false}
        onSaved={() => renamingGuest = false}
       />
      {/key}
     {/if}
     <hr class="summary-divider" />
    </section>
   </div>

   <aside class="detail-sidebar detail-card" aria-label="Issue properties">
    <div class="sidebar-project">
     <strong>{projectName(projects, selected.projectId)}</strong>
     <span class="badge environment">{selected.environment}</span>
    </div>
    <div class="sidebar-fields">
     <label>
      Status
      <select
       use:searchSelect={`${selected.status}:${resolveBlockReason}:${statusSync}`}
       value={selected.status}
       disabled={$action.busy}
       onchange={(e) => changeStatus(e.currentTarget)}
      >
       {#each Object.entries(statusLabels) as [value, label]}
        <option {value} disabled={value === 'resolved' && resolveBlocked}>
         {value === 'resolved' && resolveBlocked ? `${label} (${resolveBlockReason})` : label}
        </option>
       {/each}
      </select>
     </label>

     <label>
      Due date
      <input type="date" min="0001-01-01" max="9999-12-31" value={selected.dueDate ?? ''}
       disabled={$action.busy || data.detail.guest} onchange={(event) => changeDueDate(event.currentTarget)} />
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
         Waiting on {pendingIds.map(person).join(', ')} before this issue can be marked done.
        </p>
       {:else if selected.status === 'resolved'}
        <p class="approval-note">
         Approved by {selectedApprovals.map((entry) => person(entry.userId)).join(', ')}.
        </p>
       {:else}
        <p class="approval-note">
         All required approvers have signed off. This issue can now be marked done.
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
          Approve changes
         </button>
        {/if}
       {/if}
      </div>
     {/if}

     <AssigneePicker
      users={assignableUsers}
      selectedIds={selectedAssigneeIds}
      requiredApproverIds={selectedRequiredIds}
      approvals={selectedApprovals}
      canAddRequiredApprover={selected.status !== 'resolved'}
      disabled={$action.busy}
      onChange={(assigneeIds) => action.run(() => update({ assigneeIds }))}
      onToggleRequired={data.detail.guest ? undefined : toggleRequiredApprover}
     />

     {#if selected.proofId}
      <div class="parent-proof-field">
       <span class="parent-proof-label">Parent proof</span>
       <div class="parent-proof-card">
        <a class="parent-proof-link" href={'/proofs/' + selected.proofId}>
         {#if parentProof?.proofNumber != null}
          <span class="parent-proof-num">#{parentProof.proofNumber}</span>
         {/if}
         <span class="parent-proof-title">{parentProof?.title || 'View parent proof'}</span>
        </a>
        {#if !data.detail.guest}
         <button
          type="button"
          class="parent-proof-remove"
          disabled={$action.busy}
          aria-label="Remove parent proof"
          title="Remove from this proof and keep as a standalone issue"
          onclick={removeParentProof}
         >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
           <path d="M18 6 6 18M6 6l12 12" />
          </svg>
         </button>
        {/if}
       </div>
      </div>
     {/if}

     <FormMessages error={$action.error} />
    </div>

    {#if !data.detail.guest}
     <AgentInstructions issueUrl={canonicalOrigin + issuesUrl(selected._id)} />
    {/if}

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

   <section id="conversation" aria-labelledby="activity-heading">
    <h2 class="section-heading" id="activity-heading">Issue activity</h2>
    {#if data.detail.hasOlderActivity}
     <a href={issuesUrl(selected._id,threadSearch($pageUrl.search,offset+limit))+'#conversation'}>Older activity</a>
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
         {:else if c.kind === 'due_date'}
          <rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>
         {:else if c.kind === 'screenshot'}
          <rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m21 15-5-5L5 21"/>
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
        <small>{#if c.apiSubmitted}Via API · {/if}{#if c.unverifiedAuthor && unverifiedEmailLabel(userById(c.authorId))}{unverifiedEmailLabel(userById(c.authorId))} · {/if}<time datetime={c.createdAt}>{formatDate(c.createdAt)}</time>{#if c.editedAt} · edited{/if}</small>
        {#if !c.kind}
         <div class="comment-actions">
          <CommentReactions
           inline
           disabled={Boolean(reactionBusy[c._id])}
           reactions={reactionOverrides[c._id] ?? c.reactions}
           currentUserId={data.user._id}
           {person}
           onToggle={(reaction, active) => toggleReaction(c, reaction, active)}
          />
          <button type="button" class="reply" title="Reply" aria-label={'Reply to ' + person(c.authorId)} aria-expanded={replyingTo?._id === c._id}
           onclick={() => replyingTo = replyingTo?._id === c._id ? null : c}>
           <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m9 5-7 7 7 7M2 12h11a8 8 0 0 1 8 8" />
           </svg>
          </button>
          {#if c.authorId === data.user._id && editingId !== c._id}
           <button type="button" class="edit" aria-label="Edit comment" title="Edit comment"
            disabled={$deletion.busy || Boolean(commentTaskBusy[c._id])} onclick={() => { editingId = c._id; editingRevision = c.revision ?? 0; }}>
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
         </div>
        {/if}
       </div>
       {#if c.kind === 'status'}
        <div class="change">Changed status from <strong>{statusLabels[c.from]}</strong> to <strong>{statusLabels[c.to]}</strong></div>
       {:else if c.kind === 'due_date'}
        <div class="change">
         {#if !c.to}
          Cleared the due date of <time datetime={c.from}>{formatDueDate(c.from)}</time>.
         {:else}
          {#if c.from}Changed the due date from <time datetime={c.from}>{formatDueDate(c.from)}</time>{:else}Set the due date{/if}
          to <time datetime={c.to}>{formatDueDate(c.to)}</time>.
         {/if}
        </div>
       {:else if c.kind === 'screenshot'}
        <div class="change">
         {c.version === 1 ? 'Added a screenshot.' : 'Updated the screenshot.'}
         <button type="button" class="view-version" aria-haspopup="dialog" onclick={() => preview.showVersion(c.version)}>View version {c.version}</button>
        </div>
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
         {c.approved ? 'Approved changes for resolution.' : 'Revoked approval.'}
        </div>
       {:else if editingId === c._id}
        <CommentComposer {reportId} {mentionable} {editingId} initialBody={c.body} cancel={() => editingId = ''}
         submit={(body) => saveComment(c._id, body)} />
       {:else}
        <div class="bubble">
         <CommentMarkdown
          linkImages={Boolean(c.unverifiedAuthor || c.apiSubmitted)}
          docId={c._id}
          body={commentBodyOverrides[c._id] ?? c.body}
          mentions={c.mentions || []}
          disabled={Boolean(commentTaskBusy[c._id])}
          onToggleTask={c.authorId === data.user._id ? (index, checked) => toggleCommentTask(c, index, checked) : undefined}
         />
        </div>
       {/if}
       {#if commentTaskErrors[c._id]}<FormMessages error={commentTaskErrors[c._id]} />{/if}
       {#if reactionErrors[c._id]}<FormMessages error={reactionErrors[c._id]} />{/if}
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
     <a href={issuesUrl(selected._id,threadSearch($pageUrl.search,offset-limit))+'#conversation'}>Newer activity</a>
    {/if}
    <CommentComposer {reportId} {mentionable}
     allowApproval={myApprovalRequired && !myApproval && selected.status !== 'resolved'}
     submit={(body, action) => postComment(body, undefined, action)} />
   </section>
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

 .detail-main .description {
  --fn-markdown-surface: var(--fn-canvas);
  margin: 0;
 }

 .detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 324px;
  grid-template-rows: auto auto 1fr;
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

 .summary-divider {
  width: 100%;
  margin: 0;
 }

 .detail-card {
  padding: 28px;
  min-width: 0;
  overflow-wrap: anywhere;
 }

 .detail-sidebar {
  grid-column: 2;
  grid-row: 2 / span 2;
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

 .approval-box {
  margin-top: 14px;
  padding: 12px;
  border: 1px dashed var(--fn-border);
  border-radius: var(--fn-radius);
  background: transparent;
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
  font-weight: 600;
 }

 .parent-proof-field {
  display: grid;
  gap: 8px;
  margin-top: 15px;
 }

 .parent-proof-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--fn-ink);
 }

 .parent-proof-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--fn-border);
  border-radius: var(--fn-radius);
  background: var(--fn-surface);
 }

 .parent-proof-link {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--fn-ink);
  text-decoration: none;
 }

 .parent-proof-link:hover {
  color: var(--fn-link);
 }

 .parent-proof-link:hover .parent-proof-title {
  text-decoration: underline;
 }

 .parent-proof-num {
  flex: none;
  font-size: 12px;
  font-weight: 600;
  color: var(--fn-muted);
 }

 .parent-proof-title {
  min-width: 0;
  overflow-wrap: anywhere;
 }

 button.parent-proof-remove {
  flex: none;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--fn-muted);
 }

 button.parent-proof-remove:hover:not(:disabled) {
  background: var(--fn-soft);
  color: var(--fn-ink);
  filter: none;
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

 .section-heading {
  margin-top: 0;
 }

 .reporter-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 12px;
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

 .guest-rename-trigger {
  padding: 2px 8px;
  border: 1px solid var(--fn-border);
  border-radius: 999px;
  background: transparent;
  color: var(--fn-body);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
 }

 .guest-rename-trigger:hover {
  background: var(--fn-soft);
  color: var(--fn-ink);
 }

 .person-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  vertical-align: middle;
 }

 #conversation {
  grid-column: 1;
  min-width: 0;
  padding-top: 32px;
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

 .change .view-version {
  padding: 0;
  background: transparent;
  color: var(--fn-link);
  font-size: inherit;
 }

 .view-version:hover { text-decoration: underline; }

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
  --fn-comment-bg: var(--fn-canvas);
  margin-top: 6px;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--fn-canvas);
  color: var(--fn-ink);
  line-height: 1.6;
  transition: background 0.35s ease, outline-color 0.35s ease, box-shadow 0.35s ease;
 }

 .mine .bubble {
  --fn-comment-bg: var(--fn-soft);
  background: var(--fn-soft);
 }

 @supports (color: contrast-color(red)) {
  .bubble { color: contrast-color(var(--fn-canvas)); }
  .mine .bubble { color: contrast-color(var(--fn-soft)); }
 }

 .deleted { padding-left: 44px; }

 .comment-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  line-height: 1;
 }

 @media (hover: hover) and (pointer: fine) {
  .comment-actions > button,
  .comment-actions :global(.reaction-btn:not(.has-count)) {
   opacity: 0;
   transition: opacity 120ms ease;
  }

  .comment-actions :global(.reaction-btn.has-count),
  .message:hover .comment-actions > button,
  .message:focus-within .comment-actions > button,
  .message:hover .comment-actions :global(.reaction-btn),
  .message:focus-within .comment-actions :global(.reaction-btn) {
   opacity: 1;
  }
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
  border: 0;
  background: transparent;
  color: var(--fn-body);
 }

 .comment-actions > button:hover, .comment-actions > button[aria-expanded="true"] {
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
   grid-template-rows: none;
  }

  .detail-sidebar {
   grid-column: 1;
   grid-row: auto;
   margin-top: 18px;
   position: static;
   padding: 0;
  }
 }

 @media (max-width: 700px) {
  .detail-header-row {
   flex-wrap: wrap;
  }

  .detail-header h1 {
   font-size: 26px;
  }

 }

 .folder-file-context {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border-radius: var(--fn-radius);
  background: var(--fn-canvas);
  border: 1px solid var(--fn-border);
  margin-bottom: 14px;
 }
 .folder-file-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
 }
</style>
