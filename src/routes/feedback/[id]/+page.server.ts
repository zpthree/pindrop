import {DEFAULT_BRANDING} from '#lib/branding.ts';
import {error} from '@sveltejs/kit';
import {getStore} from '#lib/server/db.ts';
import {canonicalPage,Problem,reviewEmailHint,visitorEnvironment} from '#lib/server/policy.ts';

import type {PageServerLoad} from './$types';
export const load:PageServerLoad=async({params,url,setHeaders,depends})=>{
 setHeaders({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
 try{
  const store=await getStore();
  const review=url.searchParams.get('review');
  const page=canonicalPage(url.searchParams.get('page'));
  const environment=review===null?visitorEnvironment(url.searchParams.get('environment')):'review';
  const project=review===null?await store.visitorProject(params.id):await store.reviewProject(params.id,page,review);
  const parentOrigin=page.startsWith('file:')?url.origin:new URL(page).origin;
  setHeaders({'Content-Security-Policy':review===null?"frame-ancestors 'self' "+parentOrigin:"frame-ancestors 'none'"});
  const embedded=review===null&&url.searchParams.get('embed')==='1';
  // The launcher already publishes the accent. Keep private branding out of the frame.
  const branding=embedded?{...DEFAULT_BRANDING,accentColor:(await store.forOrganization(project.organizationId).getBranding()).accentColor}:DEFAULT_BRANDING;
  depends('widget:issues');
  const issueGroups=embedded&&!page.startsWith('file:')?await store.widgetIssues(params.id,page):null;
  return {issueGroups,branding,review,projectId:params.id,projectName:project.name,page,parentOrigin,embedded,environment,reviewerEmail:reviewEmailHint(url),captureSupported:url.searchParams.get('capture')==='1'};
 }catch(cause){
  if(cause instanceof Problem)error(cause.status,cause.message);
  error(503,'Feedback is temporarily unavailable. Please try again later.');
 }
}
