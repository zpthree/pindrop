<script lang="ts">
 import BrandMark from '../../src/lib/BrandMark.svelte';
 import '../../src/lib/app/settings.css';
 import ThemeCards from '../../src/lib/app/ThemeCards.svelte';
 import {appearance} from './theme';
 import type {ThemeChoice} from '../../src/lib/theme';
 import FormMessages from '../../src/lib/app/FormMessages.svelte';
 import {onMount} from 'svelte';
 const portalOrigin=new URL(import.meta.env.VITE_PORTAL_ORIGIN).origin;
 const siteOrigin=import.meta.env.VITE_SITE_ORIGIN||'';
 const privacyUrl=siteOrigin?new URL('/chrome-extension-privacy',siteOrigin).href:null;
 let ready=false,busy=false,paired=false,activeByDefault=false,permissionGranted=false,error='',notice='',projectName='',shortcut='Not assigned';
 let signingOut=false;
 async function signIn(){
  busy=true;error='';notice='';
  try{
   const result=await chrome.runtime.sendMessage({type:'sign-in'});
   if(result.error)throw new Error(result.error);
  }catch(cause){error=(cause as Error).message;}
  finally{busy=false;}
 }
 async function signOut(){
  signingOut=true;error='';notice='';
  try{
   const result=await chrome.runtime.sendMessage({type:'sign-out'});
   if(result.error)throw new Error(result.error);
   notice='Signed out of this browser extension.';
  }catch(cause){error=(cause as Error).message;}
  finally{const stored=await chrome.storage.local.get(['token','portal']);paired=!!stored.token&&stored.portal===portalOrigin;signingOut=false;}
 }
 let savingTheme=false,themeError='';
 let firstName='',lastName='',username='',profileError='',profileNotice='',profileBusy=false;
 async function saveProfile(){profileBusy=true;profileError='';profileNotice='';try{const result=await chrome.runtime.sendMessage({type:'save-profile',firstName,lastName,username});if(result.error)throw new Error(result.error);username=result.user.username;profileNotice='Profile saved.';}catch(error){profileError=(error as Error).message;}finally{profileBusy=false;}}
 async function saveTheme(value:ThemeChoice){savingTheme=true;themeError='';try{const result=await chrome.runtime.sendMessage({type:'save-theme',theme:value});if(result.error)throw new Error(result.error);}catch(error){themeError=(error as Error).message;}finally{savingTheme=false;}}
 let origins:string[]=[],patterns:string[]=[];
 async function loadShortcut(){try{shortcut=(await chrome.commands.getAll()).find(command=>command.name==='set-pin')?.shortcut||'Not assigned';}catch{shortcut='Not assigned';}}
 onMount(()=>{
  void (async()=>{try{
   const {extensionError}=await chrome.storage.session.get('extensionError');
   if(typeof extensionError==='string'){error=extensionError;await chrome.storage.session.remove('extensionError');}
   const result=await chrome.runtime.sendMessage({type:'preferences'});if(result.error)throw new Error(result.error);
   ({paired,activeByDefault,permissionGranted,origins,patterns}=result);projectName=result.projectName||'';
   if(paired){const profile=await chrome.runtime.sendMessage({type:'profile'});if(profile.error)throw new Error(profile.error);firstName=profile.user.firstName||'';lastName=profile.user.lastName||'';username=profile.user.username||'';}
  }catch(cause){error=(cause as Error).message;const stored=await chrome.storage.local.get(['token','portal']);paired=!!stored.token&&stored.portal===portalOrigin;}finally{ready=true;}})();
  const authChanged=(changes:Record<string,chrome.storage.StorageChange>,area:string)=>{
   if(area==='session'&&typeof changes.extensionError?.newValue==='string'){
    error=changes.extensionError.newValue;notice='';
    void chrome.storage.session.remove('extensionError');
   }
   if(area==='local'&&changes.token){
    if(changes.token.newValue)location.reload();
    else paired=false;
   }
  };
  chrome.storage.onChanged.addListener(authChanged);
  void loadShortcut();window.addEventListener('focus',loadShortcut);
  return ()=>{window.removeEventListener('focus',loadShortcut);chrome.storage.onChanged.removeListener(authChanged);};
 });
 async function save(){
  busy=true;error='';notice='';
  try{
   // Keep the permission request in the button's user gesture.
   if(activeByDefault&&!await chrome.permissions.request({origins:patterns}))throw new Error('Site access was declined. Your saved setting has not changed.');
   const result=await chrome.runtime.sendMessage({type:'save-preferences',activeByDefault});if(result.error)throw new Error(result.error);
   permissionGranted=patterns.length>0&&await chrome.permissions.contains({origins:patterns});notice='Settings saved.';
  }catch(cause){error=(cause as Error).message;}finally{busy=false;}
 }
