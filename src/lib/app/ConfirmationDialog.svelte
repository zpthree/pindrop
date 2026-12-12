<script module lang="ts">
 import { createContext } from 'svelte';

 type Confirmation = {
  title: string;
  message: string;
  label: string;
 };

 export const [useConfirmation, provideConfirmation] = createContext<(options: Confirmation) => Promise<boolean>>();
</script>

<script lang="ts">
 import { dismissBackdrop } from '#lib/app/dismiss-backdrop.ts';
 import { onDestroy, tick } from 'svelte';
 import { afterNavigate } from '$app/navigation';

 let dialog: HTMLDialogElement;
 let request: Confirmation | undefined;
 let resolve: ((accepted: boolean) => void) | undefined;

 export async function ask(options: Confirmation) {
  if (request) return false;
  request = options;
  await tick();
  if (!request) return false;
  dialog.showModal();
  return new Promise<boolean>(done => resolve = done);
 }

 function finish(accepted: boolean) {
  dialog?.close();
  request = undefined;
  resolve?.(accepted);
  resolve = undefined;
 }

 afterNavigate(() => finish(false));
 onDestroy(() => finish(false));
</script>

<dialog bind:this={dialog} use:dismissBackdrop={() => finish(false)} aria-labelledby="confirmation-title" aria-describedby="confirmation-message"
 oncancel={event => { event.preventDefault(); finish(false); }}>
 {#if request}
  <h2 id="confirmation-title">{request.title}</h2>
  <p id="confirmation-message">{request.message}</p>
  <div class="form-actions">
   <button type="button" class="secondary" onclick={() => finish(false)}>Cancel</button>
   <button type="button" onclick={() => finish(true)}>{request.label}</button>
  </div>
 {/if}
</dialog>

<style>
 dialog {
  width: min(420px, calc(100% - 32px));
  max-height: calc(100dvh - 32px);
  padding: clamp(20px, 5vw, 28px);
  color: var(--fn-ink);
  background: var(--fn-surface);
  border: 1px solid var(--fn-border);
  border-radius: 16px;
  --shade: color-mix(in srgb, var(--fn-sidebar) 40%, black);
  box-shadow: 0 20px 80px color-mix(in srgb, var(--shade) 20%, transparent);
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
 }
 dialog::backdrop {
  background: color-mix(in srgb, var(--shade) 40%, transparent);
  backdrop-filter: blur(3px);
 }
 h2 { margin: 0; line-height: 1.25; }
 dialog p { margin: 10px 0 0; color: var(--fn-body); }
 dialog .form-actions { justify-content: flex-end; margin-top: 24px; gap: 10px; }
 button:focus-visible { outline: 2px solid var(--fn-focus); outline-offset: 3px; }
</style>
