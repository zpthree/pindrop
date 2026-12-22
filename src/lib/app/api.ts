import { clearLocalFileData } from '../files/handles-db.js';
import {error,redirect} from '@sveltejs/kit';
// Use one channel per tab. The browser delivers changes to other tabs only.
export const sessionChanges = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
 ? new BroadcastChannel('field-notes-session') : null;

export async function responseData(response: Response) {
 try {
  const data = await response.json();
  if (data && typeof data === 'object') return data;
 } catch { /* Proxies and origin checks can return HTML or text. */ }
 const message = response.status === 413 ? 'The request is too large.' :
  response.status === 403 ? 'Access denied. Refresh the page and try again.' :
  'Unexpected server response (' + response.status + '). Please try again.';
 if (response.ok) throw new Error(message);
 return { error: message };
}

export async function loadApi(fetcher:typeof fetch,path:string,url:URL){
 const response=await fetcher('/api/'+path);
 if(response.status===401)redirect(303,'/login?next='+encodeURIComponent(url.pathname+url.search));
 const data=await responseData(response);
 if(response.status===402&&data.code==='SUBSCRIPTION_REQUIRED')redirect(303,'/billing?next='+encodeURIComponent(url.pathname+url.search));
 if(data.code==='ORGANIZATION_REQUIRED')redirect(303,'/organizations?next='+encodeURIComponent(url.pathname+url.search));
 if(!response.ok)error(response.status,data.error||'Request failed');
 return data;
}
// The workspace directory includes only the first 500 visitor contacts.
export async function withPeople(fetcher:typeof fetch,url:URL,users:Record<string,any>[],ids:(string|undefined)[]){
 const known=new Set(users.map(user=>user._id));
 const missing=[...new Set(ids)].filter((id):id is string=>!!id && /^[a-f0-9]{24}$/.test(id) && !known.has(id));
 if(!missing.length)return users;
 const batches=[];
 for(let i=0;i<missing.length;i+=50){
  const params=new URLSearchParams(missing.slice(i,i+50).map(id=>['id',id]));
  batches.push(loadApi(fetcher,'users?'+params,url));
 }
 return [...users,...(await Promise.all(batches)).flat()];
}
export async function api(path:string,method='GET',body?:unknown){
 const response=await fetch('/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 const data=await responseData(response);if(!response.ok)throw new Error(data.error||'Request failed');
 // Refresh other tabs after login, logout or organization setup.
 if(method==='POST'&&/^(auth\/(code|consume|logout)|organizations(\/[a-f0-9]{24}\/accept)?)$/.test(path)){
  sessionChanges?.postMessage('changed');
 }
 return data;
}
export async function signOut() {
 await api('auth/logout', 'POST', {});
 await clearLocalFileData();
 location.replace('/login');
}
export async function updateImage(path: string, label: string, file: File | null) {
 const response = await fetch('/api/' + path, file ? {
  method: 'POST',
  headers: { 'Content-Type': file.type || 'application/octet-stream' },
  body: file
 } : { method: 'DELETE' });
 const result = await responseData(response);
 if (!response.ok) throw new Error(result.error || `Could not ${file ? 'upload' : 'remove'} ${label}.`);
}

export function requestedPage(url: URL) {
 const page = Number(url.searchParams.get('page') || 1);
 return Number.isSafeInteger(page) && page > 0 && Number.isSafeInteger(page * 50) ? page : 1;
}

export function checkLastPage(url: URL, page: number, total: number, limit: number) {
 const last = Math.max(1, Math.ceil(total / limit));
 if (page <= last) return;
 const search = new URLSearchParams(url.search);
 if (last === 1) search.delete('page');
 else search.set('page', String(last));
 redirect(303, url.pathname + (search.size ? '?' + search : ''));
}

export function threadSearch(search:string,offset=0) {
 const params=new URLSearchParams(search);
 params.delete('comment');
 if(offset>0)params.set('commentOffset',String(offset));else params.delete('commentOffset');
 return params.toString();
}

export function inboxUrl(id='',search=''){
 return '/inbox'+(id?'/'+encodeURIComponent(id):'')+(search?(search.startsWith('?')?search:'?'+search):'');
}
export function isBrowserCallback(raw:string|null):raw is `/auth/extension-callback?state=${string}` {
 return !!raw&&/^\/auth\/extension-callback\?state=[a-f0-9]{64}$/.test(raw);
}
export function loginDestination(raw:string|null){
 if(!raw)return '/inbox';
 if(isBrowserCallback(raw))return raw;
 // Allow only dashboard routes and the local MCP consent screen after sign-in.
 try{const url=new URL(raw,'https://fieldnotes.invalid');if(url.origin!=='https://fieldnotes.invalid'||!/^\/(inbox(?:\/[^/]+)?|proofs(?:\/[a-f0-9]{24})?|folders(?:\/view\/[a-f0-9]{24})?|files\/[a-f0-9]{24}|oauth\/authorize|organizations|billing|notifications|users\/[a-f0-9]{24}|projects|api-access|settings(?:\/(?:profile|appearance|account|email-notifications|organization(?:\/members)?|white-labeling|api-access|mcp-access|reviews|access-requests))?)$/.test(url.pathname))return '/inbox';return url.pathname+url.search;}catch{return '/inbox';}
}

export function billingDestination(raw: string | null) {
 const next = loginDestination(raw);
 return /^\/(billing|organizations)(?:[/?#]|$)/.test(next) ? '/inbox' : next;
}

export function sessionDestination(raw: string | null, needsOrganization: boolean) {
 const next = loginDestination(raw);
 if (!needsOrganization || next.startsWith('/organizations')) return next;
 if (!raw) return '/organizations';
 return '/organizations?next=' + encodeURIComponent(next);
}
