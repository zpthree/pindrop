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

<section id="request-access" aria-labelledby="access-heading" tabindex="-1">
 <h2 id="access-heading">Ready to try pindrop?</h2>
 {#if $request.notice}
  <p role="status">{$request.notice}</p>
 {:else}
  <p>Request early access to start a new team.</p>
  <form method="post" onsubmit={submit}>
   <label>
    <svg viewBox="0 0 24 24" aria-hidden="true">
     <path d="M2.5 5h19v14h-19zM3 6l9 7 9-7" />
    </svg>
    <input type="email" name="email" aria-label="Email address" autocomplete="email"
     placeholder="Work email" maxlength="254" required bind:value={email}
     disabled={$request.busy} oninput={() => request.clear()} />
   </label>
   <button class="marketing-button" disabled={$request.busy}>
    {$request.busy ? 'Sending…' : 'Request access'}
    <svg viewBox="0 0 24 24" aria-hidden="true">
     <path d="M4 12h16m-6-6 6 6-6 6" />
    </svg>
   </button>
  </form>
  {#if $request.error}<p role="alert">{$request.error}</p>{/if}
 {/if}
</section>

<style>
 section{
  padding:clamp(52px,5.9vw,80px) var(--gutter) clamp(56px,6.3vw,85px);
  background:light-dark(#ffe2d2,#352421) url('./home/route-art.svg') center / clamp(930px,100%,var(--home-width)) auto no-repeat;
  text-align:center;
 }
 h2{margin:0;font:640 clamp(32px,4.05vw,55px)/1.04 var(--heading);letter-spacing:-.049em}
 p{
  margin:clamp(12px,1.15vw,16px) auto 0;
  max-width:clamp(420px,43vw,580px);
  font-size:clamp(16px,1.53vw,21px);
  font-weight:430;
  line-height:1.5;
  letter-spacing:-.015em;
  color:light-dark(#5c4539,#f4ddd1);
  text-wrap:balance;
  overflow-wrap:anywhere;
 }
 form{
  display:flex;
  gap:.7em;
  max-width:clamp(450px,43vw,580px);
  margin:clamp(24px,2.2vw,30px) auto 0;
  font-size:clamp(16px,1.34vw,18px);
 }
 label{
  flex:1;
  min-width:0;
  display:flex;
  align-items:center;
  gap:.74em;
  padding-inline:1.1em;
  border-radius:.64em;
  background:var(--fn-surface);
  color:var(--fn-muted);
  box-shadow:inset 0 0 0 1px light-dark(#31281120,#ffffff30);
 }
 input{min-width:0;width:100%;padding:.84em 0;border:0;background:none;color:var(--fn-ink);font:inherit;font-weight:460;line-height:1.4;letter-spacing:-.01em;outline:none}
 input::placeholder{color:var(--fn-muted)}
 label:focus-within,button:focus-visible{outline:3px solid var(--fn-focus);outline-offset:3px}
 svg{flex:none;width:1.27em;height:1.27em;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
 button{gap:.77em;padding:1.05em 1.3em;border-radius:.68em;font-size:inherit;font-weight:660;letter-spacing:-.012em;line-height:1}
 button svg{stroke-width:2.15}
 button:disabled{opacity:.65;cursor:wait}
 [role=status],[role=alert]{font-weight:600}
 @media(max-width:700px){
  section{padding-block:clamp(44px,13vw,64px);background-image:none}
  h2{font-size:clamp(25px,7.4vw,36px)}
  form{flex-direction:column;max-width:min(77vw,380px)}
 }
</style>
