import {DEFAULT_BRANDING} from '#lib/branding.ts';
import {error} from '@sveltejs/kit';
import {getStore} from '#lib/server/db.ts';
import {reviewEmailHint} from '#lib/server/policy.ts';
import {reviewPageHref} from '#lib/review-email.ts';
import {reviewUploadId,canReviewPages} from '#lib/server/store.ts';
import type {PageServerLoad} from './$types';
export const load:PageServerLoad=async({params,url,setHeaders})=>{
 setHeaders({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
 const store=await getStore();
 const invite=/^[A-Za-z0-9_-]{43}$/.test(params.token)?await store.invitation(params.token):null;
 if(invite?.kind!=='review')error(410,'This link is no longer available. Ask your contact for a new review guide.');
 const scoped=store.forOrganization(invite.organizationId);
 const [project,{appName,accentColor}]=await Promise.all([
  scoped.project(invite.projectId),scoped.getBranding()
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
  const widgetToken=project.visitorFeedback===true&&invite.proofId
   ?scoped.signReviewWidgetToken(invite.projectId,String(invite._id),String(invite.proofId),page)
   :null;
  const link=reviewPageHref(page,email,project.visitorFeedback===true,widgetToken);
  return {uploaded:false,link,label:page};
 });
 return {
  branding,reviewPages,
  canReviewPages:canReviewPages(invite.reviewMode,project.visitorFeedback),
  reviewNotes:(invite.reviewNotes||'') as string,
  project:project.name,expiresAt:invite.expiresAt?.toISOString()??null
 };
};
