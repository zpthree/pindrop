<script lang="ts">
 import './marketing.css';
 import { page } from '$app/state';
 import BrandMark from './BrandMark.svelte';
 import type { PublicBranding } from './branding';
 import { normalizeChangelogRef } from './changelog.ts';

 export let branding: PublicBranding | undefined = undefined;
 export let embedded = false;
 export let siteOrigin: string | null | undefined = undefined;

 $: resolvedSiteOrigin = siteOrigin !== undefined ? siteOrigin : (page.data.siteOrigin as string | null | undefined) ?? null;
 $: onChangelog = page.url.pathname === '/changelog';
 $: changelogRef = onChangelog ? normalizeChangelogRef(page.url.searchParams.get('ref')) : null;
 $: changelogHref = onChangelog ? (changelogRef ? `/changelog?ref=${changelogRef}` : '/changelog') : '/changelog?ref=app';
</script>

{#if !embedded || branding || resolvedSiteOrigin || $$slots.default}
<footer class="marketing-bar dashed-divider compact" class:embedded>
 <div class="bar-inner">
  {#if !embedded || branding}
   <div class="identity">
    {#if branding}
     <a class="footer-brand" href="/issues"><BrandMark {branding} size="sm" /></a>
    {/if}
    {#if !embedded}<span>Created by <a href="https://zachpatrick.com/" target="_blank" rel="noopener noreferrer">Zach Patrick</a></span>{/if}
   </div>
  {/if}
  {#if !embedded || resolvedSiteOrigin || $$slots.default}
  <nav aria-label="Footer">
   {#if !embedded}
    <a href={changelogHref} aria-current={onChangelog ? 'page' : undefined}>Changelog</a>
   {/if}
   {#if resolvedSiteOrigin}
    <div class="legal">
     <a href={resolvedSiteOrigin + '/privacy'} target={embedded ? '_blank' : undefined} rel={embedded ? 'noopener noreferrer' : 'noreferrer'}>Privacy Policy</a>
     <a href={resolvedSiteOrigin + '/terms'} target={embedded ? '_blank' : undefined} rel={embedded ? 'noopener noreferrer' : 'noreferrer'}>Terms and Conditions</a>
    </div>
   {/if}
   <slot />
  </nav>
  {/if}
 </div>
</footer>
{/if}

<style>
 footer {font:14px/1.5 ui-sans-serif, system-ui, sans-serif}
 :global(.standalone) > footer {margin-top:auto}
 .compact {padding-block:18px;color:var(--fn-body);font-size:13px}
 .identity, nav, .legal {display:flex;align-items:center;flex-wrap:wrap}
 .bar-inner {flex-wrap:wrap;gap:16px 24px}
 .identity {gap:6px 16px;min-width:0}
 .identity span {color:var(--subtle,var(--fn-muted));font-size:13px}
 .identity span a {text-decoration:underline;text-underline-offset:3px}
 nav {gap:10px clamp(16px,2.2vw,28px)}
 .legal {gap:inherit;justify-content:center}
 .footer-brand {max-width:100%}
 .compact .footer-brand {color:var(--fn-ink);font-size:15px}
 .embedded {background:white}
 @media(max-width:860px) {
  .bar-inner {flex-direction:column}
  .identity, nav {justify-content:center}
 }
 @media(max-width:540px) {
  .identity {flex-direction:column}
  nav {font-size:13px;column-gap:16px}
  .legal {width:100%}
 }
</style>
