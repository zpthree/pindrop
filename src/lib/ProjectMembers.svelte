<script lang="ts">
 import {api} from './app/api';
 import { useConfirmation } from './app/ConfirmationDialog.svelte';
 const ask = useConfirmation();
 export let project:Record<string,any>;
 export let onSaved:()=>Promise<void>;
 export let onClose:()=>void;
 let emails=(project.memberEmails||[]).join('\n'),busy=false,error='',notice='';
 const members=()=>emails.split(/[\n,;]+/).map((value:string)=>value.trim()).filter(Boolean);
 async function save(){
  const values: string[] = members();
  const remaining = new Set(values.map(email => email.toLowerCase()));
  const removed = (project.memberEmails || []).filter((email: string) => !remaining.has(email.toLowerCase()));
  if (removed.length && !await ask({
   title: removed.length === 1 ? 'Remove project member?' : 'Remove project members?',
   message: `Saving will remove ${removed.join(', ')} from ${project.name}. Workspace access won’t change.`,
   label: 'Save changes'
  })) return;
  busy=true;error='';notice='';
  try{
   await api('projects/'+project._id,'PATCH',{memberEmails:values});await onSaved();notice='Project members saved.';
  }catch(cause){error=(cause as Error).message;}finally{busy=false;}
 }
</script>
<section aria-label={'Manage members for '+project.name}>
 <h3>Manage members · {project.name}</h3>
 <p>Add people by email so teammates can mention them in project feedback.</p>
 <form onsubmit={(event)=>{event.preventDefault();save();}}>
  <label>Member emails<textarea bind:value={emails} oninput={()=>{notice='';}} rows="5" maxlength="26000" disabled={busy} placeholder="alex@example.com&#10;sam@example.com"></textarea></label>
  <small>One per line, up to 100. Remove an email to remove its membership. Manage workspace access in <a href="/settings/organization/members">Members &amp; invitations</a>.</small>
  <div class="form-actions"><button disabled={busy}>Save members</button><button class="secondary" type="button" disabled={busy} onclick={onClose}>Done</button></div>
 </form>
 {#if error}<p class="error" role="alert">{error}</p>{/if}
 {#if notice}<p role="status">{notice}</p>{/if}
</section>
<style>
 section{max-width:850px}h3{margin-top:0}p{line-height:1.5}textarea{min-height:130px}small{display:block;color:var(--fn-muted)}
</style>
