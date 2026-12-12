import {getStore} from '#lib/server/db.ts';
import {visitorWidget} from '#lib/server/visitor-widget.ts';
import {Problem} from '#lib/server/policy.ts';
import {DEFAULT_BRANDING,deriveBrandPalette} from '#lib/branding.ts';
import type {RequestHandler} from './$types';

export const GET:RequestHandler=async({params})=>{
 const headers={'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
 try{
  const store=await getStore();
  const project=await store.visitorProject(params.id);
  const branding=await store.forOrganization(project.organizationId).getBranding();
  const palette=deriveBrandPalette(branding.accentColor);
  const borderColor=branding.accentColor===DEFAULT_BRANDING.accentColor?undefined:palette.light['--fn-border'];
  return new Response(visitorWidget({
   projectId:params.id,
   portal:new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin,
   origins:(project.origins as string[]).filter(origin=>!origin.startsWith('file:')),
   accentColor:branding.accentColor,
   accentContrast:palette.light['--fn-accent-contrast'],
   borderColor
  }),{headers});
 }catch(error){
  return new Response('/* Website feedback is unavailable. */',{status:error instanceof Problem?error.status:503,headers});
 }
};
