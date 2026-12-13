<script lang="ts">
 import {mentionMenu,type MenuChoice} from '../mention-menu';
 import { onMount } from 'svelte';
 import { createFormAction } from './action';
 import FormMessages from './FormMessages.svelte';
 import CommentMarkdown from '../CommentMarkdown.svelte';
 import type { Participant } from '../mentions';
 import {api} from './api';
 import UserAvatar from '../UserAvatar.svelte';

 export let reportId: string;
 export let mentionable: Participant[];
 export let submit: (body: string) => Promise<void>;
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
</script>

<form onsubmit={(event) => {
 event.preventDefault();
 if ($action.busy || !comment.trim()) return;
 action.run(async () => {
  await submit(comment);
  preview = false;
  comment = '';
 });
}}>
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
  <button disabled={$action.busy || !comment.trim()}>{initialBody !== undefined ? 'Save changes' : replyingTo ? 'Post reply' : 'Post comment'}</button>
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
