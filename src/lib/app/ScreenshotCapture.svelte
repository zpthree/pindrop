<script lang="ts">
 import { invalidate } from '$app/navigation';
 import { onDestroy } from 'svelte';
 import type { CaptureViewport, PinPosition } from '#lib/pin-selection.ts';
 import { api } from './api';
 import { createFormAction } from './action';
 import FeedbackDialog from './FeedbackDialog.svelte';
 import FormMessages from './FormMessages.svelte';

 export let issueUrl: string;
 export let reportId: string;
 export let projectId: string;
 export let version: number;
 export let widgetEnabled: boolean;
 export let onSaved: () => void;

 const action = createFormAction();
 $: page = issueUrl.split('#')[0];
 $: origin = URL.canParse(page) && /^https?:/i.test(page) ? new URL(page).origin : '';
 let tab: Window | null;
 let timer: number;
 let waiting = false;
 let capture: {screenshot: string; screenshotPin: PinPosition; viewport: CaptureViewport} | null = null;
 let startVersion: number;

 function stop() {
  clearInterval(timer);
  if (typeof window !== 'undefined') window.removeEventListener('message', receive);
  if (origin && tab && !tab.closed) tab.postMessage({type:'fieldnotes-stop-update', reportId}, origin);
  tab = null;
  waiting = false;
 }
 onDestroy(stop);

 function receive(event: MessageEvent) {
  const data = event.data;
  if (event.origin !== origin || event.source !== tab || data?.reportId !== reportId ||
   data.projectId !== projectId || data.page !== page) return;
  if (data.type === 'fieldnotes-update-ready') clearInterval(timer);
  if (data.type !== 'fieldnotes-update-result' || typeof data.screenshot !== 'string' ||
   !data.screenshot.startsWith('data:image/png;base64,') || data.screenshot.length > 2800000 ||
   !data.screenshotPin || !data.viewport) return;
  capture = {screenshot:data.screenshot, screenshotPin:data.screenshotPin, viewport:data.viewport};
  stop();
  window.focus();
 }

 export function launch() {
  stop();
  if (!origin) return;
  startVersion = version;
  waiting = true;
  tab = window.open('about:blank', '_blank');
  if (!tab) return;
  tab.opener = null;
  tab.location.replace(issueUrl);
  if (!widgetEnabled) return;
  // The widget can load asynchronously, including after a redirect to sign in.
  let attempts = 0;
  window.addEventListener('message', receive);
  timer = window.setInterval(() => {
   if (!origin || !tab || tab.closed || ++attempts > 120) { clearInterval(timer); return; }
   tab.postMessage({type:'fieldnotes-start-update', reportId, projectId, page}, origin);
  }, 500);
 }

 async function save() {
  await api('reports/' + reportId + '/screenshot', 'POST', {...capture, widgetPage:page, projectId});
  try {
   await invalidate('app:detail');
  } finally {
   capture = null;
   onSaved();
  }
 }

 // The extension saves directly with the paired account.
 $: if (waiting && version > startVersion) { stop(); onSaved(); }
</script>

<svelte:window onfocus={() => { if (waiting) void invalidate('app:detail'); }} />

{#if waiting || capture}
 <FeedbackDialog title={capture ? 'Review screenshot' : 'Capture screenshot'} onClose={() => { stop(); capture = null; action.clear(); }} lockClose={$action.busy}>
  {#if capture}
   <p>Check the captured tab for private information before sharing it with your team.</p>
   <img src={capture.screenshot} alt="Screenshot preview" />
   <FormMessages error={$action.error} />
   <div class="form-actions">
    <button type="button" disabled={$action.busy} onclick={() => action.run(save)}>{$action.busy ? 'Saving…' : 'Save screenshot'}</button>
    <button type="button" class="secondary" disabled={$action.busy} onclick={() => { capture = null; action.clear(); }}>Discard</button>
   </div>
  {:else if !tab}
   <p>Allow this site to open a new tab and try again.</p>
  {:else}
   <p>On the pinned page, open the pin in the extension and select <strong>{version ? 'Update screenshot' : 'Add screenshot'}</strong>.</p>
   {#if widgetEnabled}<p>If the page uses the widget, select <strong>Capture screenshot</strong>, share that tab and return here to review it.</p>{/if}
  {/if}
 </FeedbackDialog>
{/if}

<style>
 img { display:block; width:100%; max-height:50dvh; object-fit:contain; background:var(--fn-canvas); border-radius:var(--fn-radius); }
</style>
