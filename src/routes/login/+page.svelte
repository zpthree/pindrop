<script lang="ts">
 import '$lib/app/dashboard.css';
 import ThemeSwitcher from '$lib/ThemeSwitcher.svelte';
 import BrandMark from '$lib/BrandMark.svelte';
 import {DEFAULT_BRANDING} from '$lib/branding';
 import {onMount} from 'svelte';
 import {goto} from '$app/navigation';
 import {page} from '$app/stores';
 import {api,loginDestination} from '$lib/app/api';
 export let data;
 $: branding=data.branding??DEFAULT_BRANDING;
 let busy=false,error='',notice='',email='',loginCode='',codeSent=false;
 async function act(fn:()=>Promise<void>){error='';busy=true;try{await fn();}catch(e){error=(e as Error).message;}finally{busy=false;}}
 async function requestLogin(){await api('auth/request','POST',{email});email=email.trim().toLowerCase();loginCode='';codeSent=true;notice='Check your email for a sign-in code or magic link.';}
 async function finishLogin(){await goto(loginDestination($page.url.searchParams.get('next')),{replaceState:true,invalidateAll:true});}
 async function redeemCode(){await api('auth/code','POST',{email,code:loginCode});await finishLogin();}
 function clearLogin(){email='';loginCode='';codeSent=false;notice='';error='';}
 onMount(()=>{const token=$page.url.searchParams.get('login');if(token)void act(async()=>{
  const clean=new URL($page.url);clean.searchParams.delete('login');
  await goto(clean.pathname+clean.search,{replaceState:true});
  await api('auth/consume','POST',{token});await finishLogin();
 });});
</script>
<svelte:head><title>Sign in · {branding.appName}</title><meta name="referrer" content="no-referrer"/></svelte:head>
<div class="dashboard"><main class="login"><section class="intro"><div class="brand"><BrandMark {branding} size="lg"/></div>{#if branding.workspaceLabel}<span class="eyebrow" style="text-transform:uppercase">{branding.workspaceLabel}</span>{/if}<h1>{branding.loginHeadline}</h1>{#if branding.loginSubtitle}<p>{branding.loginSubtitle}</p>{/if}<div class="sample"><span class="pin">1</span><div><b>Make the next step clear</b><p>Website · Open · Just now</p></div></div></section><section class="login-form"><span class="eyebrow">YOUR TEAM WORKSPACE</span><h2>Welcome back</h2><p>Sign in with an email code or a single-use link.</p>{#if codeSent}<p>We sent sign-in instructions to {email}.</p><form onsubmit={(e)=>{e.preventDefault();act(redeemCode);}}><label>Email code<input bind:value={loginCode} inputmode="numeric" autocomplete="one-time-code" pattern={'[0-9]{6}'} maxlength="6" required oninput={()=>error=''}/></label><button disabled={busy}>Sign in</button></form><button class="secondary" disabled={busy} onclick={()=>act(requestLogin)}>Resend code</button><button class="secondary" disabled={busy} onclick={clearLogin}>Change email</button>{:else}<form onsubmit={(e)=>{e.preventDefault();act(requestLogin);}}><label>Work email<input type="email" bind:value={email} required placeholder="you@your-company.com" oninput={()=>error=''}/></label><button disabled={busy}>Send sign-in code</button></form>{/if}{#if notice}<p class="notice">{notice}</p>{/if}{#if error}<p class="error" role="alert">{error}</p>{/if}<small>Access is restricted to explicitly approved domains.</small><footer class="theme-footer"><ThemeSwitcher/></footer></section></main></div>