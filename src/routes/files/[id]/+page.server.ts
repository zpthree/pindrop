import {fail} from '@sveltejs/kit';
import {readUpload} from '#lib/server/uploads.ts';
import {Problem,reviewEmailHint,textInput} from '#lib/server/policy.ts';
export async function load(event){
 // Native form posts need an Origin even before hydration. Keep the review URL private.
 event.setHeaders({'Cache-Control':'no-store','Referrer-Policy':'strict-origin','X-Robots-Tag':'noindex, nofollow'});
 const {file,token,reviewLabel}=await readUpload(event);
 return {file:{id:String(file._id),name:reviewLabel||file.name as string,type:file.type as string,size:file.size as number},review:token,reviewerEmail:token?reviewEmailHint(event.url):''};
}
export const actions={default:async(event)=>{
 const {store,file,token,user}=await readUpload(event);
 try{
  await store.rate(`file-feedback:${event.getClientAddress()}`,20,15*60e3);
  const form=await event.request.formData();
  const input={title:textInput(form.get('title'),'summary',200),description:textInput(form.get('description')||'','details',10000,0),name:form.get('name'),email:form.get('email')};
  const page=new URL('/files/'+file._id,process.env.APP_ORIGIN||'http://localhost:5173').href;
  if(!user)await store.uploadGuestFeedback(String(file.projectId),page,input);
  else {await store.createReport(user,{...input,projectId:file.projectId,page,environment:'review'});}
  return {success:true};
 }catch(cause){if(cause instanceof Problem)return fail(cause.status,{error:cause.message});throw cause;}
}};
