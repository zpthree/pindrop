import {isHttpError,json} from '@sveltejs/kit';
import {saveUpload} from '#lib/server/uploads.ts';
import {requestGate} from '#lib/server/security.ts';
import {Problem} from '#lib/server/policy.ts';
import type {RequestHandler} from './$types';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
export const POST:RequestHandler=async(event)=>{
 try{
  requestGate(event.request,new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin,[]);
  return json(await saveUpload(event),{status:201,headers});
 }catch(cause){
  if(cause instanceof Problem)return json({error:cause.message},{status:cause.status,headers});
  if(isHttpError(cause))return json({error:cause.body.message},{status:cause.status,headers});
  console.error('Upload failed',cause instanceof Error?cause.name:'unknown');
  return json({error:'Service unavailable'},{status:503,headers});
 }
}
