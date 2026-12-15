import {Problem} from './policy.js';
import {hash,secret,type Store,type User} from './store.js';
import {sessionExpiry} from '../session-duration.js';

const extensionIdPattern=/^[a-p]{32}$/;

function privateDevExtension(){
 return process.env.NODE_ENV==='development'&&process.env.PRIVATE_DEV_SETUP==='true'&&
  (process.env.APP_ENV?.trim()||'development')==='development';
}

export function configuredExtensionIds(raw=process.env.CHROME_EXTENSION_IDS||''){
 return [...new Set(raw.split(',').map(id=>id.trim().toLowerCase()).filter(id=>extensionIdPattern.test(id)))];
}

export function extensionEnabled(){
 return privateDevExtension()||configuredExtensionIds().length>0;
}

export function allowedExtensionOrigins(bundledOrigin:string){
 const origins=configuredExtensionIds().map(id=>'chrome-extension://'+id);
 if(privateDevExtension()&&!origins.includes(bundledOrigin))origins.push(bundledOrigin);
 return origins;
}

export function primaryExtensionId(bundledOrigin:string){
 return configuredExtensionIds()[0]||(privateDevExtension()?new URL(bundledOrigin).hostname:undefined);
}

// Device credentials must never reach session, organization or key management routes.
export function allowDeviceRoute(method:string,path:string) {
 if(path==='me' && ['GET','PATCH'].includes(method))return;
 if(['projects','reports'].includes(path) && ['GET','POST'].includes(method))return;
 if(/^reports\/[a-f0-9]{24}$/.test(path) && ['GET','PATCH'].includes(method))return;
 if(/^reports\/[a-f0-9]{24}\/(comments|mentions|screenshot)$/.test(path) && method==='POST')return;
 throw new Problem(403,'Portal session required');
}

// These credentials have their own lifetime and cannot be used as portal sessions.
export async function issueDevice(root:Store,user:User,organizationId:string){
 await root.rate('browser-login:'+user._id,10,15*60e3);
 const token=secret();
 const sessionDays=await root.organizations.sessionDays(organizationId);
 await root.db.collection('devices').insertOne({
  kind:'browser',hash:hash(token),organizationId,userId:user._id,email:user.email,
  createdAt:new Date(),expiresAt:sessionExpiry(sessionDays)
 });
 return {token,user:String(user._id)};
}

function deviceFilter(request:Request){
 const bearer=request.headers.get('authorization')||'';
 if(!/^Bearer [A-Za-z0-9_-]{43}$/.test(bearer))throw new Problem(401,'Device authentication required');
 return {kind:'browser',hash:hash(bearer.slice(7))};
}

export async function revokeDevice(root:Store,request:Request){
 await root.db.collection('devices').deleteOne(deviceFilter(request));
}

export async function deviceIdentity(root:Store,request:Request) {
 const device=await root.db.collection('devices').findOne({...deviceFilter(request),$or:[{expiresAt:null},{expiresAt:{$gt:new Date()}}]});
 if(!device)return null;
 const active=(await root.organizations.list(device.email)).find(team=>!team.pending&&team.id===device.organizationId);
 if(!active)return null;
 const account=await root.db.collection<User>('users').findOne({_id:device.userId,email:device.email,guest:{$ne:true},mergedInto:{$exists:false}});
 return account?{user:{...account,role:active.role},active,invitations:[]}:null;
}
