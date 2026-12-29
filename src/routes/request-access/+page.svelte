<script lang="ts">
 import '@fontsource-variable/rubik';
 import '#lib/marketing.css';
 import BrandMark from '#lib/BrandMark.svelte';
 import SiteFooter from '#lib/SiteFooter.svelte';
 import ThemeSwitcher from '#lib/ThemeSwitcher.svelte';
 import MountainLandscape from '#lib/MountainLandscape.svelte';
 import { createFormAction } from '#lib/app/action.ts';
 import { api } from '#lib/app/api.ts';
 import { DEFAULT_BRANDING } from '#lib/branding.ts';

 export let data;
 export let form;
 $: branding = data.branding ?? DEFAULT_BRANDING;
 const request = createFormAction();
 $: notice = $request.notice || form?.notice;
 let email = '';

 function submit(event: SubmitEvent) {
  event.preventDefault();
  if ($request.busy) return;
  request.run(async () => {
   await api('access-requests', 'POST', { email });
   return 'Request received. If approved, we’ll email ' + email.trim() + '.';
  });
 }
</script>

<svelte:head>
 <title>Request access · {branding.appName}</title>
 <meta name="referrer" content="no-referrer" />
</svelte:head>

<div class="marketing sign-in">
 <header class="marketing-bar dashed-divider">
  <div class="bar-inner">
   <a class="wordmark" href={data.siteOrigin || '/login'}><BrandMark {branding} /></a>
   <nav aria-label="Main">
    <a class="marketing-button outline" href="/login">Sign in</a>
   </nav>
  </div>
 </header>
 <main>
  <h1>Request <span class="highlight">access</span></h1>
  <p>Ask the site owner to approve your email address so you can start a new organization.</p>

  <div class="card">
   <div class="landscape"><MountainLandscape /></div>
   <div class="controls">
    {#if notice}
     <p role="status">{notice}</p>
    {:else}
     <form method="post" onsubmit={submit}>
      <label>Email address
       <input type="email" name="email" autocomplete="email" placeholder="you@example.org"
        maxlength="254" required bind:value={email} disabled={$request.busy}
        oninput={() => { form = null; request.clear(); }} />
      </label>
      <button class="marketing-button" disabled={$request.busy}>
       {$request.busy ? 'Sending…' : 'Request access'}
      </button>
     </form>
     <small>Already approved or invited? <a href="/login">Sign in</a></small>
    {/if}
    {#if $request.error || form?.error}<p role="alert">{$request.error || form?.error}</p>{/if}
   </div>
  </div>
 </main>
 <SiteFooter>
  <div class="appearance"><ThemeSwitcher /></div>
 </SiteFooter>
</div>

<style>
 .sign-in{min-height:100svh;display:flex;flex-direction:column}
 .wordmark{font-size:23px;font-weight:800;letter-spacing:-.8px}
 nav{display:flex;align-items:center;gap:20px;font-size:14px}
 main{max-width:460px;margin-block:auto;padding-block:32px;text-align:center;overflow-wrap:anywhere}
 h1{font:700 clamp(34px,9.8vw,58px)/1.06 var(--heading);letter-spacing:-.055em;margin:0}
 p{color:var(--subtle);margin:14px 0 0;text-wrap:balance}
 .card{margin-top:30px;border-radius:var(--fn-radius);overflow:hidden;background:var(--fn-surface);border:1px solid var(--rule);box-shadow:0 16px 40px #00000015,0 2px 5px #00000010}
 .landscape{aspect-ratio:3;display:flex}
 .controls{padding:clamp(22px,5vw,32px)}
 label{display:block;text-align:left;font-size:14px;font-weight:600}
 input{box-sizing:border-box;display:block;width:100%;margin:7px 0 18px;border:1px solid var(--fn-border);border-radius:10px;padding:12px 15px;background:var(--fn-surface);color:var(--text);font:400 16px/1.5 system-ui}
 input::placeholder{color:var(--fn-muted)}
 input:focus-visible{outline:3px solid var(--fn-focus);outline-offset:3px}
 .marketing-button{width:100%}
 button:disabled{opacity:.6;cursor:wait}
 small{display:block;margin-top:16px;color:var(--subtle);font-size:13px;text-wrap:balance}
 small a{color:var(--fn-link)}
 .controls p{font-size:14px;color:var(--fn-success-ink)}
 .controls [role="alert"]{color:var(--fn-error-ink)}
 .appearance{--fn-canvas:var(--page);--fn-border:var(--rule);--fn-muted:var(--subtle);--fn-accent:var(--text);--fn-accent-contrast:var(--page);display:flex}
</style>
