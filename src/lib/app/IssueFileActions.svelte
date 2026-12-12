<script lang="ts">
 export let url: string;
 export let reportId: string;
 export let extensionId: string;

 let message = '';
 let opening = false;
 let chooseManually = false;
 let picker: HTMLInputElement;
 $: local = url.startsWith('file:');
 $: pdf = new URL(url).pathname.toLowerCase().endsWith('.pdf');

 async function copy() {
  try {
   await navigator.clipboard.writeText(url);
   message = 'File URL copied';
  } catch {
   window.prompt('Copy file URL', url);
  }
 }

 async function openLocal() {
  if (opening) return;
  message = '';
  const startingUrl = url;
  if (pdf && extensionId && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
   opening = true;
   try {
    const result = await chrome.runtime.sendMessage(extensionId, { type: 'open-pdf-feedback', id: reportId });
    if (result?.ok) return;
   } catch {
    // Chrome can expose messaging even when the paired extension is absent.
   } finally {
    opening = false;
   }
  }
  // A web page cannot navigate directly to a local file. Request a local
  // selection without uploading the file or sending its contents to the app.
  if (!picker?.isConnected || startingUrl !== url) return;
  message = 'Choose the file on this device, or paste its copied URL into the address bar.';
  chooseManually = navigator.userActivation?.isActive === false;
  if (!chooseManually) picker.click();
 }

 function openSelected() {
  const file = picker.files?.[0];
  if (!file) return;
  picker.value = '';
  if (!['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain'].includes(file.type)) {
   message = 'To open this file type, paste the copied URL into the address bar.';
   return;
  }
  const objectUrl = URL.createObjectURL(file);
  window.open(objectUrl, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
  message = '';
 }
</script>

{#snippet openLabel()}
 Open file
 <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M15 3h6v6M21 3 10 14M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
 </svg>
{/snippet}

<div class="file-actions">
 <button type="button" class="secondary" onclick={copy}>
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
   stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
   <rect x="8" y="8" width="13" height="13" rx="2" />
   <path d="M15 5V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h1" />
  </svg>
  Copy file URL
 </button>
 {#if local}
  <button type="button" class="secondary" disabled={opening} onclick={openLocal}>{@render openLabel()}</button>
  {#if chooseManually}<button type="button" class="secondary" onclick={() => picker.click()}>Choose file</button>{/if}
  <input hidden type="file" bind:this={picker} accept={pdf ? '.pdf' : undefined} onchange={openSelected} />
 {:else if /^https?:\/\//i.test(url)}
  <a class="secondary" href={url} target="_blank" rel="noreferrer">{@render openLabel()}</a>
 {/if}
 {#if message}<small role="status">{message}</small>{/if}
</div>

<style>
 .file-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-left: auto;
  flex: none;
  max-width: min(100%, 320px);
 }
 .file-actions .secondary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  font-size: 13px;
  font-weight: 600;
 }
 .file-actions .secondary:hover { background: var(--fn-soft); }
 .file-actions small { flex-basis: 100%; text-align: right; }
</style>
