<script lang="ts">
 import SiteFooter from './SiteFooter.svelte';
 import ThemeSwitcher from './ThemeSwitcher.svelte';

 export let page: 'home' | 'guide' | 'login' = 'home';
</script>

<SiteFooter marketing>
 {#if page === 'guide'}
  <a href="#top">Back to top ↑</a>
 {:else}
  <a href="/style-guide">Style guide</a>
 {/if}
 {#if page === 'login'}
  <div class="appearance"><ThemeSwitcher /></div>
 {:else}
  <a href="/login">Sign in →</a>
 {/if}
</SiteFooter>

<style>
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
