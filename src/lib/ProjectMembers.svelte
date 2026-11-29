<script lang="ts">
 import {api} from './app/api';
 import {searchSelect} from './search-select';
 export let project:Record<string,any>;
 export let onSaved:()=>Promise<void>;
 export let onClose:()=>void;
 let emails=(project.memberEmails||[]).join('\n'),busy=false,error='',notice='',inviteUrl='',hours=72;
 const members=()=>emails.split(/[\n,;]+/).map((value:string)=>value.trim()).filter(Boolean);
 async function save(invite=false){
  busy=true;error='';notice='';inviteUrl='';
  try{
   const values=members();await api('projects/'+project._id,'PATCH',{memberEmails:values});await onSaved();notice='Project members saved.';
   if(invite){const result=await api('invitations','POST',{projectId:project._id,rules:values,hours});inviteUrl=result.url;notice='Members saved. Share this link with them to sign in.';}
  }catch(cause){error=(cause as Error).message;}finally{busy=false;}
 }
 async function copy(){try{await navigator.clipboard.writeText(inviteUrl);notice='Sign-in link copied.';}catch{error='Select and copy the sign-in link below.';}}
</script>
<section aria-label={'Manage members for '+project.name}>
 <h3>Manage members · {project.name}</h3>
 <p>Add people by their sign-in email address. Existing extension users get access immediately; new users can use a sign-in link.</p>
 <form onsubmit={(event)=>{event.preventDefault();save();}}>
  <label>Member emails<textarea bind:value={emails} oninput={()=>{inviteUrl='';notice='';}} rows="5" maxlength="26000" disabled={busy} placeholder="alex@example.com&#10;sam@example.com"></textarea></label>
  <small>One per line, up to 100. Remove an email to remove its membership. Workspace access and active invitations are managed separately.</small>
  <div class="actions"><button disabled={busy}>Save members</button><button class="secondary" type="button" disabled={busy} onclick={onClose}>Done</button></div>
 </form>
 <div class="invite"><label>Sign-in access lasts<select use:searchSelect={hours} bind:value={hours} onchange={()=>inviteUrl=''} disabled={busy}><option value={1}>1 hour</option><option value={24}>24 hours</option><option value={72}>3 days</option><option value={168}>7 days</option></select></label><button class="secondary" disabled={busy||!members().length} onclick={()=>save(true)}>Save and create sign-in link</button></div>
 <small>Membership stays until removed. A sign-in link gives temporary browser access and only works for the listed email addresses. No email is sent automatically.</small>
 {#if inviteUrl}<label>Sign-in link<input readonly value={inviteUrl}/></label><button class="secondary" type="button" onclick={copy}>Copy sign-in link</button><a href={inviteUrl} target="_blank" rel="noreferrer">Open sign-in guide</a>{/if}
 {#if error}<p class="error" role="alert">{error}</p>{/if}
 {#if notice}<p role="status">{notice}</p>{/if}
</section>
<style>
 section{max-width:850px}h3{margin-top:0}p{line-height:1.5}textarea{min-height:130px}.actions,.invite{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:16px 0}.invite label{margin:0}.invite{padding-top:16px;border-top:1px solid var(--fn-border)}a{margin-left:12px;color:var(--fn-accent-ink)}small{display:block;color:var(--fn-muted)}
</style>
