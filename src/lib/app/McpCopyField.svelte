<script lang="ts">
 export let label: string;
 export let value: string;
 export let secret = false;
 let input: HTMLInputElement;
 let message = '';

 async function copy() {
  try {
   await navigator.clipboard.writeText(value);
   message = secret ? 'Key copied.' : 'Link copied. Paste it into your chat app.';
  } catch {
   input.select();
   message = 'Use your device’s Copy command to copy the selected text.';
  }
 }
</script>

<div class="copy-field">
 <label>{label}
  <input readonly bind:this={input} {value} class:secret onclick={() => input.select()} />
 </label>
 <button type="button" class:secondary={secret} onclick={copy}>{secret ? 'Copy key' : 'Copy link'}</button>
</div>
{#if message}<small role="status">{message}</small>{/if}

<style>
 .copy-field { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 10px; }
 .copy-field label { margin: 0; min-width: 0; font-weight: 500; overflow-wrap: anywhere; }
 .copy-field input { font-size: 14px; }
 .copy-field .secret { font-family: ui-monospace, monospace; }
 small { margin-top: 6px; }
 @media (max-width: 480px) {
  .copy-field { grid-template-columns: minmax(0, 1fr); }
  .copy-field button { justify-self: start; }
 }
</style>
