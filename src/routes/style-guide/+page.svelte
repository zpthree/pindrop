<script lang="ts">
 import TableRegion from '#lib/app/TableRegion.svelte';
 import StatusBadge from '#lib/app/StatusBadge.svelte';
 import { statusLabels } from '#lib/app/feedback.ts';
 import { onMount } from 'svelte';
 import '@fontsource-variable/rubik';
 import '#lib/marketing.css';
 import '#lib/app/dashboard.css';
 import MarketingFooter from '#lib/MarketingFooter.svelte';
 import MarketingHeader from '#lib/MarketingHeader.svelte';
 import MarketingSignInLink from '#lib/MarketingSignInLink.svelte';
 import BrandGlyph from '#lib/BrandGlyph.svelte';
 import ThemeSwitcher from '#lib/ThemeSwitcher.svelte';
 import symbol from '#lib/pindrop.svg?url';
 import logoSvg from '../../../docs/brand/pindrop-horizontal.svg?raw';
 const logo = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(logoSvg);

 const sections = [
  ['typography', 'Typography'], ['colors', 'Colors'], ['logos', 'Logos'], ['lists', 'Lists'],
  ['buttons', 'Buttons'], ['forms', 'Forms'], ['tables', 'Tables'], ['code', 'Code'], ['callouts', 'Callouts']
 ];
 const palettes = [
  { name: 'Homepage', tokens: ['coral', 'marker', 'paper', 'line', 'muted', 'ink'] },
  { name: 'Workspace', tokens: ['fn-accent', 'fn-accent-ink', 'fn-canvas', 'fn-surface', 'fn-border', 'fn-ink'] },
  { name: 'Status', tokens: ['fn-warning-bg', 'fn-warning-ink', 'fn-info-bg', 'fn-info-ink', 'fn-success-bg', 'fn-success-ink', 'fn-error-bg', 'fn-error-ink'] }
 ];
 const sample = `.note {
  padding: 16px;
  color: var(--fn-ink);
  background: var(--fn-surface);
  border: 1px solid var(--fn-border);
  border-radius: var(--fn-radius);
}

.note:focus-visible {
  outline: 2px solid var(--fn-focus);
  outline-offset: 2px;
}`;

 let guide: HTMLDivElement;
 let colors: Record<string,string> = $state({});
 let expanded = $state(false);
 let resolved = $state(false);
 let submitted = $state(false);
 let message = $state('');
 let timer: ReturnType<typeof setTimeout>;

 onMount(() => {
  // Read the rendered swatches so light-dark() tokens copy as concrete hex colors.
  function updateColors() {
   const swatches = guide.querySelectorAll<HTMLElement>('[data-token]');
   colors = Object.fromEntries(Array.from(swatches, swatch => {
    const color = getComputedStyle(swatch).backgroundColor;
    const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
    const hex = rgb && '#' + rgb.slice(1).map(channel => Number(channel).toString(16).padStart(2, '0')).join('');
    return [swatch.dataset.token, hex || color];
   }));
  }
  const media = matchMedia('(prefers-color-scheme: dark)');
  const observer = new MutationObserver(updateColors);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  media.addEventListener('change', updateColors);
  updateColors();
  return () => {
   observer.disconnect();
   media.removeEventListener('change', updateColors);
   clearTimeout(timer);
  };
 });

 async function copy(value: string) {
  try {
   await navigator.clipboard.writeText(value);
   message = value === sample ? 'CSS copied' : 'Copied ' + value;
  } catch {
   message = 'Clipboard unavailable. Select the text to copy it.';
  }
  clearTimeout(timer);
  timer = setTimeout(() => message = '', 2500);
 }
</script>

<svelte:head>
 <title>Style guide · pindrop</title>
 <meta name="description" content="Explore the typography, color palettes, logos and interface components used in pindrop." />
</svelte:head>

