<script lang="ts">
 import { renderComment } from './comment-markdown';
 import type { Mention } from './mentions';
 import './comment-markdown.css';

 export let body: string;
 export let mentions: Mention[] = [];
 export let profileBase = '/users/';
 export let docId: string;
 export let linkImages = false;
 export let disabled = false;
 export let onToggleTask: ((index: number, checked: boolean) => void | Promise<void>) | undefined = undefined;

 function handleChange(event: Event) {
  if (!onToggleTask || disabled) return;
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || target.type !== 'checkbox') return;
  const raw = target.dataset.taskIndex;
  if (raw === undefined) return;
  const index = Number(raw);
  if (!Number.isSafeInteger(index) || index < 0) return;
  void onToggleTask(index, target.checked);
 }
</script>

<div class="comment-markdown" onchange={onToggleTask ? handleChange : undefined}>
 {@html renderComment(body, mentions, docId, profileBase, linkImages, {
  interactiveTasks: Boolean(onToggleTask),
  disabledTasks: disabled
 })}
</div>
