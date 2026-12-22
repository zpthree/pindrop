import { readBoundedForm } from '#lib/server/asset-http.ts';
import {DEFAULT_BRANDING} from '#lib/branding.ts';
import {error,fail} from '@sveltejs/kit';
import {getStore} from '#lib/server/db.ts';
import {Problem,reviewEmailHint,textInput} from '#lib/server/policy.ts';
import {reviewPageHref} from '#lib/review-email.ts';
import {reviewUploadId,canReviewPages} from '#lib/server/store.ts';
import type {Actions,PageServerLoad} from './$types';
export const load:PageServerLoad=async({params,url,setHeaders})=>{
 // Local feedback forms need an Origin, but the guide URL must stay private.
 setHeaders({'Cache-Control':'no-store','Referrer-Policy':'strict-origin','X-Robots-Tag':'noindex, nofollow'});
 const store=await getStore();
 const invite=/^[A-Za-z0-9_-]{43}$/.test(params.token)?await store.invitation(params.token):null;
 if(invite?.kind!=='review')error(410,'This link is no longer available. Ask your contact for a new review guide.');
 const scoped=store.forOrganization(invite.organizationId);
 const [project,{appName,accentColor},connectedFiles]=await Promise.all([
  scoped.project(invite.projectId),scoped.getBranding(),scoped.connectedReviewFiles(invite.projectId,invite.proofId,params.token)
 ]);
 const branding={...DEFAULT_BRANDING,appName,accentColor};
 const pages=invite.reviewPages as string[];
 const fileLabels=invite.fileLabels??await scoped.reviewFileNames(invite.projectId,pages);
 const email=reviewEmailHint(url);
 const reviewPages=pages.map(page=>{
  const id=reviewUploadId(page);
  if(id){
   const query=new URLSearchParams({review:params.token});
   if(email)query.set('email',email);
   return {uploaded:true,link:'/files/'+id+'?'+query,label:String(fileLabels[id]||'Uploaded file')};
  }
  const link=reviewPageHref(page,email,project.visitorFeedback===true);
  return {uploaded:false,link,label:page};
 });
 return {
  branding,reviewPages,connectedFiles,reviewerEmail:connectedFiles.length?email:'',
  canReviewPages:canReviewPages(invite.reviewMode,project.visitorFeedback),
  reviewNotes:(invite.reviewNotes||'') as string,
  project:project.name,expiresAt:invite.expiresAt?.toISOString()??null
 };
};

export const actions:Actions={
 default:async({params,request,getClientAddress,setHeaders})=>{
  if(!/^[A-Za-z0-9_-]{43}$/.test(params.token))return fail(410,{reviewKey:'',error:'This link is no longer available.'});
  const store=await getStore();
  let reviewKey='';
  try{
   await store.rate('file-feedback:'+getClientAddress(),20,15*60e3);
   const form=await readBoundedForm(request,64*1024);
   reviewKey=String(form.get('reviewKey')||'');
   const rawPin=form.get('pin');
   let pin;
   if(rawPin){
    try{pin=JSON.parse(String(rawPin));}catch{throw new Problem(400,'Invalid pin position');}
   }
   const result=await store.submitConnectedReviewFeedback(params.token,reviewKey,String(form.get('fingerprint')||''),{
    title:textInput(form.get('title'),'summary',200),
    description:textInput(form.get('description')||'','details',10000,0),
    name:form.get('name'),email:form.get('email'),pin,
    separateIssue:form.get('separateIssue')==='on',requireChanges:form.get('requireChanges')==='on'
   });
   if(result.kind==='proof_comment')return {reviewKey,success:true,kind:'proof_comment'};
   // The stored report contains the workspace path and connection details.
   return {reviewKey,success:true,kind:'issue',report:{
    _id:String(result._id),title:result.title,description:result.description,feedbackNumber:result.feedbackNumber,
    fileFeedback:{fileId:reviewKey,pin:result.fileFeedback?.pin}
   }};
  }catch(cause){
   if(cause instanceof Problem&&cause.status===413)setHeaders({Connection:'close'});
   if(cause instanceof Problem)return fail(cause.status,{reviewKey,error:cause.message});
   throw cause;
  }
 }
};
