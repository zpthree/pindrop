import {fail} from '@sveltejs/kit';
import {readUpload,workspaceUser} from '$lib/server/uploads';
import {Problem,textInput} from '$lib/server/policy';
export async function load(event){
 event.setHeaders({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
 const {file,token}=await readUpload(event);
 return {file:{id:String(file._id),name:file.name as string,type:file.type as string,size:file.size as number},review:token};
}
export const actions={default:async(event)=>{
 const {store,file,token}=await readUpload(event);
 try{
  await store.rate(`file-feedback:${event.getClientAddress()}`,20,15*60e3);
  const form=await event.request.formData();
  const input={title:textInput(form.get('title'),'summary',200),description:textInput(form.get('description')||'','details',10000,0),name:form.get('name'),email:form.get('email')};
  const page=new URL('/files/'+file._id,process.env.APP_ORIGIN||'http://localhost:5173').href;
  if(token)await store.uploadGuestFeedback(String(file.projectId),page,input);
  else {const {user}=await workspaceUser(event);await store.createReport(user,{...input,projectId:file.projectId,page,environment:'review'});}
  return {success:true};
 }catch(cause){if(cause instanceof Problem)return fail(cause.status,{error:cause.message});throw cause;}
}};
