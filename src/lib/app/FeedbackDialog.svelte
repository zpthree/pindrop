<script lang="ts">
 import { onMount } from 'svelte';
 import { dismissBackdrop } from '#lib/app/dismiss-backdrop.ts';
 export let title: string;
 export let onClose: () => void;
 export let wide = false;
 export let lockClose = false;
 let dialog: HTMLDialogElement;
 onMount(() => {
  const modal = dialog;
  modal.showModal();
  return () => modal.close();
 });
 function dismiss() {
  if (lockClose) return;
  dialog.close();
  onClose();
 }
</script>

<dialog bind:this={dialog} class="modal" class:wide aria-label={title}
 use:dismissBackdrop={dismiss} oncancel={event => { event.preventDefault(); dismiss(); }}>
  <button type="button" class="close secondary" disabled={lockClose} onclick={dismiss}>Close</button>
  <h2>{title}</h2>
  <slot />
</dialog>

<style>
 .modal::backdrop {
  background: var(--fn-backdrop);
  backdrop-filter: blur(3px);
 }
 .modal {
  color: var(--fn-ink);
  border: 0;
  margin: auto;
  background: var(--fn-surface);
  border-radius: 16px;
  max-width: 540px;
  width: calc(100% - 32px);
  padding: 32px;
  max-height: 95dvh;
  overflow: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
 }
 .wide {
  max-width: 680px;
  padding-block: 28px;
  max-height: 92dvh;
  box-shadow: 0 20px 80px rgb(0 0 0 / 0.22);
 }
 .modal .close {position:absolute;top:18px;right:18px;padding:5px 10px}
 h2 {margin:0 0 14px;padding-right:70px}
 @media(max-width:700px) {
  .modal {padding:24px 20px}
 }
</style>
