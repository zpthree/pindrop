import {DEFAULT_BRANDING} from '#lib/branding.ts';
import {error} from '@sveltejs/kit';
import {reviewUploadId} from '#lib/server/store.ts';
import {getStore} from '#lib/server/db.ts';
import {canonicalPage,Problem,reviewEmailHint,visitorEnvironment} from '#lib/server/policy.ts';

import type {PageServerLoad} from './$types';
export const load:PageServerLoad=async({params,url,setHeaders,depends,getClientAddress})=>{
 setHeaders({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
 try{
  const store=await getStore();
  await store.rate('feedback-page:'+getClientAddress(),120,60e3);
  const review=url.searchParams.get('review');
  const rawProofToken=review===null?url.searchParams.get('proof'):null;
  const page=canonicalPage(url.searchParams.get('page'));
  if(review===null&&reviewUploadId(page))throw new Problem(400,'Invalid visitor page');
  const environment=review===null?visitorEnvironment(url.searchParams.get('environment')):'review';
  const project=review===null?await store.visitorProject(params.id):await store.reviewProject(params.id,page,review);
  const parentOrigin=page.startsWith('file:')?url.origin:new URL(page).origin;
  // URL accepts some hostname punctuation that separates CSP directives and policies.
  if(!/^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d+)?$/i.test(parentOrigin))throw new Problem(400,'Invalid parent origin');
  setHeaders({'Content-Security-Policy':review===null?"frame-ancestors 'self' "+parentOrigin:"frame-ancestors 'none'"});
  const embedded=review===null&&url.searchParams.get('embed')==='1';
  // The launcher already publishes the accent. Keep private branding out of the frame.
  const scoped=store.forOrganization(project.organizationId);
  const branding=embedded?{...DEFAULT_BRANDING,accentColor:(await scoped.getBranding()).accentColor}:DEFAULT_BRANDING;
  depends('widget:issues');
  const [issueGroups,foundProof]=await Promise.all([
   embedded&&!page.startsWith('file:')?store.widgetIssues(params.id,page):Promise.resolve(null),
   review!==null
    ?scoped.findActiveProofForPage(params.id,page,review)
    :rawProofToken
    ?scoped.resolveWidgetProof(params.id,page,rawProofToken)
    :Promise.resolve(null)
  ]);
  const activeProof=foundProof?{title:String(foundProof.title||'')}:null;
  const proofToken=review===null&&foundProof?rawProofToken:null;
  const proofState=foundProof?'active':(review===null&&rawProofToken?'unavailable':'none');
  return {issueGroups,activeProof,proofToken,proofState,branding,review,projectId:params.id,projectName:project.name,page,parentOrigin,embedded,environment,reviewerEmail:reviewEmailHint(url),requireEmail:review!==null||project.requireVisitorEmail===true,captureSupported:url.searchParams.get('capture')==='1'};
 }catch(cause){
  if(cause instanceof Problem)error(cause.status,cause.message);
  error(503,'Issue reporting is temporarily unavailable. Please try again later.');
 }
}
