import {Problem} from './policy.js';
export function requestGate(request:Request,portal:string,extensions:string[]) {
 const origin=request.headers.get('origin');const bearer=request.headers.has('authorization');
 // A configured identity hint routes privileged extension fetches that omit Origin.
 // It is NOT authentication: callers still need a scoped bearer or one-use pairing secret.
 // Returning an extension identity also prevents any cookie-session fallback.
 const hint=request.headers.get('x-fieldnote-extension');
 if(!origin&&hint){
  if(!extensions.includes(hint))throw new Problem(403,'Extension identity is not configured');
  if(!bearer&&!(request.method==='POST'&&new URL(request.url).pathname==='/api/pair/exchange'))throw new Problem(403,'Extension bearer required');
  return hint;
 }
 if(origin?.startsWith('chrome-extension://')) {if(!extensions.includes(origin))throw new Problem(403,'Extension origin is not configured');return origin;}
 if(bearer)throw new Problem(403,'Bearer access requires an explicitly allowed extension origin');
 if(!['GET','HEAD'].includes(request.method)&&origin!==portal)throw new Problem(403,'Same-origin request required');
 if(origin&&origin!==portal)throw new Problem(403,'Origin not allowed');return null;
}
