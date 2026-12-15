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

 export let reportId: string;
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
 let preview = false;
 $: previewId = initialBody !== undefined ? 'edit-preview' : replyingTo ? 'reply-preview' : 'comment-preview';

 onMount(() => {
  if (replyingTo || initialBody !== undefined) input.focus();
 });

 let suggestions: MenuChoice[] = [];
 let previewMentions: Participant[] = [];
 const search = (query:string,after:string) => api('reports/'+reportId+'/mentions','POST',{query,after});
 function render(rows:MenuChoice[]) { suggestions = [...rows]; }
 async function showPreview() {
  preview = true;
  // A reclaimed username may refer to someone else in the saved comment.
  previewMentions = editingId ? [] : mentionable;
  if (editingId ? !comment.includes('@') : !/@\S+@/.test(comment)) return;
  const body = comment, id = reportId, commentId = editingId;
  try {
   const people = await api('reports/'+id+'/mentions','POST',{preview:body,commentId});
   if (preview && comment === body && reportId === id && editingId === commentId) previewMentions = people;
  } catch { /* Keep the local Markdown preview available offline. */ }
 }

 let menuOpen = false;
 let split: HTMLDivElement;
 let toggle: HTMLButtonElement;
 $: disabled = $action.busy || !comment.trim();

 function post(commentAction?: CommentAction) {
  menuOpen = false;
  if (disabled) return;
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

<form onsubmit={(event) => { event.preventDefault(); post(); }}>
 <div class="editor-bar">
  <button type="button" aria-pressed={!preview} onclick={() => preview = false}>Write</button>
  <button type="button" aria-pressed={preview} onclick={showPreview}>Preview</button>
  <small>Markdown supported</small>
 </div>
 <label hidden={preview}>
  {#if initialBody !== undefined}Edit comment{:else if replyingTo}Replying to {replyingTo}{:else}<span class="sr-only">Add a comment</span>{/if}
  <textarea bind:this={input} bind:value={comment} disabled={$action.busy} required maxlength="5000"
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
  <small>Type @ to tag a project participant.</small>
  {#if cancel}
   <button type="button" class="secondary" onclick={cancel} disabled={$action.busy}>Cancel</button>
  {/if}
  {#if initialBody === undefined && !replyingTo && (allowChanges || allowApproval)}
   <div class="split" bind:this={split}>
    <button class="primary" {disabled}>Post comment</button>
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
      <button type="button" role="menuitem" tabindex="-1" {disabled} onclick={() => post()}>Post comment</button>
      {#if allowChanges}
       <button type="button" role="menuitem" tabindex="-1" {disabled} onclick={() => post('require_changes')}>Post comment and require changes</button>
      {/if}
      {#if allowApproval}
       <button type="button" role="menuitem" tabindex="-1" {disabled} onclick={() => post('approve')}>Post comment and approve</button>
      {/if}
     </div>
    {/if}
   </div>
  {:else}
   <button {disabled}>{initialBody !== undefined ? 'Save changes' : replyingTo ? 'Post reply' : 'Post comment'}</button>
  {/if}
 </div>
 <FormMessages error={$action.error} />
</form>

<style>
 form {
  margin-top: 16px;
  padding: 14px;
  background: var(--fn-canvas);
  border: 1px solid var(--fn-border);
  border-radius: 14px;
 }

 form:focus-within { border-color: var(--fn-focus); }
 .editor-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 10px;
 }
 .editor-bar small { margin-left: auto; }
 .editor-bar button {
  background: transparent;
  color: var(--fn-muted);
  font-size: 13px;
  padding: 5px 9px;
 }
 .editor-bar button[aria-pressed="true"] {
  background: var(--fn-surface);
  border-color: var(--fn-border);
  color: var(--fn-ink);
 }
 .preview { min-height: 80px; padding: 4px; margin-bottom: 10px; }
 form label[hidden] { display: none; }
 form label { margin: 0 0 10px; }
 form textarea {
  padding: 4px;
  min-height: 68px;
  border: 0;
  background: transparent;
  font-weight: 400;
 }

 .actions button { padding: 7px 12px; font-size: 13px; }
 .actions, .suggestions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
 }
 .split { position: relative; display: inline-flex; margin-left: auto; }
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
 .actions small { margin-right: auto; }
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
</style>
