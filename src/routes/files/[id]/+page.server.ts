import {error,fail} from '@sveltejs/kit';
import {readUpload} from '#lib/server/uploads.ts';
import {Problem,reviewEmailHint,textInput} from '#lib/server/policy.ts';
import type {PageServerLoad,Actions} from './$types';
export const load:PageServerLoad=async(event)=>{
 // Native form posts need an Origin even before hydration. Keep the review URL private.
 event.setHeaders({'Cache-Control':'no-store','Referrer-Policy':'strict-origin','X-Robots-Tag':'noindex, nofollow'});
 const {file,token,reviewLabel,user,store}=await readUpload(event);
 const page=new URL('/files/'+file._id,process.env.APP_ORIGIN||'http://localhost:5173').href;
 const foundProof=await store.findActiveProofForPage(String(file.projectId),page,token);
 const activeProof=foundProof?{title:String(foundProof.title||'')}:null;
 return {account:user?user._id+':'+store.organizationId:null,activeProof,file:{id:String(file._id),name:reviewLabel||file.name as string,type:file.type as string,size:file.size as number},review:token,reviewerEmail:token?reviewEmailHint(event.url):''};
}
export const actions:Actions={default:async(event)=>{
 const {store,file,token,user}=await readUpload(event);
 try{
  await store.rate(`file-feedback:${event.getClientAddress()}`,20,15*60e3);
  const form=await event.request.formData();
  if(user&&form.get('account')!==user._id+':'+store.organizationId)
   error(409,'Your account changed. Reopen this file to leave feedback.');
  const separateIssue=form.get('separateIssue')==='on';
  const requireChanges=form.get('requireChanges')==='on';
  const input={title:textInput(form.get('title'),'summary',200),description:textInput(form.get('description')||'','details',10000,0),name:form.get('name'),email:form.get('email'),separateIssue,requireChanges,review:token};
  const page=new URL('/files/'+file._id,process.env.APP_ORIGIN||'http://localhost:5173').href;
  const projectId=String(file.projectId);
  const outcome=user
   ?await store.submitPageFeedback(user,projectId,page,{...input,environment:'review'})
   :await store.uploadGuestFeedback(projectId,page,input);
  return {success:true,kind:outcome.kind==='proof_comment'?'proof_comment':'issue'};
 }catch(cause){if(cause instanceof Problem)return fail(cause.status,{error:cause.message});throw cause;}
}};
