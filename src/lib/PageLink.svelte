<script lang="ts">
 export let url:string;
 export let label:string|undefined=undefined;
 let message='';
 async function copy(){try{await navigator.clipboard.writeText(url);message='Copied';}catch{message='Select the URL above and copy it.';}}
</script>
{#if url.startsWith('file:')}
 <div class="file-link"><code>{url}</code><button type="button" onclick={copy}>Copy file URL</button><small>Paste into your browser’s address bar to open. You need access to the same drive or shared folder.</small>{#if message}<small role="status">{message}</small>{/if}</div>
{:else if /^https?:\/\//i.test(url)||url.startsWith('/files/')}<a href={url} target="_blank" rel="noreferrer">{label||url}</a>{:else}{label||url}{/if}
<style>
 a{color:var(--fn-accent-ink)}
 a,code{overflow-wrap:anywhere}code{display:block;white-space:normal;font:inherit;user-select:all}.file-link{margin:8px 0}button{margin:8px 0;padding:6px 10px;border:1px solid var(--fn-border);background:var(--fn-surface);color:var(--fn-body);font:inherit;cursor:pointer}small{display:block;color:var(--fn-body);font-size:12px}
</style>
