import {error,redirect} from '@sveltejs/kit';
export async function loadApi(fetcher:typeof fetch,path:string,url:URL){
 const response=await fetcher('/api/'+path);
 if(response.status===401)redirect(303,'/login?next='+encodeURIComponent(url.pathname+url.search));
 const data=await response.json();
 if(!response.ok)error(response.status,data.error||'Request failed');
 return data;
}
export async function api(path:string,method='GET',body?:unknown){
 const response=await fetch('/api/'+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 const data=await response.json();if(!response.ok)throw new Error(data.error||'Request failed');return data;
}
export function inboxUrl(id='',search=''){
 return '/inbox'+(id?'/'+encodeURIComponent(id):'')+(search?(search.startsWith('?')?search:'?'+search):'');
}
export function loginDestination(raw:string|null){
 if(!raw)return '/inbox';
 // Only dashboard routes may be used as post-login destinations.
 try{const url=new URL(raw,'https://fieldnotes.invalid');if(url.origin!=='https://fieldnotes.invalid'||!/^\/(inbox(?:\/[^/]+)?|notifications|users\/[a-f0-9]{24}|projects|devices|api-access|settings(?:\/(?:profile|appearance|account|white-labeling|api-access|devices|invitations))?)$/.test(url.pathname))return '/inbox';return url.pathname+url.search;}catch{return '/inbox';}
}
