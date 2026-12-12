<script lang="ts">
 import SiteFooter from '#lib/SiteFooter.svelte';
 import {enhance} from '$app/forms';
 import UploadedPdf from '#lib/UploadedPdf.svelte';
 import BrandMark from '#lib/BrandMark.svelte';
 import {DEFAULT_BRANDING} from '#lib/branding.ts';
 export let data;
 export let form;
 let sending=false;
 $: branding=data.branding??DEFAULT_BRANDING;
 $: source='/files/'+data.file.id+'/content'+(data.review?'?review='+encodeURIComponent(data.review):'');
</script>
<svelte:head><title>{data.file.name} · {branding.appName}</title><meta name="referrer" content="strict-origin"/><meta name="robots" content="noindex,nofollow"/></svelte:head>
<div class="standalone">
<main><header><div class="file-brand"><BrandMark {branding} size="sm"/><span>/ FILE REVIEW</span></div><h1>{data.file.name}</h1><a href={source} target="_blank" rel="noreferrer">Open original file</a></header><div class="review">
 <section aria-label="File preview">{#if data.file.type==='application/pdf'}{#key source}<UploadedPdf {source}/>{/key}{:else}<img src={source} alt={data.file.name}/>{/if}</section>
 <aside><h2>Leave feedback</h2><p>Describe what needs attention. For a PDF, include the page number in your feedback.</p>{#if form?.success}<p role="status">Your feedback has been sent to the team.</p>{/if}
 <form method="POST" autocomplete={data.account?"off":"on"} use:enhance={({cancel})=>{
  if(sending){cancel();return;}
  sending=true;
  return async({update})=>{try{await update();}finally{sending=false;}};
 }}>
  {#if data.account}<input type="hidden" name="account" value={data.account}/>{/if}
  <label>Summary<input name="title" required maxlength="200"/></label><label>Details<textarea name="description" rows="6" maxlength="10000"></textarea></label>{#if data.review}<label>Email<input name="email" type="email" value={data.reviewerEmail} autocomplete="email" maxlength="254" required/></label><label>Your name (optional)<input name="name" maxlength="80"/></label>{/if}{#if form?.error}<p role="alert">{form.error}</p>{/if}<button disabled={sending}>{sending?'Sending…':'Send feedback'}</button></form></aside>
 </div></main>
<SiteFooter />
</div>
<style>
 main{padding-block:28px;font:15px/1.6 system-ui}header{margin-bottom:24px}.file-brand{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:700;color:var(--fn-muted);letter-spacing:.6px}h1{margin:6px 0;overflow-wrap:anywhere}a{color:var(--fn-accent-ink)}.review{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:24px}section,aside{background:var(--fn-surface);border:1px solid var(--fn-border);border-radius:var(--fn-radius);padding:20px}img{display:block;max-width:100%;height:auto;margin:auto}label{display:block;margin:16px 0}input,textarea{display:block;box-sizing:border-box;width:100%;padding:10px;border:1px solid var(--fn-border);border-radius:6px;font:inherit}button{background:var(--fn-accent);color:var(--fn-accent-contrast,white);padding:12px 18px;border:0;cursor:pointer}aside{align-self:start}h2{margin-top:0}[role=alert]{color:var(--fn-error-ink)}@media(max-width:800px){.review{grid-template-columns:1fr}main{padding-block:16px}}
textarea{resize:vertical}
</style>
