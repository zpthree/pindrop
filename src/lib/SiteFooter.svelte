<script lang="ts">
 import './marketing.css';
 import BrandMark from './BrandMark.svelte';
 import type { PublicBranding } from './branding';

 export let branding: PublicBranding | undefined = undefined;
 export let marketing = false;
 export let embedded = false;
</script>

<footer class="marketing-bar dashed-divider" class:compact={!marketing} class:embedded>
 <div class="bar-inner">
  {#if !embedded || marketing || branding}
   <div class="identity">
    {#if marketing || branding}
     <a class="footer-brand" href={marketing ? '/' : '/inbox'}><BrandMark {branding} size="sm" /></a>
    {/if}
    {#if !embedded}<span>Created by <a href="https://zachpatrick.com/" target="_blank" rel="noopener noreferrer">Zach Patrick</a></span>{/if}
   </div>
  {/if}
  <nav aria-label="Footer">
   <div class="legal">
    <a href="/privacy" target={embedded ? '_blank' : undefined} rel="noreferrer">Privacy Policy</a>
    <a href="/terms" target={embedded ? '_blank' : undefined} rel="noreferrer">Terms and Conditions</a>
   </div>
   <slot />
  </nav>
 </div>
</footer>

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
 :global(.landing) footer {padding-block:clamp(30px,3.6vw,49px);font:520 clamp(13px,1.21vw,16px)/1.35 'DM Sans Variable',sans-serif}
 :global(.landing) footer::after {content:none}
 :global(.landing) .footer-brand {font-size:clamp(17px,1.7vw,23px)}
 :global(.landing) .identity span {font-size:.93em;font-weight:430}
 :global(.landing) .identity span a {font-weight:inherit}
 @media(max-width:860px) {
  .bar-inner {flex-direction:column}
  .identity, nav {justify-content:center}
 }
 @media(max-width:540px) {
  .identity {flex-direction:column}
  nav {font-size:13px;column-gap:16px}
  .legal {width:100%}
  :global(.landing) .identity {flex-direction:row;justify-content:space-between;width:100%}
 }
</style>
