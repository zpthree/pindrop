import {getStore} from '#lib/server/db.ts';
import {visitorWidget} from '#lib/server/visitor-widget.ts';
import {Problem,visitorEnvironment} from '#lib/server/policy.ts';
import {DEFAULT_BRANDING,deriveBrandPalette} from '#lib/branding.ts';
import type {RequestHandler} from './$types';

export const GET:RequestHandler=async({params,url,getClientAddress})=>{
 const headers={'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
 try{
  const environment=visitorEnvironment(url.searchParams.get('environment'));
  const store=await getStore();
  await store.rate('widget-script:'+getClientAddress(),120,60e3);
  const project=await store.visitorProject(params.id);
  const branding=await store.forOrganization(project.organizationId).getBranding();
  const palette=deriveBrandPalette(branding.accentColor);
  const borderColor=branding.accentColor===DEFAULT_BRANDING.accentColor?undefined:palette.light['--fn-border'];
  return new Response(visitorWidget({
   projectId:params.id,
   portal:new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin,
   environment,
   accentColor:branding.accentColor,
   accentContrast:palette.light['--fn-accent-contrast'],
   borderColor
  }),{headers});
 }catch(error){
  return new Response('/* Reporting website issues is unavailable. */',{status:error instanceof Problem?error.status:503,headers});
 }
};