<div class="marketing guide" id="top" bind:this={guide}>
 <MarketingHeader />
 <main>
  <div class="intro">
   <div>
    <h1>Style <span class="highlight">guide</span></h1>
    <p>The type, colors, and components behind pindrop. Try the controls, copy a color, or download the logo.</p>
   </div>
   <div class="cards" aria-hidden="true">
    <div class="swatches"><i></i><i></i><i></i></div>
    <div class="letter"><span>Aa</span></div>
    <div class="symbol"><BrandGlyph size="62%" /></div>
   </div>
  </div>
  <hr />
  <div class="layout">
   <nav aria-label="Style guide sections">
    <strong>On this page</strong>
    {#each sections as [id, label], index}
     <a href={'#' + id}><span aria-hidden="true">0{index + 1}</span>{label}</a>
    {/each}
   </nav>
   <hr class="mobile-rule" />
   <div class="examples">
    <section id="typography">
     <h2>Typography</h2>
     <p>Rubik gives headlines their rounded shapes. The homepage uses DM Sans for body text and controls. The workspace uses the system sans serif.</p>
     <div class="type-scale">
      <div><span class="display">Leave <span class="highlight">feedback</span></span><small>Display · Rubik 600</small></div>
      <div><span class="heading">Explore the trails</span><small>Heading · Rubik 600</small></div>
      <div><span class="subheading">Point to the problem</span><small>Subheading · Rubik 700</small></div>
      <div><span>Pin a note to a website, image or PDF.</span><small>Body · System 400</small></div>
      <div><span class="caption">Updated a minute ago</span><small>Caption · System 400</small></div>
     </div>
     <h3>Inline styles</h3>
     <p>Open the <a href="/#how">walkthrough</a> to see how a <strong>pinned note</strong> keeps the <em>exact spot</em> in view. Use <code>--fn-focus</code> to <mark>highlight</mark> a focused control.</p>
     <blockquote>Can we show the trail distance right here?</blockquote>
    </section>
    <hr />
    <section id="colors">
     <div class="row color-heading">
      <h2>Colors</h2>
      <ThemeSwitcher />
     </div>
     <p>Select a swatch to copy its value. Workspace and status colors follow your theme.</p>
     {#each palettes as palette}
      <h3>{palette.name}</h3>
      <div class="palette">
       {#each palette.tokens as token}
        <button type="button" aria-label={'Copy --' + token} onclick={() => copy(colors[token])}>
         <span data-token={token} style:background={'var(--' + token + ')'}></span>
         <code>--{token}</code>
         <small>{colors[token] ?? ' '}</small>
        </button>
       {/each}
      </div>
     {/each}
    </section>
    <hr />
    <section id="logos">
     <h2>Logos</h2>
     <p>Use the full logo when there’s room for the name. The symbol fits browser tabs and other small spaces.</p>
     <div class="pair">
      {#each [[logo, 'Full logo', 'pindrop-horizontal.svg'], [symbol, 'Symbol', 'pindrop.svg']] as [src, label, filename]}
       <a href={src} download={filename}>
        <span class="asset"><img {src} alt={label} /></span>
        <span class="download-label">
         Download SVG
         <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 13.5 12 21m0 0-7.5-7.5M12 21V3" />
         </svg>
        </span>
       </a>
      {/each}
     </div>
    </section>
    <hr />
    <section id="lists">
     <h2>Lists</h2>
     <div class="pair">
      <div><h3>What a pin captures</h3>
       <ul><li>Page address</li><li>Screenshot</li><li>Pin position</li></ul>
      </div>
      <div><h3>How to leave feedback</h3>
       <ol><li>Choose a spot on the page.</li><li>Write a short note.</li><li>Send it to your team.</li></ol>
      </div>
     </div>
    </section>
    <hr />
    <section id="buttons">
     <h2>Buttons &amp; tags</h2>
     <p>Buttons and bordered sections use <code>--fn-radius</code> for a corner radius of <code>0.5rem</code> (8px at the default font size).</p>
     <h3>Marketing buttons</h3>
     <div class="row">
      <MarketingSignInLink />
      <MarketingSignInLink outline />
     </div>
     <h3>Workspace buttons</h3>
     <p>Resolve the sample note to see its status change.</p>
     <div class="dashboard row">
      <button type="button" onclick={() => resolved = !resolved}>{resolved ? 'Reopen note' : 'Resolve note'}</button>
      <button type="button" class="secondary" onclick={() => resolved = false}>Reset</button>
      <button type="button" disabled>Saving…</button>
      <StatusBadge status={resolved ? 'resolved' : 'open'} live />
     </div>
     <h3>Status tags</h3>
     <div class="row status-tags">
      {#each Object.keys(statusLabels) as status}<StatusBadge {status} />{/each}
     </div>
    </section>
    <hr />
    <section id="forms">
     <h2>Forms</h2>
     <p>Try the required fields with sample details. This form doesn’t save or send anything.</p>
     <form class="dashboard" autocomplete="off" onsubmit={event => { event.preventDefault(); submitted = true; }}
      oninput={() => submitted = false} onreset={() => submitted = false}>
      <div class="pair">
       <label>First name<input required placeholder="Sam" /></label>
       <label>Last name<input required placeholder="Rivera" /></label>
      </div>
      <label>Email address<input type="email" required placeholder="sam@example.com" /></label>
      <label>Feedback<textarea required placeholder="What would you change?"></textarea></label>
      <div class="row">
       <button type="submit">Try submission</button>
       <button class="secondary" type="reset">Clear</button>
      </div>
      <div role="status">{#if submitted}<div class="notice">All fields passed validation. Nothing was sent.</div>{/if}</div>
     </form>
    </section>
    <hr />
    <section id="tables">
     <h2>Tables</h2>
     <div class="dashboard">
      <TableRegion label="Workspace colors">
       <table class="data-table">
        <thead><tr><th>Token</th><th>Value</th><th>Usage</th></tr></thead>
        <tbody>
         {#each [['fn-accent', 'Primary actions'], ['fn-ink', 'Headings'], ['fn-border', 'Dividers'], ['fn-surface', 'Panels']] as [token, usage]}
          <tr><th scope="row"><code>--{token}</code></th><td><code>{colors[token]}</code></td><td>{usage}</td></tr>
         {/each}
        </tbody>
       </table>
      </TableRegion>
     </div>
    </section>
    <hr />
    <section id="code">
     <h2>Code</h2>
     <div class="snippet">
      <div class="row">
       <code>note.css</code>
       <button type="button" aria-controls="css-example" aria-expanded={expanded} onclick={() => expanded = !expanded}>{expanded ? 'Collapse' : 'Expand'}</button>
       <button type="button" onclick={() => copy(sample)}>Copy CSS</button>
      </div>
      <pre id="css-example"><code>{expanded ? sample : sample.split('\n\n')[0]}</code></pre>
     </div>
    </section>
    <hr />
    <section id="callouts">
     <h2>Callouts</h2>
     <div class="dashboard">
      <div class="info"><strong>Tip</strong> Include the expected result so your teammate can check the fix.</div>
      <div class="notice"><strong>Success</strong> Your note was added to the review.</div>
      <div class="error"><strong>Error</strong> The upload failed. Choose a smaller file and try again.</div>
     </div>
    </section>
   </div>
  </div>
 </main>
 <MarketingFooter page="guide" />
 <div role="status" class="toast">{message}</div>
</div>

<style>
 * {box-sizing:border-box}
 .intro, .row, .type-scale>div {display:flex;align-items:center;gap:16px}
 a {color:var(--fn-accent-ink);text-underline-offset:4px;font-weight:600}
 nav a {color:inherit;text-decoration:none}
 a:hover {text-decoration:underline}
 .snippet .row code {margin-right:auto}
 .intro {padding:clamp(44px,6vw,86px) 0;justify-content:space-between}
 h1,h2,h3,.letter,.display,.heading,.subheading {font:600 1em/1.12 var(--heading);letter-spacing:-.04em;margin:0}
 h1 {font-size:clamp(46px,7vw,88px);letter-spacing:-.055em}
 p {max-width:60ch;color:var(--subtle);margin:14px 0 0}
 .intro p {font-size:clamp(16px,1.7vw,20px);max-width:48ch;text-wrap:pretty}
 .cards {position:relative;flex:none;width:3.4em;height:1.7em;font-size:clamp(64px,8vw,94px);margin-right:3%}
 .cards>div {
  color-scheme:light;
  position:absolute;display:grid;place-items:center;top:.1em;width:1.36em;height:1.58em;
  border-radius:.14em;box-shadow:0 2px 5px #2816101f,0 12px 24px #28161015;
  border:1px solid #18110b14;
 }
 .swatches {background:white;transform:rotate(-14deg);padding:.11em;overflow:hidden}
 .swatches i {width:100%;height:103%;background:var(--ink)}
 .swatches i:first-child {background:var(--coral);border-radius:.06em .06em 0 0}
 .swatches i:last-child {background:var(--marker);border-radius:0 0 .06em .06em}
 .cards .letter {left:1em;top:-.06em;background:var(--marker);color:var(--ink);transform:rotate(-3deg);letter-spacing:-.07em}
 .letter span {font-size:.8em;margin-right:.14em}
 .cards .symbol {left:2.1em;background:var(--ink);--fn-accent:var(--paper);transform:rotate(13deg)}
 .layout {display:grid;grid-template-columns:22% minmax(0,1fr);gap:5%}
 nav {position:sticky;top:24px;align-self:start;display:grid;gap:4px;margin:48px 0}
 nav strong {text-transform:uppercase;font:600 12px ui-monospace,monospace;letter-spacing:.09em;margin-bottom:12px}
 nav a {font-size:15px;font-weight:500;padding:6px 0;color:var(--subtle)}
 nav span {font:12px ui-monospace,monospace;margin-right:14px;color:var(--fn-accent-ink)}
 section {padding:46px 0 52px}
 hr {margin:0}
 .mobile-rule {display:none}
 h2 {font-size:clamp(30px,3.3vw,40px)}
 h3 {font-size:20px;margin:30px 0 14px;letter-spacing:-.025em}
 .type-scale, form, .snippet {margin-top:24px;border:1px solid var(--rule);border-radius:var(--fn-radius);background:var(--fn-surface)}
 .type-scale {padding:0 clamp(16px,2.3vw,30px)}
 .type-scale>div {justify-content:space-between;padding:20px 0}
 .type-scale>div+div {border-top:1px solid var(--rule)}
 .display {font-size:clamp(30px,4.2vw,54px);letter-spacing:-.055em}
 .heading {font-size:clamp(25px,3vw,34px)}
 .subheading {font-size:22px;font-weight:700}
 .caption {font-size:13px;color:var(--subtle)}
 small,code {font:13px/1.55 ui-monospace,monospace}
 small {color:var(--subtle);font-size:12px}
 blockquote {margin:24px 0 0;border-left:3px solid var(--coral);padding:8px 20px;font-size:19px}
 mark {color-scheme:light;background:var(--marker);color:var(--ink);padding:0 3px}
 p code {background:var(--fn-soft);padding:3px 6px;border-radius:5px;color:var(--fn-ink)}
 .palette,.pair {display:grid;gap:16px}
 .palette {grid-template-columns:repeat(3,minmax(0,1fr))}
 .palette:last-child {grid-template-columns:repeat(4,minmax(0,1fr))}
 .pair {grid-template-columns:repeat(2,minmax(0,1fr))}
 button {cursor:pointer}
 .palette button {
  display:grid;gap:3px;text-align:left;border:0;padding:0;background:none;color:inherit;min-width:0;
 }
 .palette span {height:74px;display:block;border-radius:var(--fn-radius);margin-bottom:5px;box-shadow:inset 0 0 0 1px #80808040}
 .palette button:hover span {outline:2px solid var(--text);outline-offset:2px}
 .palette code {font-size:12px;overflow-wrap:anywhere}
 .palette small {text-transform:uppercase;min-height:1.55em}
 #logos .pair {margin-top:22px;font-size:14px}
 .download-label {display:inline-flex;align-items:center;gap:4px}
 .download-label svg {width:15px;height:15px;flex:none}
 .asset {display:grid;place-items:center;height:148px;border-radius:var(--fn-radius);background:#fff;border:1px solid var(--rule);margin-bottom:10px}
 .asset img {max-width:80%;height:50px;object-fit:contain}
 ul,ol {padding-left:22px;margin:0;color:var(--subtle);line-height:1.9}
 li::marker {color:var(--fn-accent-ink);font-weight:600}
 .dashboard {min-height:0}
 div.dashboard {background:transparent;margin-top:20px}
 .row {flex-wrap:wrap;gap:10px}
 .status-tags {gap:12px 24px}
 .color-heading {justify-content:space-between}
 form {padding:clamp(16px,3vw,30px)}
 form .pair label {margin:0}
 .notice,.error,.info {margin-top:12px}
 .dashboard strong {margin-right:8px}
 .snippet .row {padding:12px 18px;border-bottom:1px solid var(--rule)}
 .snippet button {background:transparent;color:var(--fn-accent-ink);border:0;padding:6px 0 6px 6px;font-weight:600}
 .snippet button:hover {text-decoration:underline}
 pre {margin:0;white-space:pre-wrap;overflow-wrap:anywhere;padding:20px;color:var(--fn-ink)}
 .toast:not(:empty) {position:fixed;bottom:22px;left:50%;transform:translateX(-50%);color:var(--page);background:var(--text);padding:10px 20px;border-radius:10px;font-size:14px;text-align:center}
 @media(min-width:980px) {
  .palette {grid-template-columns:repeat(6,minmax(0,1fr))}
 }
 @media(max-width:850px) {
  .layout, .mobile-rule {display:block}
  nav {position:static;display:flex;flex-wrap:wrap;gap:0 20px;margin:0;padding:18px 0}
  nav span,nav strong {display:none}
  .cards {font-size:58px}
 }
 @media(max-width:640px) {
  .cards {display:none}
  .type-scale>div {flex-direction:column;gap:6px;align-items:start;padding:16px 0}
  section {padding:34px 0}
  .pair {grid-template-columns:1fr}
  .palette,.palette:last-child {grid-template-columns:repeat(2,minmax(0,1fr));gap:16px 10px}
  .snippet .row {padding:10px 12px}
 }
 @media(max-width:460px) {
  nav {display:grid;grid-template-columns:repeat(3,auto);justify-content:space-between;gap:0}
  nav a {font-size:14px}
 }
 @media(max-height:540px) {nav {position:static}}
</style>
