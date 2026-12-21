<script lang="ts">
 import '#lib/theme.css';
 import defaultIcon from '#lib/pindrop.svg';
 import { page } from '$app/state';
 import { onMount } from 'svelte';
 import { sessionChanges } from '#lib/app/api.ts';
 import { brandingThemeCss, DEFAULT_BRANDING } from '#lib/branding.ts';
 let { data, children } = $props();
 let branding = $derived(page.data.branding ?? data?.branding ?? DEFAULT_BRANDING);
 let themeCss = $derived(brandingThemeCss(branding.accentColor));
 let iconUrl = $derived(branding.faviconUrl || branding.logoUrl || defaultIcon);
 onMount(() => {
  const channel = sessionChanges;
  if (!channel) return;
  channel.onmessage = () => {
   const route = page.route.id;
   if (route === '/oauth/authorize' || (route === '/files/[id]' && page.data.account) ||
       (route === '/join/[token]' && page.data.connectedFiles?.length)) {
    // Discard drafts and private previews before the new session loads.
    document.body.replaceChildren();
    location.replace(location.href);
   } else if (route?.startsWith('/(app)/') || route === '/organizations' || route === '/billing') location.reload();
  };
  return () => { channel.onmessage = null; };
 });
</script>
<svelte:head>
 <meta name="theme-color" content={branding.accentColor} />
 <link rel="icon" href={iconUrl} />
 {#if themeCss}<svelte:element this={'style'}>{themeCss}</svelte:element>{/if}
</svelte:head>
{@render children()}
<style>
 :global(:root) {
  --shell-max-width: 1190px;
  --gutter: clamp(18px, 5vw, 88px);
 }
 :global(main), :global(.bar-inner) {
  width: min(var(--shell-max-width), 100% - 2 * var(--gutter));
  margin-inline: auto;
 }
 :global(.bar-inner) {
  display: flex;
  align-items: center;
  justify-content: space-between;
 }
 :global(.standalone) {display:flex;flex-direction:column;min-height:100svh}
 :global(.dashed-divider::after), :global(hr) {
  --dash-color: var(--divider-color, var(--fn-border));
  height: 1.5px;
  border: 0;
  background: repeating-linear-gradient(to right, var(--dash-color) 0 10px, transparent 10px 16px);
 }
 :global(.dashed-divider::after) {
  content: '';
  position: absolute;
  inset-inline: 0;
  pointer-events: none;
 }
 :global(header.dashed-divider::after) {bottom:0}
 :global(footer.dashed-divider::after) {top:0}

 :global(body){margin:0;background:var(--fn-surface);color:var(--fn-ink)}
 :global(html){background:var(--fn-surface);color:var(--fn-ink)}
 :global(html:has(dialog:modal, [aria-modal="true"])){overflow:hidden}
 :global(input),:global(select),:global(textarea){background:var(--fn-surface);color:var(--fn-ink)}
 :global(*){scrollbar-width:thin;scrollbar-color:var(--fn-scroll) transparent}
</style>
