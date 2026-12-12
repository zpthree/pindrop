<script lang="ts">
 import BrandMark from './BrandMark.svelte';
 import MarketingSignInLink from './MarketingSignInLink.svelte';

 export let signInPage = false;
</script>

<header class="marketing-bar dashed-divider">
 <div class="bar-inner">
  <a class="wordmark" href="/"><BrandMark /></a>
  <nav aria-label="Main">
   <a href="/#how">How it works</a>
   <MarketingSignInLink outline href={signInPage ? '#sign-in' : '/login'} />
  </nav>
 </div>
</header>

<style>
 nav {display:flex;align-items:center;gap:32px;font-size:14px}
 .wordmark {font-size:23px;font-weight:800;letter-spacing:-.8px}
 @media(max-width:540px) {
  .wordmark {font-size:20px}
  nav {gap:16px;font-size:13px}
 }
 @media(max-width:380px) {
  nav a:first-child {display:none}
 }
</style>
