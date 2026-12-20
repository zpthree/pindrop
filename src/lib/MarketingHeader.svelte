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
    <a class="github" href="https://github.com/zpthree/usepindrop.com" target="_blank" rel="noopener noreferrer"
     aria-label="GitHub repository" title="View pindrop on GitHub">
     <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943"/>
     </svg>
    </a>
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
 .github {display:flex;padding:6px;margin:-6px;border-radius:50%}
 .github svg {width:max(20px,1.5em);aspect-ratio:1}
 .github:hover {background:var(--fn-soft)}
 .github:focus-visible {outline:2px solid var(--fn-focus);outline-offset:2px}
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
  .home nav :global(.marketing-button.outline svg) {display:none}
 }
 @media(max-width:350px) {
  .home nav {font-size:12px;gap:10px}
  .home nav :global(.marketing-button.outline) {padding:.65em .73em}
 }
</style>
