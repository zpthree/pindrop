<script lang="ts">
 import { createFormAction } from '#lib/app/action.ts';
 import { api } from '#lib/app/api.ts';

 const request = createFormAction();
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

<section id="request-access" aria-labelledby="access-heading">
 <h2 id="access-heading">Ready to try pindrop?</h2>
 {#if $request.notice}
  <p role="status">{$request.notice}</p>
 {:else}
  <p>Request approval to create your own organization. Joining a team? Ask its admin for an invitation.</p>
  <form method="post" onsubmit={submit}>
   <input type="email" name="email" aria-label="Email address" autocomplete="email"
    placeholder="you@example.org" maxlength="254" required bind:value={email}
    disabled={$request.busy} oninput={() => request.clear()} />
   <button class="marketing-button" disabled={$request.busy}>
    {$request.busy ? 'Sending…' : 'Request access'}
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
     <path stroke-linecap="round" stroke-linejoin="round" d="M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3" />
    </svg>
   </button>
  </form>
  {#if $request.error}<p role="alert">{$request.error}</p>{/if}
 {/if}
</section>

<style>
 section{
  box-sizing:border-box;
  max-width:1040px;
  margin:0 auto clamp(48px,6vw,88px);
  padding:clamp(60px,7vw,100px) var(--gutter);
  border-radius:var(--fn-radius);
  color-scheme:light;
  background:var(--fn-accent-ink);
  color:var(--fn-accent-contrast);
  text-align:center;
 }
 h2{margin:0;font:700 clamp(30px,4vw,54px)/1.1 var(--heading);letter-spacing:-.05em}
 p{margin:22px 0 0;text-wrap:balance;overflow-wrap:anywhere}
 form{display:flex;gap:10px;max-width:500px;margin:26px auto 0}
 input{flex:1;min-width:0;padding:12px 15px;border:1px solid transparent;border-radius:var(--fn-radius);font:inherit}
 input::placeholder{color:var(--fn-muted)}
 input:focus-visible,button.marketing-button:focus-visible{outline:3px solid var(--fn-accent-contrast);outline-offset:3px}
 button{justify-content:center;--coral:#47191b;--fn-accent-contrast:var(--paper)}
 button svg{width:18px;height:18px;flex:none}
 button:disabled{opacity:.65;cursor:wait}
 [role=status],[role=alert]{font-weight:600}
 @media(max-width:540px){
  form{flex-direction:column;max-width:360px}
 }
</style>
