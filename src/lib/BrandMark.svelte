<script lang="ts">
 import { DEFAULT_BRANDING, type PublicBranding } from '$lib/branding';
 export let branding: Pick<PublicBranding, 'appName' | 'logoUrl' | 'logoIncludesName'> = DEFAULT_BRANDING;
 export let size: 'sm' | 'md' | 'lg' = 'md';
</script>
<span class="brand-mark {size}">
 {#if branding.logoUrl}
  <img
   class="brand-logo"
   class:logo-only={branding.logoIncludesName}
   src={branding.logoUrl}
   alt={branding.logoIncludesName ? branding.appName : ''}
  />
  {#if !branding.logoIncludesName}<span class="brand-name">{branding.appName}</span>{/if}
 {:else}
  <span class="brand-glyph" aria-hidden="true">◈</span>
  <span class="brand-name">{branding.appName}</span>
 {/if}
</span>
<style>
 .brand-mark{display:inline-flex;align-items:center;gap:9px;max-width:100%;vertical-align:middle;line-height:1.15}
 .brand-logo{display:block;flex-shrink:0;object-fit:contain;max-height:28px;max-width:120px}
 .brand-logo.logo-only{max-height:32px;max-width:190px}
 .brand-mark.sm .brand-logo{max-height:20px;max-width:96px}
 .brand-mark.sm .brand-logo.logo-only{max-height:22px;max-width:140px}
 .brand-mark.lg .brand-logo{max-height:34px;max-width:150px}
 .brand-mark.lg .brand-logo.logo-only{max-height:42px;max-width:240px}
 .brand-glyph{flex-shrink:0;color:var(--fn-accent)}
 .brand-name{min-width:0;overflow-wrap:anywhere}
</style>
