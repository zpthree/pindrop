<script lang="ts">
 import BrandMark from './BrandMark.svelte';
 import MarketingSignInLink from './MarketingSignInLink.svelte';

 export let signInPage = false;
 export let home = false;
</script>

<header class="marketing-bar" class:home class:dashed-divider={!home}>
 <div class="bar-inner">
  <a class="wordmark" href="/"><BrandMark /></a>
  <nav aria-label="Main">
   <a href="/#how">How it works</a>
   {#if home}
    <a class="feature-link" href="#file-reviews">File reviews</a>
    <a class="feature-link" href="#chrome-extension">Chrome extension</a>
   {/if}
   <MarketingSignInLink outline href={signInPage ? '#sign-in' : '/login'} />
  </nav>
 </div>
</header>

<style>
 nav {display:flex;align-items:center;gap:32px;font-size:14px}
 .wordmark {font-size:23px;font-weight:800;letter-spacing:-.8px}
 .home {padding-block:clamp(20px,2.55vw,34px)}
 .home .wordmark {font-size:clamp(18px,2.1vw,28px);line-height:1}
 .home nav {font-size:clamp(14px,1.25vw,17px);gap:clamp(18px,2.65vw,36px);line-height:1.2}
 .home nav :global(.marketing-button.outline) {
  border-color:light-dark(#ccc9c4,var(--fn-muted));
  font:inherit;
  font-weight:660;
  border-radius:.66em;
  padding:.76em 1.25em;
  gap:.5em;
 }
 @media(max-width:700px) {
  .feature-link {display:none}
  .home nav {font-size:13px;gap:3.8vw}
  .home nav :global(.marketing-button.outline) {padding:.68em 1em}
 }
 @media(max-width:540px) {
  .wordmark {font-size:20px}
  nav {gap:16px;font-size:13px}
 }
 @media(max-width:380px) {
  header:not(.home) nav a:first-child {display:none}
 }
 @media(max-width:350px) {
  .home nav {font-size:12px;gap:10px}
  .home nav :global(.marketing-button.outline) {padding:.65em .73em}
 }
</style>
