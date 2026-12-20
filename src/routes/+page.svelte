<script lang="ts">
 import '@fontsource-variable/dm-sans';
 import '#lib/marketing.css';
 import MarketingFooter from '#lib/MarketingFooter.svelte';
 import MarketingHeader from '#lib/MarketingHeader.svelte';
 import ExtensionPreview from './home/ExtensionPreview.svelte';
 import FileReviewPreview from './home/FileReviewPreview.svelte';
 import InboxPreview from './home/InboxPreview.svelte';
 import PinPreview from './home/PinPreview.svelte';
 import RequestAccess from './RequestAccess.svelte';
</script>

<svelte:head>
 <title>pindrop · Pin feedback where it matters</title>
 <meta name="description" content="Pin feedback to a website, image or PDF. Keep screenshots, comments and assignments together in a private team inbox." />
</svelte:head>

<div class="marketing landing">
 <MarketingHeader home />
 <main>
  <div class="intro">
   <div class="copy">
    <h1>Pin feedback <br /><span class="highlight">where it matters.</span></h1>
    <p>Pin a note to a website, image or PDF so your team knows exactly what to change.</p>
    <a class="marketing-button" href="#request-access">
     Request access
     <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round">
      <path d="M4 12h16m-6-6 6 6-6 6"/>
     </svg>
    </a>
   </div>
   <div class="demo"><PinPreview /></div>
  </div>

  <hr />

  <section id="how" tabindex="-1" aria-label="How it works">
   <article>
    <svg viewBox="0 0 36 36" aria-hidden="true">
     <path d="M15 10l5-5a8 8 0 0111 11l-5 5m-5 5-5 5A8 8 0 015 20l5-5"/>
     <path stroke="#ef3928" d="M12 24 24 12"/>
    </svg>
    <h2>Share a link</h2>
    <p>Create a proof and share the link with your client for review.</p>
   </article>
   <article>
    <svg viewBox="0 0 36 36" aria-hidden="true">
     <path d="M4 18a14 14 0 1 1 14 14H4Z"/>
     <circle stroke="#ef3928" fill="#ef3928" cx="18" cy="18" r="4"/>
    </svg>
    <h2>Drop a pin</h2>
    <p>Drop a pin where something feels off. The page address and visual context stay with your note.</p>
   </article>
   <article>
    <svg viewBox="0 0 36 36" aria-hidden="true">
     <path d="M32 17v1a14 14 0 1 1-9-13"/>
     <path d="m12 17 6 6L33 7" stroke="#ef3928"/>
    </svg>
    <h2>Resolve together</h2>
    <p>Work through each issue in one place until the proof is ready to go.</p>
   </article>
  </section>

  <section class="band" aria-labelledby="team-heading">
   <div class="feature">
    <div class="feature-copy">
     <small>Team inbox</small>
     <h2 id="team-heading">See what’s <br />still open.</h2>
     <p>Every pin lands in your team’s inbox. Assign a teammate, reply in the thread and mark the fix done.</p>
    </div>
    <InboxPreview />
   </div>
  </section>

  <section id="file-reviews" class="feature" aria-labelledby="files-heading" tabindex="-1">
   <div class="feature-copy">
    <small>File reviews</small>
    <h2 id="files-heading">Feedback on <br />images &amp; PDFs.</h2>
    <p>Upload a file and share a link. Clients can pin comments to any page without signing in.</p>
   </div>
   <div class="demo"><FileReviewPreview /></div>
  </section>

  <section id="chrome-extension" class="band" aria-labelledby="extension-heading" tabindex="-1">
   <div class="feature">
    <div class="feature-copy">
     <small>Chrome extension</small>
     <h2 id="extension-heading">Mark up <br />any website</h2>
     <p>Drop a pin or select an area in Chrome. Send a note and a screenshot straight to your inbox.</p>
     <a class="store-link" href="https://chromewebstore.google.com/detail/pindrop-%C2%B7-internal-feedba/aopnpokomijaodekmkmgiplpbpablgda?hl=en" target="_blank" rel="noopener noreferrer">
      <svg class="chrome-icon" viewBox="0 0 40 40" aria-hidden="true">
       <path fill="#e94639" d="M2.7 10a20 20 0 0 1 34.65 0L39 13H20l-8 11z"/>
       <path fill="#ffbd0b" d="M20 10h17.32A20 20 0 0 1 20 40h-2l12-21z"/>
       <path fill="#25a45a" d="M20 40A20 20 0 0 1 2.7 10l9.65 16L29 24z"/>
       <circle fill="#4385f5" cx="20" cy="20" r="9.25" stroke="white" stroke-width="1.95"/>
      </svg>
      Add to Chrome
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
       <path d="M5 19 19 5M5 5h14v14"/>
      </svg>
     </a>
    </div>
    <div class="demo"><ExtensionPreview /></div>
   </div>
  </section>

  <RequestAccess />
 </main>
 <MarketingFooter />
</div>

