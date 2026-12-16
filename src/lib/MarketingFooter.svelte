<script lang="ts">
 import SiteFooter from './SiteFooter.svelte';
 import ThemeSwitcher from './ThemeSwitcher.svelte';

 export let page: 'home' | 'guide' | 'login' = 'home';
</script>

<SiteFooter marketing>
 {#if page === 'guide'}
  <a class="footer-link" href="#top">
   Back to top
   <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 10.5 12 3m0 0 7.5 7.5M12 3v18" />
   </svg>
  </a>
 {:else}
  <a href="/style-guide">Style guide</a>
 {/if}
 {#if page === 'login'}
  <div class="appearance"><ThemeSwitcher /></div>
 {:else}
  <a class="footer-link" href="/login">
   Sign in
   <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
    <path stroke-linecap="round" stroke-linejoin="round" d="M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3" />
   </svg>
  </a>
 {/if}
</SiteFooter>

<style>
 .footer-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
 }
 .footer-link svg {
  width: 15px;
  height: 15px;
  flex: none;
 }
 .appearance {
  --fn-canvas: var(--page);
  --fn-border: var(--rule);
  --fn-muted: var(--subtle);
  --fn-accent: var(--text);
  --fn-accent-contrast: var(--page);
  display: flex;
 }
 @media(max-width:540px) {
  .appearance {width:100%;justify-content:center}
 }
</style>
