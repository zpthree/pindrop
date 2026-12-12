import {error} from '@sveltejs/kit';
import {getStore} from '#lib/server/db.ts';
import {canonicalPage,projectPageAllowed,Problem,reviewEmailHint} from '#lib/server/policy.ts';

export async function load({params,url,setHeaders}){
 setHeaders({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'});
 try{
  const project=await (await getStore()).visitorProject(params.id);
  const page=canonicalPage(url.searchParams.get('page'));
  if(!projectPageAllowed(page,project.origins))throw new Problem(403,'This website is not approved for feedback.');
  setHeaders({'Content-Security-Policy':"frame-ancestors 'self' "+project.origins.filter((origin:string)=>!origin.startsWith('file:')).join(' ')});
  const embedded=url.searchParams.get('embed')==='1';
  return {projectId:params.id,projectName:project.name,page,parentOrigin:new URL(page).protocol==='file:'?url.origin:new URL(page).origin,embedded,reviewerEmail:embedded?'':reviewEmailHint(url),captureSupported:url.searchParams.get('capture')==='1'};
 }catch(cause){
  if(cause instanceof Problem)error(cause.status,cause.message);
  error(503,'Feedback is temporarily unavailable. Please try again later.');
 }
}
