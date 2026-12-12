import {error,redirect} from '@sveltejs/kit';
// Use one channel per tab. The browser delivers changes to other tabs only.
export const sessionChanges = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
 ? new BroadcastChannel('field-notes-session') : null;

export async function loadApi(fetcher:typeof fetch,path:string,url:URL){
 const response=await fetcher('/api/'+path);
 if(response.status===401)redirect(303,'/login?next='+encodeURIComponent(url.pathname+url.search));
 const data=await response.json();
 if(data.code==='ORGANIZATION_REQUIRED')redirect(303,'/organizations?next='+encodeURIComponent(url.pathname+url.search));
 if(!response.ok)error(response.status,data.error||'Request failed');
 return data;
}
export async function api(path:string,method='GET',body?:unknown){
 const response=await fetch('/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 const data=await response.json();if(!response.ok)throw new Error(data.error||'Request failed');
 // Refresh other tabs after login, logout or organization setup.
 if(method==='POST'&&/^(auth\/(code|consume|logout)|organizations(\/[a-f0-9]{24}\/accept)?)$/.test(path)){
  sessionChanges?.postMessage('changed');
 }
 return data;
}
export async function updateImage(path: string, label: string, file: File | null) {
 const response = await fetch('/api/' + path, file ? {
  method: 'POST',
  headers: { 'Content-Type': file.type || 'application/octet-stream' },
  body: file
 } : { method: 'DELETE' });
 const result = await response.json();
 if (!response.ok) throw new Error(result.error || `Could not ${file ? 'upload' : 'remove'} ${label}.`);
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
 try{const url=new URL(raw,'https://fieldnotes.invalid');if(url.origin!=='https://fieldnotes.invalid'||!/^\/(inbox(?:\/[^/]+)?|oauth\/authorize|organizations|notifications|users\/[a-f0-9]{24}|projects|api-access|settings(?:\/(?:profile|appearance|account|organization(?:\/members)?|white-labeling|api-access|mcp-access|reviews))?)$/.test(url.pathname))return '/inbox';return url.pathname+url.search;}catch{return '/inbox';}
}

export function sessionDestination(raw: string | null, needsOrganization: boolean) {
 const next = loginDestination(raw);
 if (!needsOrganization || next.startsWith('/organizations')) return next;
 if (!raw) return '/organizations';
 return '/organizations?next=' + encodeURIComponent(next);
}
