<script lang="ts">
 import { onMount } from 'svelte';
 import { createFormAction } from './action';
 import FormMessages from './FormMessages.svelte';
 import CommentMarkdown from '../CommentMarkdown.svelte';
 import { insertMention, mentionQuery, type Mention } from '../mentions';
 import UserAvatar from '../UserAvatar.svelte';

 type Participant = Mention & { username: string; firstName?: string; lastName?: string };
 export let mentionable: Participant[];
 export let submit: (body: string) => Promise<void>;
 export let replyingTo = '';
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

 let caret = 0;
 function trackCaret() { caret = input.selectionStart; }
 $: query = mentionQuery(comment,caret);
 $: suggestions = query === undefined ? [] : mentionable.filter(person =>
  [person.username, person.firstName, person.lastName].some(value => value?.toLowerCase().startsWith(query))
 ).slice(0, 6);

 function tag(username: string) {
  comment = insertMention(input,username);
  trackCaret();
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
  <button type="button" aria-pressed={preview} onclick={() => preview = true}>Preview</button>
  <small>Markdown supported</small>
 </div>
 <label hidden={preview}>
  {#if initialBody !== undefined}Edit comment{:else if replyingTo}Replying to {replyingTo}{:else}<span class="sr-only">Add a comment</span>{/if}
  <textarea bind:this={input} bind:value={comment} oninput={trackCaret} onkeyup={trackCaret} onclick={trackCaret} disabled={$action.busy} required maxlength="5000"
   rows={replyingTo ? 2 : 3} placeholder={replyingTo ? 'Write a reply…' : 'Add a comment…'}></textarea>
 </label>
 {#if preview}
  <div class="preview">
   {#if comment.trim()}
    <CommentMarkdown body={comment} mentions={mentionable} docId={previewId} />
   {:else}
    <small>Nothing to preview yet.</small>
   {/if}
  </div>
 {/if}
 {#if !preview && suggestions.length}
  <div class="suggestions" aria-label="Mention suggestions">
   {#each suggestions as person}
    <button type="button" class="secondary" onclick={() => tag(person.username)}>
     <UserAvatar user={person} size={18} /> @{person.username}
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
 .suggestions { margin-bottom: 12px; }
 .suggestions button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 9px;
  font-size: 12px;
 }
</style>
