<script lang="ts">
 import { formatBytes, type StorageUsage } from '#lib/billing.ts';

 export let storage: StorageUsage;
 export let compact = false;
 $: ({ usedBytes, limitBytes, planName } = storage);
 $: amount = formatBytes(usedBytes) + (limitBytes ? ' of ' + formatBytes(limitBytes) : '') + ' used';
 $: full = limitBytes !== null && usedBytes >= limitBytes;
 $: remaining = limitBytes === null ? null : limitBytes - usedBytes;
</script>

<div class="storage" class:compact class:full>
 <div class="amount">
  <strong>{planName ? planName + ' storage' : 'Storage'}</strong>
  <span title={usedBytes.toLocaleString('en-US') + ' bytes used'}>
   {amount}
  </span>
 </div>
 {#if limitBytes}
  {@const value = Math.max(0, Math.min(usedBytes, limitBytes))}
  <div class="track" role="meter" aria-label="Organization storage" aria-valuemin="0" aria-valuemax={limitBytes}
   aria-valuenow={value} aria-valuetext={amount}>
   <div style:width={100 * value / limitBytes + '%'} class:filled={value > 0}></div>
  </div>
 {/if}
 {#if full}
  <div class="warning">
   {remaining && remaining < 0 ? formatBytes(-remaining) + ' over the limit.' : 'Storage full.'}
   {#if !compact}Existing files are safe. New uploads, comment images and screenshots are paused until more space is available.{/if}
  </div>
 {:else if remaining !== null && limitBytes && remaining <= limitBytes * 0.1}
  <div class="warning">{formatBytes(remaining)} remaining</div>
 {/if}
 {#if !compact}
  <div>Shared across uploads, comment images and all saved screenshot versions.</div>
 {/if}
</div>

<style>
 .storage {display:grid;gap:8px;margin:18px 0;color:var(--fn-muted);font-size:13px;line-height:1.45}
 .storage.compact {gap:6px;margin:0;font-size:12px}
 .amount {display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:2px 10px;font-variant-numeric:tabular-nums}
 .amount strong {color:var(--fn-ink);font-weight:600}
 .track {height:7px;border-radius:6px;background:var(--fn-border);overflow:hidden}
 .track div {height:100%;border-radius:inherit;background:var(--fn-accent)}
 .filled {min-width:3px}
 .compact .track {height:5px}
 .full .track div {background:var(--fn-error-ink)}
 .warning {color:var(--fn-error-ink);font-weight:600}
</style>
