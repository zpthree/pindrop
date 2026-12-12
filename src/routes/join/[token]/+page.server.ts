import {DEFAULT_BRANDING} from '#lib/branding.ts';
import {error} from '@sveltejs/kit';
import {getStore} from '#lib/server/db.ts';
import {reviewEmailHint} from '#lib/server/policy.ts';
import {reviewUploadId} from '#lib/server/store.ts';
export async function load({params,url,setHeaders}) {
 setHeaders({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
 const store=await getStore();
 const invite=/^[A-Za-z0-9_-]{43}$/.test(params.token)?await store.invitation(params.token):null;
 if(invite?.kind!=='review')error(410,'This link is no longer available. Ask your contact for a new review guide.');
 const scoped=store.forOrganization(invite.organizationId);
 const project=await scoped.project(invite.projectId);
 const {appName,accentColor}=await scoped.getBranding();
 const branding={...DEFAULT_BRANDING,appName,accentColor};
 const pages=invite.reviewPages as string[];
 const fileLabels=invite.fileLabels??await scoped.reviewFileNames(invite.projectId,pages);
 const email=reviewEmailHint(url);
 const visitorReview=invite.reviewMode==='visitor'&&project.visitorFeedback===true;
 const reviewPages=pages.map(page=>{
  const id=reviewUploadId(page);
  const query=id?new URLSearchParams({review:params.token}):new URLSearchParams({page});
  if(email)query.set('email',email);
  if(id)return {uploaded:true,link:'/files/'+id+'?'+query,label:String(fileLabels[id]||'Uploaded file')};
  return {uploaded:false,link:page,feedbackUrl:'/feedback/'+project._id+'?'+query};
 });
 return {
  branding,reviewPages,visitorReview,
  reviewNotes:(invite.reviewNotes||'') as string,
  project:project.name,expiresAt:invite.expiresAt.toISOString()
 };
}
