<script lang="ts">
 import '$lib/theme.css';
 import { brandingThemeCss, DEFAULT_BRANDING } from '$lib/branding';
 let { data, children } = $props();
 let branding = $derived(data?.branding ?? DEFAULT_BRANDING);
 let themeCss = $derived(brandingThemeCss(branding.accentColor));
 let iconUrl = $derived(branding.faviconUrl || branding.logoUrl);
</script>
<svelte:head>
 <meta name="theme-color" content={branding.accentColor} />
 {#if iconUrl}<link rel="icon" href={iconUrl} />{/if}
 {#if themeCss}<svelte:element this={'style'}>{themeCss}</svelte:element>{/if}
</svelte:head>
{@render children()}
<style>
 :global(body){margin:0;background:var(--fn-surface);color:var(--fn-ink)}
 :global(html){background:var(--fn-surface);color:var(--fn-ink)}
 :global(input),:global(select),:global(textarea){background:var(--fn-surface);color:var(--fn-ink)}
 :global(*){scrollbar-width:thin;scrollbar-color:var(--fn-scroll) transparent}
</style>