</script>

<header class="extension-header">
 <div class="extension-brand"><BrandMark size="sm" /></div>
 {#if paired}
  <button class="secondary" title="You’ll stay signed in to the web app." disabled={signingOut} onclick={signOut}>
   {signingOut?'Signing out…':'Sign out'}
  </button>
 {/if}
</header>
<main class="settings-main">
 <h1>Settings</h1>
 <p class="section-lead">Manage the pindrop extension in this browser.</p>
 {#if ready&&!paired}
  <section class="settings-section" aria-label="Account">
   <p>Sign in to place pins and configure automatic activation.</p>
   <button disabled={busy} onclick={signIn}>Sign in</button>
   <FormMessages {error} {notice} />
  </section>
 {:else if paired}
  <section class="settings-section" aria-labelledby="profile-heading">
   <h2 id="profile-heading">Your profile</h2>
   <form class="settings-form" onsubmit={event=>{event.preventDefault();void saveProfile();}}>
    <div class="names">
     <label>First name<input bind:value={firstName} autocomplete="given-name" maxlength="80" required/></label>
     <label>Last name<input bind:value={lastName} autocomplete="family-name" maxlength="80" required/></label>
    </div>
    <label>Username<input bind:value={username} autocomplete="username" minlength="3" maxlength="32" pattern={'[A-Za-z][A-Za-z0-9_]{2,31}'} required/></label>
    <small class="field-hint">Use 3–32 letters, numbers, or underscores, starting with a letter.{#if username}{' '}Comments tag you as @{username}.{/if}</small>
    <button disabled={profileBusy}>Save profile</button>
    <FormMessages error={profileError} notice={profileNotice} />
   </form>
  </section>
 {/if}
 <section class="settings-section" aria-labelledby="appearance-heading">
  <h2 id="appearance-heading">Appearance</h2>
  <p class="sub-lead">Auto follows your system theme. Changes apply immediately to the extension and pins.</p>
  <ThemeCards value={$appearance} disabled={savingTheme} onChange={saveTheme} />
  <FormMessages error={themeError} />
 </section>
 {#if paired}
 <section class="settings-section" aria-labelledby="activation-heading">
  <h2 id="activation-heading">Automatic activation</h2>
   <label class="toggle"><input type="checkbox" bind:checked={activeByDefault} disabled={busy||!origins.length}/> Active by default</label>
   <p>Show saved pins on websites automatically. When off, use the pinning shortcut to start on a new site.</p>
   {#if projectName}<p>Capture notes on any website and save them to <strong>{projectName}</strong>.</p>{/if}
   {#if activeByDefault&&!permissionGranted}<p class="info">Chrome will ask you to allow access to all websites when you save.</p>{/if}
   <button onclick={save} disabled={busy}>{busy?'Saving…':'Save settings'}</button>
  <FormMessages {error} {notice} />
 </section>
 {/if}
 <section class="settings-section" aria-labelledby="shortcut-heading">
  <h2 id="shortcut-heading">Pinning shortcut</h2>
  <p>Place a feedback pin with <kbd>{shortcut}</kbd></p>
  <p>Choose your preferred key combination in Chrome’s extension shortcut settings. For screenshot capture after an automatic start, use this shortcut or click the extension toolbar icon once.</p>
  <button class="secondary" onclick={()=>chrome.tabs.create({url:'chrome://extensions/shortcuts'})}>Change shortcut</button>
 </section>
 {#if privacyUrl}<footer><a href={privacyUrl} target="_blank" rel="noopener noreferrer">Chrome Extension Privacy Policy</a></footer>{/if}
</main>

<style>
 main {max-width:664px;margin:0 auto;padding:36px 32px 72px}
 footer {margin-top:32px;font-size:14px}
 .settings-section + .settings-section {margin-top:32px;padding-top:28px;border-top:1px solid var(--fn-border)}
 .settings-section p {margin:4px 0 16px}
 .names {display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:16px}
 kbd {display:inline-block;background:var(--fn-canvas);color:var(--fn-ink);border:1px solid var(--fn-border);border-radius:var(--fn-radius);padding:4px 8px}
 @media(max-width:520px) {
  main {padding:20px 16px 48px}
  .names {grid-template-columns:1fr;gap:0}
 }
</style>
