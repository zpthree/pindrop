import { mediaType } from '#lib/server/media-type.ts';
import {randomBytes} from 'node:crypto';
import {error,json,redirect} from '@sveltejs/kit';
import {isBrowserCallback,sessionDestination} from '#lib/app/api.ts';
import {getStore} from '#lib/server/db.ts';
import {extensionEnabled,issueDevice} from '#lib/server/extension-api.ts';
import {Problem} from '#lib/server/policy.ts';
import type {RequestEvent,RequestHandler} from './$types';

async function authorize({url,cookies,setHeaders,request}:RequestEvent){
 setHeaders({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Cross-Origin-Opener-Policy':'same-origin'});
 if(!extensionEnabled())error(404);
 const next=url.pathname+url.search;
 if(!isBrowserCallback(next))error(400,'Invalid sign-in state');
 if(request.method==='POST'){
  const portal=new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin;
  if(request.headers.get('origin')!==portal||mediaType(request) !== 'application/json')error(403);
 }
 const root=await getStore();
 const identity=await root.identity(cookies.get('feedback_session')||'');
 if(!identity?.active){
  if(request.method==='POST')error(401);
  redirect(303,identity?sessionDestination(next,true):'/login?next='+encodeURIComponent(next));
 }
 return {root,user:identity.user,organizationId:identity.active.id};
}

// A navigation or prefetch alone never creates a credential. Keep the handoff
// document isolated from the app shell, analytics, and third-party resources.
export const GET:RequestHandler=async event=>{
 const {user,organizationId}=await authorize(event);
 const email=user.email.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const binding=JSON.stringify({userId:String(user._id),organizationId});
 const nonce=randomBytes(18).toString('base64');
 return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
 <meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Connect Chrome · pindrop</title>
 <style nonce="${nonce}">body{max-width:28rem;margin:12vh auto;padding:1.5rem;font:1rem/1.6 system-ui;color:#252339;overflow-wrap:anywhere}button{background:#453bbc;color:white;font:inherit;border:0;padding:.65rem 1rem;border-radius:.5rem;cursor:pointer}button:disabled{opacity:.6}</style>
 <h1>Connect Chrome</h1>
 <p>Sign in to the pindrop extension as <strong>${email}</strong>? Feedback will go to this account’s workspace.</p>
 <button>Connect extension</button>
 <p role="status">If this is the wrong account, close this tab and switch accounts first.</p>
 <script nonce="${nonce}">
 const button=document.querySelector('button');
 button.onclick=async()=>{
  button.disabled=true;
  const status=document.querySelector('[role=status]');
  status.textContent='Finishing sign-in…';
  try{
   if(location.hash)throw new Error();
   const response=await fetch(location.pathname+location.search,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(${binding}),redirect:'error'
   });
   if(!response.ok)throw new Error();
   const {token,user}=await response.json();
   location.replace('#'+new URLSearchParams({token,user}));
   status.textContent='You can close this tab.';
   setTimeout(()=>history.replaceState(null,'',location.pathname+location.search),5000);
  }catch{
   status.textContent='Could not complete sign-in. Close this tab and try again.';
  }
 };
 </script></html>`,{headers:{
  'Content-Type':'text/html; charset=utf-8',
  'Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`
 }});
};

export const POST:RequestHandler=async event=>{
 const {root,user,organizationId}=await authorize(event);
 const binding=await event.request.json().catch(()=>null);
 if(binding?.userId!==String(user._id)||binding?.organizationId!==organizationId)error(409,'The signed-in account changed. Start again.');
 try{return json(await issueDevice(root,user,organizationId));}
 catch(cause){if(cause instanceof Problem)error(cause.status,cause.message);throw cause;}
};
