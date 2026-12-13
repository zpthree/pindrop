<script lang="ts">
 import '@fontsource-variable/rubik';
 import '#lib/marketing.css';
 import MarketingFooter from '#lib/MarketingFooter.svelte';
 import MarketingHeader from '#lib/MarketingHeader.svelte';
 import MarketingSignInLink from '#lib/MarketingSignInLink.svelte';
 import MountainLandscape from '#lib/MountainLandscape.svelte';
 import StatusBadge from '#lib/app/StatusBadge.svelte';
 import RequestAccess from './RequestAccess.svelte';
 import extensionPreview from '#lib/extension-preview.svg';

 const notes = [
  { name: 'Sam Rivera', initials: 'SR', body: 'Can we show the trail distance right here?', status: 'open' },
  { name: 'Alex Chen', initials: 'AC', body: 'The new heading is much easier to read.', status: 'resolved' },
  { name: 'Jo Kim', initials: 'JK', body: 'Let’s use this illustration on the route page too.', status: 'in_progress' }
 ];
 let selected = 0;
 $: note = notes[selected];
</script>

<svelte:head>
 <title>pindrop · Visual feedback for websites and files</title>
 <meta name="description" content="Pin feedback to a website, image or PDF. Keep screenshots, comments and assignments together in a private team inbox." />
</svelte:head>

