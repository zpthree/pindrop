<script lang="ts">
 import {mentionMenu,type MenuChoice} from '../mention-menu';
 import type { CommentAction } from './feedback';
 import { onMount, tick } from 'svelte';
 import { createFormAction } from './action';
 import FormMessages from './FormMessages.svelte';
 import CommentMarkdown from '../CommentMarkdown.svelte';
 import type { Participant } from '../mentions';
 import {api} from './api';
 import UserAvatar from '../UserAvatar.svelte';
 import { uploadCommentImage } from '../comment-image';

 export let reportId: string;
 export let mentionsResource: 'reports' | 'proofs' = 'reports';
 export let mentionable: Participant[];
 export let allowChanges = false;
 export let allowApproval = false;
 export let submit: (body: string, commentAction?: CommentAction) => Promise<void>;
 export let replyingTo = '';
 export let editingId: string | undefined = undefined;
 export let initialBody: string | undefined = undefined;
 export let cancel: (() => void) | undefined = undefined;

 const action = createFormAction();
 let comment = initialBody ?? '';
 let input: HTMLTextAreaElement;
 let fileInput: HTMLInputElement;
 let preview = false;
 let uploading = 0;
 let uploadError = '';
 let dragging = false;
 let dragDepth = 0;
 $: previewId = initialBody !== undefined ? 'edit-preview' : replyingTo ? 'reply-preview' : 'comment-preview';

 onMount(() => {
  if (replyingTo || initialBody !== undefined) input.focus();
 });

 let suggestions: MenuChoice[] = [];
 let previewMentions: Participant[] = [];
 const search = (query:string,after:string) => api(mentionsResource+'/'+reportId+'/mentions','POST',{query,after});
 function render(rows:MenuChoice[]) { suggestions = [...rows]; }
 async function showPreview() {
  preview = true;
  // A reclaimed username may refer to someone else in the saved comment.
  previewMentions = editingId ? [] : mentionable;
  if (editingId ? !comment.includes('@') : !/@\S+@/.test(comment)) return;
  const body = comment, id = reportId, commentId = editingId;
  try {
   const people = await api(mentionsResource+'/'+id+'/mentions','POST',{preview:body,commentId});
   if (preview && comment === body && reportId === id && editingId === commentId) previewMentions = people;
  } catch { /* Keep the local Markdown preview available offline. */ }
 }

 let menuOpen = false;
 let split: HTMLDivElement;
 let toggle: HTMLButtonElement;
 $: busy = $action.busy || uploading > 0;
 $: disabled = busy || !comment.trim();

 function insertMarkdown(snippet: string, start: number, end: number) {
  const before = comment.slice(0, start);
  const after = comment.slice(end);
  const prefix = before && !before.endsWith('\n') ? '\n' : '';
  const suffix = after && !after.startsWith('\n') ? '\n' : '';
  const next = before + prefix + snippet + suffix + after;
  if (next.length > 5000) {
   throw new Error('Comment is too long to attach another image (5,000 characters max).');
  }
  comment = next;
  return before.length + prefix.length + snippet.length;
 }

 async function attachImages(files: File[]) {
  const images = files.filter(file => !file.type || file.type.startsWith('image/'));
  if (!images.length) {
   uploadError = 'Choose a PNG, JPEG, WebP, or GIF image.';
   return;
  }
  uploadError = '';
  const start = input && !preview ? (input.selectionStart ?? comment.length) : comment.length;
  const end = input && !preview ? (input.selectionEnd ?? start) : start;
  uploading += images.length;
  const snippets: string[] = [];
  const errors: string[] = [];
  try {
   for (const file of images) {
    try {
     const uploaded = await uploadCommentImage(file);
     snippets.push(`![${uploaded.alt}](${uploaded.url})`);
    } catch (cause) {
     errors.push(cause instanceof Error ? cause.message : 'Could not upload image.');
    } finally {
     uploading = Math.max(0, uploading - 1);
    }
   }
   if (snippets.length) {
    try {
     const cursor = insertMarkdown(snippets.join('\n'), start, end);
     if (!preview && input) {
      await tick();
      input.focus();
      input.setSelectionRange(cursor, cursor);
     }
    } catch (cause) {
     errors.push(cause instanceof Error ? cause.message : 'Could not insert image.');
    }
   }
   if (errors.length) uploadError = errors[0];
  } finally {
   uploading = 0;
  }
 }

 function handleFileInput(event: Event) {
  const target = event.currentTarget as HTMLInputElement;
  const files = target.files ? Array.from(target.files) : [];
  target.value = '';
  if (files.length) void attachImages(files);
 }

 function handlePaste(event: ClipboardEvent) {
  if (busy) return;
  const items = Array.from(event.clipboardData?.items ?? []);
  const files = items
   .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
   .map(item => item.getAsFile())
   .filter((file): file is File => !!file);
  if (!files.length) return;
  event.preventDefault();
  void attachImages(files);
 }

 function hasDraggedFiles(event: DragEvent) {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
 }

 function handleDragEnter(event: DragEvent) {
  if (!hasDraggedFiles(event) || busy) return;
  event.preventDefault();
  dragDepth++;
  dragging = true;
 }

 function handleDragOver(event: DragEvent) {
  if (!hasDraggedFiles(event) || busy) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
 }

 function handleDragLeave(event: DragEvent) {
  if (!dragging) return;
  event.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dragging = false;
 }

 function handleDrop(event: DragEvent) {
  if (!hasDraggedFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  dragging = false;
  if (busy) return;
  const files = Array.from(event.dataTransfer?.files ?? []);
  if (files.length) void attachImages(files);
 }

 function post(commentAction?: CommentAction) {
  menuOpen = false;
  if (disabled) return;
  uploadError = '';
  action.run(async () => {
   await submit(comment, commentAction);
   preview = false;
   comment = '';
  });
 }

 function closeOutside(event: Event) {
  if (menuOpen && (!split || !split.contains(event.target as Node))) menuOpen = false;
 }

 async function focusItem(direction: number) {
  if (!split) return;
  menuOpen = true;
  await tick();
  if (!split || !menuOpen) return;
  const items = Array.from(split.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled'));
  if (!items.length) return;
  const index = items.findIndex(item => item === document.activeElement);
  const next = index < 0 ? (direction > 0 ? 0 : items.length - 1) : (index + direction + items.length) % items.length;
  items[next]?.focus();
 }

 function menuKey(event: KeyboardEvent) {
  if (!menuOpen && event.target !== toggle) return;
  if (event.key === 'Escape' && menuOpen) {
   event.preventDefault();
   menuOpen = false;
   toggle?.focus();
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
   event.preventDefault();
   focusItem(event.key === 'ArrowDown' ? 1 : -1);
  } else if (event.key === 'Tab') {
   menuOpen = false;
  }
 }
</script>

<svelte:window onpointerdown={closeOutside} onfocusin={closeOutside} />

<form class="comment-composer" class:dragging onsubmit={(event) => { event.preventDefault(); post(); }}
 ondragenter={handleDragEnter} ondragover={handleDragOver} ondragleave={handleDragLeave} ondrop={handleDrop}>
 <div class="editor-bar">
  <button type="button" aria-pressed={!preview} onclick={() => preview = false}>Write</button>
  <button type="button" aria-pressed={preview} onclick={showPreview}>Preview</button>
  <button type="button" class="attach-image" disabled={busy} onclick={() => fileInput.click()}>
   <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true">
    <path stroke-linecap="round" stroke-linejoin="round" d="m2.25 15.75 5.159-5.159a2.25 2.25 0 0 1 3.182 0l5.159 5.159m-1.5-1.5 1.409-1.409a2.25 2.25 0 0 1 3.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H3.75A1.5 1.5 0 0 0 2.25 6v12a1.5 1.5 0 0 0 1.5 1.5Zm10.5-11.25h.008v.008h-.008V8.25Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z" />
   </svg>
   {uploading > 0 ? (uploading > 1 ? `Uploading ${uploading} images…` : 'Uploading image…') : 'Add image'}
  </button>
  <input bind:this={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onchange={handleFileInput} />
 </div>
 <label hidden={preview}>
  {#if initialBody !== undefined}Edit comment{:else if replyingTo}Replying to {replyingTo}{:else}<span class="sr-only">Add a comment</span>{/if}
  <textarea bind:this={input} bind:value={comment} disabled={busy} required maxlength="5000"
   onpaste={handlePaste}
   rows={replyingTo ? 2 : 3} placeholder={replyingTo ? 'Write a reply…' : 'Add a comment…'}></textarea>
 </label>
 {#if preview}
  <div class="preview">
   {#if comment.trim()}
    <CommentMarkdown body={comment} mentions={previewMentions} docId={previewId} />
   {:else}
    <small>Nothing to preview yet.</small>
   {/if}
  </div>
 {/if}
 {#if !preview && input}
  <div class="suggestions mention-menu" use:mentionMenu={{input,people:mentionable,search,render}} aria-label="Mention suggestions">
   {#each suggestions as row}
    <button type="button" class="secondary" onclick={row.choose}>
     {#if row.person}<UserAvatar user={row.person} size={18} />{/if} <span>{row.label}</span>
    </button>
   {/each}
  </div>
 {/if}
 <div class="actions">
  {#if cancel}
   <button type="button" class="secondary" onclick={cancel} disabled={busy}>Cancel</button>
  {/if}
  {#if initialBody === undefined && !replyingTo && (allowChanges || allowApproval)}
   <div class="split" bind:this={split}>
    <button class="primary" {disabled}>Comment</button>
    <button class="toggle" type="button" bind:this={toggle} {disabled}
     aria-label="More comment actions" aria-haspopup="menu" aria-expanded={menuOpen}
     onkeydown={menuKey}
     onclick={() => { if (menuOpen) menuOpen = false; else focusItem(1); }}>
     <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
     </svg>
    </button>
    {#if menuOpen}
     <div role="menu" aria-label="Comment actions" tabindex="-1" onkeydown={menuKey}>
      <button type="button" role="menuitem" tabindex="-1" {disabled} onclick={() => post()}>Comment</button>
      {#if allowChanges}
       <button type="button" role="menuitem" tabindex="-1" {disabled} onclick={() => post('require_changes')}>Comment and require changes</button>
      {/if}
      {#if allowApproval}
       <button type="button" role="menuitem" tabindex="-1" {disabled} onclick={() => post('approve')}>Comment and approve</button>
      {/if}
     </div>
    {/if}
   </div>
  {:else}
   <button {disabled}>{initialBody !== undefined ? 'Save changes' : replyingTo ? 'Post reply' : 'Comment'}</button>
  {/if}
 </div>
 <FormMessages error={$action.error || uploadError} />
</form>

<style>
 form.comment-composer {
  margin-top: 16px;
  padding: 14px;
  background: var(--fn-canvas);
  border: 1px solid var(--fn-border);
  border-radius: 14px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
 }

 form.comment-composer:focus-within {
  border-color: var(--fn-ink);
  box-shadow: 0 0 0 1px var(--fn-ink);
 }
 form.comment-composer.dragging {
  border-color: var(--fn-accent);
  border-style: dashed;
  background: color-mix(in srgb, var(--fn-soft) 55%, var(--fn-canvas));
  box-shadow: none;
 }
 @media (prefers-reduced-motion: reduce) {
  form.comment-composer { transition: none; }
 }
 .editor-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  margin-bottom: 10px;
 }
 .editor-bar button {
  background: transparent;
  color: var(--fn-muted);
  font-size: 13px;
  padding: 5px 9px;
 }
 .editor-bar .attach-image {
  display: inline-flex;
  align-items: center;
  gap: 5px;
 }
 .editor-bar .attach-image:hover:not(:disabled) {
  color: var(--fn-ink);
 }
 .editor-bar button[aria-pressed="true"] {
  background: var(--fn-surface);
  border-color: var(--fn-border);
  color: var(--fn-ink);
 }
 .preview { min-height: 80px; padding: 4px; margin-bottom: 10px; }
 form label[hidden] { display: none; }
 form label { margin: 0 0 10px; }
 form.comment-composer textarea {
  padding: 4px;
  min-height: 68px;
  border: 0;
  background: transparent;
  font-weight: 400;
 }
 form.comment-composer textarea:focus {
  outline: 2px solid transparent;
 }
 @media (forced-colors: active) {
  form.comment-composer textarea:focus { outline-color: Highlight; }
 }

 .actions button { padding: 7px 12px; font-size: 13px; }
 .actions, .suggestions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
 }
 .actions { justify-content: flex-end; }
 .split { position: relative; display: inline-flex; }
 .split .primary { border-radius: var(--fn-radius) 0 0 var(--fn-radius); }
 .split .toggle {
  display: grid;
  place-items: center;
  border-radius: 0 var(--fn-radius) var(--fn-radius) 0;
  border-left: 1px solid color-mix(in srgb, var(--fn-accent-contrast, white) 35%, transparent);
  padding-inline: 8px;
 }
 [role="menu"] {
  position: absolute;
  bottom: calc(100% + 6px);
  right: 0;
  z-index: 5;
  width: max-content;
  max-width: calc(100vw - 80px);
  padding: 4px;
  border: 1px solid var(--fn-border);
  border-radius: 10px;
  background: var(--fn-surface);
  box-shadow: 0 6px 20px #0002;
 }
 .split [role="menuitem"] {
  display: block;
  width: 100%;
  text-align: left;
  background: transparent;
  color: var(--fn-ink);
  border-radius: 6px;
 }
 .split [role="menuitem"]:is(:hover, :focus) { background: var(--fn-canvas); }
 .suggestions { flex-direction: column; align-items: stretch; flex-wrap: nowrap; gap: 4px; }
 .suggestions span { overflow-wrap: anywhere; text-align: left; }
 .suggestions button {
  border: 0;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  font-size: 12px;
 }
 .suggestions button:hover {
  background: var(--fn-soft);
  filter: none;
 }
</style>
