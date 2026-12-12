<script lang="ts">
 import '@fontsource-variable/rubik';
 import '#lib/marketing.css';
 import MarketingFooter from '#lib/MarketingFooter.svelte';
 import MarketingHeader from '#lib/MarketingHeader.svelte';
 import MountainLandscape from '#lib/MountainLandscape.svelte';
 import {DEFAULT_BRANDING} from '#lib/branding.ts';
 import {onMount,tick} from 'svelte';
 import {goto} from '$app/navigation';
 import {page} from '$app/state';
 import {api,isBrowserCallback,sessionChanges,sessionDestination} from '#lib/app/api.ts';
 export let data;
 $: branding=data.branding??DEFAULT_BRANDING;
 let busy=false,error='',notice='',email='',loginCode='',codeSent=false;
 async function act(fn:()=>Promise<void>){
  if(busy)return;
  error='';
  notice='';
  busy=true;
  try{await fn();}
  catch(e){error=(e as Error).message;}
  finally{busy=false;}
 }
 async function requestLogin(){
  // An email link may open in another tab. Keep the callback bound to this tab.
  const next=page.url.searchParams.get('next');
  await api('auth/request','POST',{email,next:isBrowserCallback(next)?undefined:next});
  if(codeSent) notice='If your account is eligible, use the latest email.';
  email=email.trim().toLowerCase();
  loginCode='';
  codeSent=true;
 }
 async function finishLogin({needsOrganization}:{needsOrganization:boolean}){
  const next=sessionDestination(page.url.searchParams.get('next'),needsOrganization);
  if(isBrowserCallback(next)){location.replace(next);return;}
  await goto(next,{replace:true,refreshAll:true});
 }
 async function redeemCode(){await finishLogin(await api('auth/code','POST',{email,code:loginCode}));}
 function clearLogin(){email='';loginCode='';codeSent=false;notice='';error='';}
 onMount(()=>{
  const next=page.url.searchParams.get('next');
  if(!isBrowserCallback(next))return;
  const resume=()=>location.replace(next);
  sessionChanges?.addEventListener('message',resume);
  return ()=>sessionChanges?.removeEventListener('message',resume);
 });
 onMount(()=>{const token=page.url.searchParams.get('login');if(token)void act(async()=>{
  const clean=new URL(page.url.href);clean.searchParams.delete('login');
  // Let the router initialize, then strip the token without reloading the sign-in route.
  await tick();
  await goto(clean, { shallow: true, replace: true, state: page.state });
  await finishLogin(await api('auth/consume','POST',{token}));
 });});
</script>

<svelte:head>
 <title>Sign in · {branding.appName}</title>
 <meta name="referrer" content="no-referrer"/>
</svelte:head>

<div class="marketing sign-in">
 <MarketingHeader signInPage />
 <main>
  {#if codeSent}
   <h1>Check your <span class="highlight">email</span></h1>
   <p role="status">If <strong>{email}</strong> is approved or invited, you’ll receive a six-digit code and a sign-in link.</p>
  {:else}
   <h1>Welcome <span class="highlight">back</span></h1>
   <p>Sign in with an email code or a single-use link.</p>
  {/if}

  <div class="card">
   <div class="landscape"><MountainLandscape /></div>
   <div class="controls">
    {#if codeSent}
     <form onsubmit={(e)=>{e.preventDefault();act(redeemCode);}}>
      <label>Email code
       <input id="sign-in" bind:value={loginCode} inputmode="numeric" autocomplete="one-time-code"
        pattern={'[0-9]{6}'} maxlength="6" required oninput={()=>error=''}/>
      </label>
      <button class="marketing-button" disabled={busy}>Sign in</button>
     </form>
     <div class="options">
      <button disabled={busy} onclick={()=>act(requestLogin)}>Resend code</button>
      <button disabled={busy} onclick={clearLogin}>Change email</button>
     </div>
    {:else}
     <form onsubmit={(e)=>{e.preventDefault();act(requestLogin);}}>
      <label>Email address
       <input id="sign-in" type="email" autocomplete="email" bind:value={email} required
        placeholder="you@example.org" oninput={()=>error=''}/>
      </label>
      <button class="marketing-button" disabled={busy}>Send sign-in code</button>
     </form>
     <small>Use your approved or invited email address. <a href="/#request-access">Request access</a></small>
    {/if}
    {#if notice}<p role="status">{notice}</p>{/if}
    {#if error}<p role="alert">{error}</p>{/if}
   </div>
  </div>
 </main>
 <MarketingFooter page="login" />
</div>

<style>
 .sign-in{
  min-height:100svh;
  display:flex;
  flex-direction:column;
 }
 main{max-width:460px;margin-block:auto;padding-block:32px;text-align:center;overflow-wrap:anywhere}
 h1{font:700 clamp(34px,9.8vw,62px)/1.06 var(--heading);letter-spacing:-.055em;margin:0}
 p{color:var(--subtle);margin:14px 0 0;text-wrap:balance}
 .card{margin-top:30px;border-radius:var(--fn-radius);overflow:hidden;background:var(--fn-surface);border:1px solid var(--rule);box-shadow:0 16px 40px #00000015,0 2px 5px #00000010}
 .landscape{aspect-ratio:3;display:flex}
 .controls{padding:clamp(22px,5vw,32px)}
 label{display:block;text-align:left;font-size:14px;font-weight:600}
 input{box-sizing:border-box;display:block;width:100%;margin:7px 0 18px;border:1px solid var(--fn-border);border-radius:10px;padding:12px 15px;background:var(--fn-surface);color:var(--text);font:400 16px/1.5 system-ui}
 input::placeholder{color:var(--fn-muted)}
 input:focus-visible,.options button:focus-visible{outline:3px solid var(--coral);outline-offset:3px}
 .marketing-button{width:100%}
 button:disabled{opacity:.6;cursor:wait}
 small{display:block;margin-top:16px;color:var(--subtle);font-size:13px;text-wrap:balance}
 .options{display:flex;justify-content:space-between;gap:10px;margin-top:12px}
 .options button{border:0;background:none;padding:8px 0;color:var(--text);font:600 14px/1.5 system-ui;cursor:pointer}
 .options button:enabled:hover{color:var(--fn-accent-ink)}
 .controls p{font-size:14px;color:var(--fn-success-ink)}
 .controls [role="alert"]{color:var(--fn-error-ink)}
</style>