<div class="marketing landing">
 <MarketingHeader />
 <main>
  <section class="intro">
   <h1>Pin <span class="highlight">feedback</span><br/>to any page.</h1>
   <p>Drop a pin on a website, image or PDF. Your team gets your note exactly where you left it.</p>
   <MarketingSignInLink />
  </section>
  <section class="example" aria-label="Interactive sample website with feedback pins">
   <div class="browser">
    <div class="chrome"><i></i><i></i><i></i><span>ridge.example / trails</span></div>
    <div class="art">
     <div class="landscape"><MountainLandscape /></div>
     <div class="sample-title" aria-hidden="true"><b>RIDGE</b><strong>Explore<br/>the trails.</strong></div>
     {#each notes as item, index}
      <button data-pin={index+1} aria-label={'Show feedback '+(index+1)} aria-controls="sample-note" aria-pressed={selected===index} onclick={() => selected = index}>{index+1}</button>
     {/each}
     <div id="sample-note" class="comment" data-pin={selected+1} aria-live="polite" aria-atomic="true">
      <div class="author"><b>{note.initials}</b><strong>{note.name}</strong><small>#{selected+1}</small></div>
      <p>{note.body}</p>
      <StatusBadge status={note.status} />
     </div>
    </div>
   </div>
  </section>
  <p class="hint">Select a numbered pin to read a sample note.</p>
  <section id="how" aria-label="How it works">
   <article><small>01 / CAPTURE</small><h2>Point to the problem</h2><p>Drop a pin where something feels off. The page address and visual context travel with the note.</p></article>
   <article><small>02 / DISCUSS</small><h2>Bring in your team</h2><p>Tag a teammate, assign the next step and keep replies beside the original feedback.</p></article>
   <article><small>03 / RESOLVE</small><h2>See what’s left</h2><p>Filter open issues by project and mark fixes resolved. Each organization has its own private inbox.</p></article>
  </section>
  <hr />
  <section id="chrome-extension" aria-labelledby="extension-heading">
   <div>
    <small>CHROME EXTENSION</small>
    <h2 id="extension-heading">Leave feedback <span class="highlight">without switching</span> <span class="highlight">tabs.</span></h2>
    <p>Open pindrop from your Chrome toolbar. Pin a spot or drag to select an area, then send your note and a screenshot to your team’s inbox.</p>
    <a class="marketing-button" href="https://chromewebstore.google.com/detail/pindrop-%C2%B7-internal-feedba/aopnpokomijaodekmkmgiplpbpablgda?hl=en">
     Add to Chrome <span aria-hidden="true">→</span>
    </a>
   </div>
   <div class="preview">
    <img src={extensionPreview} width="600" height="480" loading="lazy" alt="On Grove Records, Sam pins a note to an album: “Love how the vinyl peeks out of the sleeve. Can we try this on our album page?”" />
   </div>
  </section>
  <RequestAccess />
 </main>
 <MarketingFooter />
</div>

<style>
 .landing{
  min-height:100vh;
 }
 *{box-sizing:border-box}
 .author,.chrome{display:flex;align-items:center}
 .intro{text-align:center;padding:clamp(52px,6vw,92px) 0 56px}
 h1,h2,.sample-title strong{font-family:var(--heading)}
 h1{font-weight:700;font-size:clamp(34px,min(10.8vw,7vw + 22px),96px);line-height:1.04;letter-spacing:-.055em;margin:0}
 p{color:var(--subtle);margin:0}
 .intro p{font-size:clamp(16px,1.5vw,20px);max-width:570px;text-wrap:balance;margin:25px auto 28px}
 .example{
  --bezel:clamp(9px,1.6vw,16px);
  max-width:996px;
  margin:auto;
  padding:var(--bezel);
  background:var(--page);
  border:2px solid var(--rule);
  border-radius:calc(var(--fn-radius) + var(--bezel) + 2px);
 }
 @keyframes grow-monitor{
  from{scale:var(--start-scale,.86)}
  to{scale:var(--end-scale,1.05)}
 }
 @media (prefers-reduced-motion:no-preference){
  @supports (animation-timeline:scroll(root block)) and (animation-range:0px 420px){
   .example{
    animation:grow-monitor auto linear both;
    animation-timeline:scroll(root block);
    animation-range:0px clamp(220px,35vw,420px);
   }
   @media (min-width:1160px){
    .example{
     /* Reserve the full height so scrolling doesn't move the sections below. */
     --monitor-width:min(var(--shell-max-width),clamp(80vw,1152px,90vw));
     max-width:var(--monitor-width);
     transform-origin:top center;
     --start-scale:.75;
     --end-scale:1;
    }
    @supports (scale:calc(1px / 1px)){
     .example{--start-scale:calc(857px / var(--monitor-width))}
    }
   }
  }
 }
 .browser{
  container-type:inline-size;
  display:grid;
  grid-template-rows:auto minmax(0,1fr);
  aspect-ratio:16/9;
  overflow:hidden;
  border:2px solid var(--rule);
  border-radius:var(--fn-radius);
  background:var(--page);
 }
 .chrome{padding-inline:clamp(8px,2cqw,16px);gap:clamp(3px,.65cqw,6px);position:relative;height:clamp(24px,6cqw,46px)}
 i{width:clamp(5px,1.2cqw,9px);aspect-ratio:1;border-radius:50%;background:var(--fn-scroll)}
 .chrome span{position:absolute;left:50%;transform:translateX(-50%);background:var(--fn-soft);padding:.25em 9%;font-size:clamp(9px,2cqw,12px);color:var(--subtle);border-radius:6px;white-space:nowrap}
 .art{position:relative;isolation:isolate;color-scheme:light;color:var(--ink)}
 .landscape{position:absolute;inset:0;z-index:-1}
 .sample-title{padding:2.5% 6%;color:var(--fn-ink);font-size:14px;letter-spacing:.14em}
 .sample-title b::before{content:"";display:inline-block;width:17px;height:14px;margin-right:9px;background:currentColor;clip-path:polygon(0 100%,50% 0,100% 100%,80% 100%,50% 38%,20% 100%)}
 .sample-title strong{display:block;font-size:7cqw;font-weight:550;line-height:.98;letter-spacing:-.055em;margin-top:2%}
 /* Each pin and its note share an anchor inside the illustration. */
 [data-pin="1"]{--x:62%;--y:34%;--align:45%}
 [data-pin="2"]{--x:34%;--y:68%;--align:55%}
 [data-pin="3"]{--x:84%;--y:76%;--align:64%}
 [data-pin]{position:absolute;left:var(--x);top:var(--y)}
 button{border-radius:50% 50% 50% 7px;color:white;background:#c83328;transform:translate(-50%,-50%);border:2px solid white;width:38px;height:38px;cursor:pointer;font:700 16px system-ui}
 button[aria-pressed=true]{outline:5px solid #fff6;background:#ed4437}
 button:hover{scale:1.06}
 .comment{background:white;border-radius:var(--fn-radius);border:1px solid var(--fn-border);--offset:37px;--arrow-x:0%;--arrow-y:var(--align);width:clamp(228px,28%,264px);padding:16px;font-size:14px;line-height:1.45;transform:translate(var(--offset),calc(-1 * var(--align)))}
 .comment[data-pin="3"]{--offset:calc(-100% - 37px);--arrow-x:100%}
 .comment::before{content:'';position:absolute;width:15px;height:15px;left:var(--arrow-x);top:var(--arrow-y);background:white;transform:translate(-50%,-50%) rotate(45deg);border-radius:2px}
 .author{gap:9px}
 .author b{border-radius:50%;display:grid;place-items:center;width:32px;height:32px;background:var(--fn-soft);font-size:11px}
 .author small{margin-left:auto;color:var(--fn-muted)}
 .comment p{margin:10px 0;color:var(--ink)}
 .hint{text-align:center;font-size:13px;margin:24px 0}
 #how{max-width:1040px;margin:auto;display:grid;grid-template-columns:repeat(3,1fr);gap:5%;padding:80px 0 100px}
 article small,#chrome-extension small{font:600 12px monospace;color:light-dark(#b0362b,#ff968c);letter-spacing:.09em}
 h2{font-size:22px;letter-spacing:-.04em;margin:12px 0 8px}
 hr{max-width:1040px;margin:0 auto}
 #chrome-extension{
  max-width:1040px;
  margin:auto;
  padding:clamp(48px,7vw,88px) 0;
  display:grid;
  grid-template-columns:1fr 1.15fr;
  align-items:center;
  gap:6%;
 }
 #extension-heading{font-size:clamp(min(30px,9vw),3.5vw,44px);line-height:1.12;text-wrap:balance}
 #extension-heading span{white-space:nowrap}
 #chrome-extension p{margin:20px 0 24px}
 .preview{overflow:hidden;aspect-ratio:1.25;border:1px solid var(--rule);border-radius:var(--fn-radius)}
 .preview img{display:block;width:100%;height:auto}
 @container (max-width:730px){
  [data-pin="1"]{--x:49%;--y:30%}
  [data-pin="2"]{--x:26%;--y:76%}
  [data-pin="3"]{--x:86%;--y:80%;--align:72%}
  .comment{width:min(40%,228px);padding:10px;font-size:13px;line-height:1.3}
  .comment p{margin:6px 0}
  .author b{width:24px;height:24px}
  .sample-title{font-size:11px}
 }
 @container (max-width:480px){
  [data-pin="1"]{--x:34%;--y:32%;--align:32%}
  [data-pin="2"]{--x:34%;--y:76%;--align:76%}
  [data-pin="3"]{--x:92%;--y:68%;--align:68%}
  .sample-title{padding-inline:3%;font-size:3cqw}
  .sample-title b::before{width:1.2em;height:1em;margin-right:.4em}
  .sample-title strong{font-size:5.8cqw}
  button{width:26px;height:26px;font-size:12px}
  .comment{--offset:22px;width:calc(58% - 44px);padding:6px;font-size:clamp(11px,3.3cqw,13px);line-height:1.2}
  .comment[data-pin="3"]{--offset:calc(-100% - 22px)}
  .comment::before{width:10px;height:10px}
  .author b{display:none}
  .comment p{margin:4px 0}
  .comment :global(.status-tag){font-size:inherit}
 }
 @media(max-width:850px){
  #how{grid-template-columns:1fr;gap:32px;padding:50px 0 65px}
  #chrome-extension{grid-template-columns:1fr;gap:32px}
  .preview{width:min(100%,540px);margin:auto}
 }
 @media(max-width:540px){
  .intro{padding:52px 0 40px}
 }
</style>