<style>
 .landing {
  --home-width:1350px;
  --gutter:clamp(18px,5.9vw,80px);
  --page:light-dark(#fff,var(--fn-canvas));
  --text:light-dark(#23201f,var(--fn-ink));
  --subtle:light-dark(#57514e,var(--fn-body));
  --button-fill:light-dark(#21201f,#ffab97);
  --paper:light-dark(white,#2c1815);
  --coral:light-dark(#c62c23,#ffd2c4);
  --fn-accent-contrast:var(--paper);
  font:500 clamp(15px,1.32vw,18px)/1.5 'DM Sans Variable',system-ui,sans-serif;
  letter-spacing:-.018em;
 }
 main {width:100%}
 .demo {
  container-type:inline-size;
  overflow:hidden;
  border:1px solid var(--rule);
  border-radius:clamp(8px,1vw,14px);
 }
 h1,h2,p {margin:0}
 h1,h2 {font-family:var(--heading)}
 p {color:var(--subtle);font-weight:445;letter-spacing:-.015em;text-wrap:pretty}
 .intro,hr,#how {width:min(var(--shell-max-width),100% - 2 * var(--gutter));margin-inline:auto}
 .intro,#how {display:grid}
 hr {margin-block:0}
 .intro {
  grid-template-columns:43.5% 55%;
  gap:1.5%;
  align-items:center;
  padding-block:clamp(38px,3.8vw,52px) clamp(54px,6.75vw,91px);
 }
 h1 {font-size:min(4.75vw,64px);font-weight:670;line-height:.99;letter-spacing:-.053em}
 .copy p {
  font-size:clamp(16px,1.63vw,22px);
  line-height:1.53;
  font-weight:460;
  max-width:19em;
  margin:clamp(23px,2.45vw,34px) 0 clamp(22px,2.3vw,31px);
  text-wrap:balance;
 }
 .copy .marketing-button {
  font-size:clamp(15px,1.36vw,18px);
  padding:1.12em 1.48em;
  border-radius:.68em;
  font-weight:660;
  letter-spacing:-.012em;
  gap:1.05em;
  line-height:1;
 }
 .copy a svg {width:1.27em;height:1.27em}
 #how {
  grid-template-columns:29% 35% 32%;
  justify-content:space-between;
  padding-block:clamp(30px,3.45vw,47px) clamp(35px,4.05vw,55px);
 }
 article {
  display:grid;
  grid-template-columns:auto 1fr;
  align-content:start;
  column-gap:min(1.2vw,16px);
 }
 article svg {
  grid-row:1/3;
  width:clamp(23px,2.54vw,34px);
  fill:none;
  stroke:currentColor;
  stroke-width:2.65;
  stroke-linecap:round;
  stroke-linejoin:round;
 }
 article h2 {font-size:clamp(16px,1.58vw,21px);font-weight:610;line-height:1.4;letter-spacing:-.035em}
 article p {margin-top:.45em;max-width:16.4em;font-size:clamp(14px,1.31vw,18px);line-height:1.45}
 .band {
  background:light-dark(
   color-mix(in srgb,var(--fn-accent) 2.5%,var(--fn-surface)),
   color-mix(in srgb,var(--fn-accent) 4%,var(--fn-surface))
  );
 }
 .feature {
  box-sizing:border-box;
  max-width:var(--home-width);
  margin:auto;
  padding:clamp(60px,7.3vw,99px) min(8.1vw,109px);
  display:grid;
  grid-template-columns:39% 55%;
  gap:6%;
  align-items:center;
 }
 .band .feature {grid-template-columns:52% 39%;gap:9%;padding-block:clamp(58px,6.8vw,92px)}
 .band .feature-copy {grid-column:2;grid-row:1}
 .feature small {
  display:block;
  font-size:clamp(12px,1.21vw,16px);
  line-height:1.4;
  font-weight:710;
  text-transform:uppercase;
  color:light-dark(#ba3b26,#ff9986);
  letter-spacing:.11em;
  margin-bottom:clamp(10px,1.06vw,14px);
 }
 .feature h2 {font-size:clamp(34px,4.17vw,56px);font-weight:640;line-height:1.04;letter-spacing:-.049em}
 .feature p {font-size:clamp(16px,1.53vw,21px);line-height:1.54;margin-top:clamp(14px,1.6vw,22px)}
 .store-link {
  display:inline-flex;
  align-items:center;
  gap:.66em;
  padding:.92em 1.25em;
  margin-top:clamp(18px,2.2vw,30px);
  font-size:clamp(15px,1.33vw,18px);
  line-height:1.25;
  font-weight:660;
  text-decoration:none;
  color:inherit;
  border:1px solid light-dark(#d1ccc7,var(--fn-border));
  border-radius:.6em;
  background:var(--fn-surface);
 }
 .store-link:hover {border-color:currentColor}
 .store-link:focus-visible {outline:3px solid var(--fn-focus);outline-offset:3px}
 .store-link svg {width:1.06em;height:1.06em}
 .store-link .chrome-icon {width:1.32em;height:1.32em}
 @media (max-width:960px) {
  .feature {padding-inline:var(--gutter)}
  .band .feature {grid-template-columns:54% 40%;gap:6%}
  .copy p {max-width:94%}
 }
 @media (max-width:700px) {
  .intro,.feature,.band .feature,#how {grid-template-columns:1fr}
  .intro {gap:9vw;padding-block:7vw 8.6vw}
  .copy,.feature-copy {text-align:center}
  h1 {font-size:min(10.8vw,72px)}
  .copy p {max-width:min(81vw,24em);margin:5.8vw auto 5.3vw}
  .copy .marketing-button {padding:.94em 1.4em}
  #how {gap:5vw;padding-block:7vw}
  article {column-gap:3.6vw}
  article p {max-width:none;margin-top:.1em}
  .feature,.band .feature {padding-block:clamp(44px,12.6vw,76px);gap:8vw}
  .band .feature-copy {grid-column:1}
  .feature br {display:none}
  .feature h2 {font-size:clamp(26px,8.05vw,41px);text-wrap:balance}
  .feature p {max-width:min(82vw,26em);margin-inline:auto;text-wrap:balance}
 }
</style>
