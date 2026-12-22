import {render} from 'svelte/server';
import theme from '#lib/theme.css?raw';
import marketing from '#lib/marketing.css?raw';
import rubik from '@fontsource-variable/rubik/files/rubik-latin-wght-normal.woff2?inline';
import Connect from './Connect.svelte';
import styles from './connect.css?raw';
import { mediaType } from '#lib/server/media-type.ts';
import {randomBytes} from 'node:crypto';
import {error,json,redirect} from '@sveltejs/kit';
import {isBrowserCallback,sessionDestination} from '#lib/app/api.ts';
import {getStore} from '#lib/server/db.ts';
import {extensionEnabled,issueDevice} from '#lib/server/extension-api.ts';
import {readJsonObject} from '#lib/server/public-api.ts';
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
 if(!await root.organizations.hasAccess(identity.active.id)){
  if(request.method==='POST')error(402,'An active subscription is required.');
  redirect(303,'/billing?next='+encodeURIComponent(next));
 }
 return {root,user:identity.user,organizationId:identity.active.id,workspace:identity.active.name};
}

// A navigation or prefetch alone never creates a credential. Keep the handoff
// document isolated from the app shell, analytics, and third-party resources.
export const GET:RequestHandler=async event=>{
 const {user,organizationId,workspace}=await authorize(event);
 const {body}=render(Connect,{props:{workspace}});
 // Keep the address out of HTML email rewriting and insert it only as text.
 const email=JSON.stringify(user.email).replaceAll('<','\\u003c').replaceAll('@','\\u0040');
 const binding=JSON.stringify({userId:String(user._id),organizationId});
 const nonce=randomBytes(18).toString('base64');
 return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
 <meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Connect Chrome · pindrop</title>
 <script nonce="${nonce}">
 try{
  const theme=localStorage.getItem('fieldnotes-theme');
  if(theme==='light'||theme==='dark')document.documentElement.dataset.theme=theme;
 }catch{}
 </script>
 <style nonce="${nonce}">
 @font-face{font-family:'Rubik Variable';font-weight:300 900;font-display:swap;src:url("${rubik}") format('woff2')}
 ${theme}
 ${marketing}
 ${styles}
 </style>
 <body class="marketing">
 ${body}
 <script nonce="${nonce}">
 document.getElementById('account').textContent=${email};
 const button=document.querySelector('button');
 button.onclick=async()=>{
  button.disabled=true;
  const status=document.querySelector('[role=status]');
  button.textContent='Connecting…';
  status.textContent='Finishing sign-in…';
  try{
   if(location.hash)throw new Error();
   const response=await fetch(location.pathname+location.search,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(${binding}),redirect:'error'
   });
   if(!response.ok)throw new Error();
   const {token,user}=await response.json();
   const finish=()=>{
    if(!location.hash)return;
    history.replaceState(null,'',location.pathname+location.search);
    removeEventListener('pagehide',finish);
    removeEventListener('beforeunload',finish);
    button.textContent='Extension connected';
    status.textContent='You can close this tab.';
   };
   status.textContent='Finishing handoff…';
   addEventListener('pagehide',finish);
   addEventListener('beforeunload',finish);
   location.replace('#'+new URLSearchParams({token,user}));
   setTimeout(finish,1500);
  }catch{
   button.textContent='Connection failed';
   status.className='error';
   status.textContent='Could not complete sign-in. Close this tab and try again.';
  }
 };
 </script></body></html>`,{headers:{
  'Content-Type':'text/html; charset=utf-8',
  'Content-Security-Policy':`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; font-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`
 }});
};

export const POST:RequestHandler=async event=>{
 const {root,user,organizationId}=await authorize(event);
 try{
  const binding=await readJsonObject(event.request,4096);
  if(binding.userId!==String(user._id)||binding.organizationId!==organizationId)error(409,'The signed-in account changed. Start again.');
  return json(await issueDevice(root,user,organizationId));
 }catch(cause){
  if(!(cause instanceof Problem))throw cause;
  if(cause.status===413)event.setHeaders({Connection:'close'});
  error(cause.status,cause.message);
 }
};
