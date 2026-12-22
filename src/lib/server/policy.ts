import { MAX_SYNC_ENTRIES, SHA256_RE, normalizeRelativePath, type FilePin, type ProjectFileMeta, type SyncFileEntry } from '../file-feedback.js';

export function allowedEmail(email: string, domains: string) {
 let value:string;try{value=normalizeEmail(email);}catch{return false;}
 return domains.split(',').map(x=>x.trim().toLowerCase()).filter(Boolean).includes(value.split('@')[1]);
}
export function tokenIsLive(token: {expiresAt:Date}, now = Date.now()) { return token.expiresAt.getTime() > now; }
export class Problem extends Error { constructor(public status:number,message:string,public code?:string){super(message);} }
export function textInput(value:unknown,name:string,max=500, min=1):string {
 if(typeof value!=='string'||value.trim().length<min||value.length>max) throw new Problem(400,`Invalid ${name}`); return value.trim();
}
export function canonicalPage(value:unknown):string {
 const raw=textInput(value,'page URL',2048); let url:URL; try{url=new URL(raw);}catch{throw new Problem(400,'Invalid page URL');}
 if(!['http:','https:','file:'].includes(url.protocol)||url.username||url.password||url.hostname.includes('*'))throw new Problem(400,'Only HTTP(S) or file URLs allowed');
 url.hash=''; return url.href;
}
export function strictOrigin(value:unknown):string {
 const raw=textInput(value,'origin',2048); const url=new URL(canonicalPage(raw));
 if(!['http:','https:'].includes(url.protocol))throw new Problem(400,'Origins must use HTTP(S)');
 if(url.pathname!=='/'||url.search||new URL(raw).hash)throw new Problem(400,'Origin must not contain path, query or fragment'); return url.origin;
}
function pinDimensions({x,y,width,height}:any){
 if(width===undefined&&height===undefined)return {};
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0||width>1-x||height>1-y)throw new Problem(400,'Invalid selection bounds');
 return {width,height};
}
export function pinInput(value:any) {
 if(value==null)return null;
 const selector=textInput(value.selector,'selector',1000);
 if(typeof value.x!=='number'||typeof value.y!=='number'||!Number.isFinite(value.x)||!Number.isFinite(value.y)||value.x<0||value.x>1||value.y<0||value.y>1)throw new Problem(400,'Invalid pin offsets');
 return {selector,x:value.x,y:value.y,...pinDimensions(value),...(value.scrollContent===true&&value.width?{scrollContent:true}:{}),...(value.signature!==undefined?{signature:textInput(value.signature,'anchor signature',150)}:{})};
}
export function pdfPinInput(value:any){
 const point=screenshotPinInput(value);
 if(!Number.isSafeInteger(value.pageNumber)||value.pageNumber<1||value.pageNumber>100000)throw new Problem(400,'Invalid PDF page number');
 if(typeof value.documentId!=='string'||! /^[a-f0-9]{64}$/.test(value.documentId))throw new Problem(400,'Invalid PDF document identity');
 return {...point,pageNumber:value.pageNumber,documentId:value.documentId};
}
export function screenshotPinInput(value:any){
 if(!value||typeof value.x!=='number'||typeof value.y!=='number'||!Number.isFinite(value.x)||!Number.isFinite(value.y)||value.x<0||value.x>1||value.y<0||value.y>1)throw new Problem(400,'Invalid screenshot pin position');
 return {x:value.x,y:value.y,...pinDimensions(value)};
}
export function filePinInput(value:any):FilePin|null{
 if(value===undefined||value===null)return null;
 if(typeof value!=='object'||Array.isArray(value))throw new Problem(400,'Invalid file pin');
 const base=screenshotPinInput(value);
 const result:FilePin={...base};
 if(value.pageNumber!==undefined&&value.pageNumber!==null){
  if(!Number.isSafeInteger(value.pageNumber)||value.pageNumber<1||value.pageNumber>100000)throw new Problem(400,'Invalid page number');
  result.pageNumber=value.pageNumber;
 }
 if(value.timestamp!==undefined&&value.timestamp!==null){
  if(typeof value.timestamp!=='number'||!Number.isFinite(value.timestamp)||value.timestamp<0||value.timestamp>86400*7)throw new Problem(400,'Invalid timestamp');
  result.timestamp=value.timestamp;
 }
 return result;
}
export function fileMetaInput(value:unknown):ProjectFileMeta|undefined{
 if(value===undefined||value===null)return undefined;
 if(typeof value!=='object'||Array.isArray(value))throw new Problem(400,'Invalid file metadata');
 const input=value as Record<string,unknown>;
 const result:ProjectFileMeta={};
 if(input.width!==undefined&&input.width!==null){
  if(typeof input.width!=='number'||!Number.isInteger(input.width)||input.width<1||input.width>100000)throw new Problem(400,'Invalid image width');
  result.width=input.width;
 }
 if(input.height!==undefined&&input.height!==null){
  if(typeof input.height!=='number'||!Number.isInteger(input.height)||input.height<1||input.height>100000)throw new Problem(400,'Invalid image height');
  result.height=input.height;
 }
 if(input.pageCount!==undefined&&input.pageCount!==null){
  if(typeof input.pageCount!=='number'||!Number.isInteger(input.pageCount)||input.pageCount<1||input.pageCount>100000)throw new Problem(400,'Invalid page count');
  result.pageCount=input.pageCount;
 }
 if(input.duration!==undefined&&input.duration!==null){
  if(typeof input.duration!=='number'||!Number.isFinite(input.duration)||input.duration<0||input.duration>86400*7)throw new Problem(400,'Invalid duration');
  result.duration=input.duration;
 }
 return Object.keys(result).length?result:undefined;
}
export function fileSyncEntriesInput(value:unknown):SyncFileEntry[]{
 if(!Array.isArray(value))throw new Problem(400,'entries must be an array');
 if(value.length>MAX_SYNC_ENTRIES)throw new Problem(400,`A folder sync supports up to ${MAX_SYNC_ENTRIES} files`);
 const byPath=new Map<string,SyncFileEntry>();
 for(const raw of value){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Problem(400,'Invalid file entry');
  const item=raw as Record<string,unknown>;
  let relativePath:string;
  try{relativePath=normalizeRelativePath(item.relativePath);}
  catch(cause){throw new Problem(400,(cause as Error).message||'Invalid relative file path');}
  if(typeof item.fingerprint!=='string'||!SHA256_RE.test(item.fingerprint))throw new Problem(400,`Invalid fingerprint for ${relativePath}`);
  if(typeof item.size!=='number'||!Number.isSafeInteger(item.size)||item.size<0)throw new Problem(400,`Invalid size for ${relativePath}`);
  if(typeof item.lastModified!=='number'||!Number.isFinite(item.lastModified)||item.lastModified<0)throw new Problem(400,`Invalid lastModified for ${relativePath}`);
  const mimeType=typeof item.mimeType==='string'&&item.mimeType.trim()?textInput(item.mimeType,'MIME type',120):undefined;
  const meta=fileMetaInput(item.meta);
  byPath.set(relativePath,{relativePath,mimeType,size:item.size,lastModified:Math.trunc(item.lastModified),fingerprint:item.fingerprint,...(meta?{meta}:{})});
 }
 return [...byPath.values()];
}
export function requireAdmin(user:{role:string}) {if(user.role!=='admin')throw new Problem(403,'Admin role required');}
export const statuses=['open','in_progress','changes_required','resolved'] as const;
export type IssueStatus=(typeof statuses)[number];
export function isStatus(value:unknown):value is IssueStatus{return typeof value==='string'&&(statuses as readonly string[]).includes(value);}
export type FeedbackView={projectId:string;status:string;assigneeId:string;q:string};
export function feedbackViewInput(value:unknown):FeedbackView|null{
 if(value===undefined||value===null)return null;
 if(typeof value!=='object'||Array.isArray(value))throw new Problem(400,'Invalid feedback view');
 const input=value as Record<string,unknown>;
 const optionalField=(raw:unknown,name:string,max:number)=>{
  if(raw===undefined||raw===null||raw==='')return '';
  if(typeof raw!=='string')throw new Problem(400,`Invalid ${name}`);
  return raw.trim()?textInput(raw,name,max):'';
 };
 const projectId=optionalField(input.projectId,'projectId',100);
 const assigneeId=optionalField(input.assigneeId,'assigneeId',100);
 const q=optionalField(input.q,'search',200);
 const rawStatus=optionalField(input.status,'status',32);
 let status='';
 if(rawStatus&&rawStatus!=='unresolved'){
  if(rawStatus!=='all'&&!isStatus(rawStatus))throw new Problem(400,'Invalid status');
  status=rawStatus;
 }
 if(!projectId&&!status&&!assigneeId&&!q)return null;
 return {projectId,status,assigneeId,q};
}
export const apiKeyScopes=['issues:read','issues:write'] as const;
export type ApiKeyScope=(typeof apiKeyScopes)[number];
export function apiKeyScopesInput(value:unknown):ApiKeyScope[]{
 if(value===undefined)return ['issues:write','issues:read'];
 if(!Array.isArray(value)||value.length<1||value.length>apiKeyScopes.length)throw new Problem(400,'Choose at least one API key permission');
 const normalized=[...new Set(value)];
 if(normalized.some(scope=>typeof scope!=='string'||!apiKeyScopes.includes(scope as ApiKeyScope)))throw new Problem(400,'Invalid API key permission');
 return normalized as ApiKeyScope[];
}
export function apiKeyExpiry(days:unknown,now=Date.now()):Date|null{
 if(days===undefined||days===null||days===''||days===0)return null;
 const numeric=typeof days==='string'&&/^\d+$/.test(days)?Number(days):days;
 if(typeof numeric!=='number'||!Number.isSafeInteger(numeric)||numeric<1||numeric>3650)throw new Problem(400,'Expiration must be empty (never) or between 1 and 3650 days');
 return new Date(now+numeric*86400e3);
}
export function optionalExternalUrl(value:unknown):string|undefined{
 if(value===undefined||value===null||value==='')return undefined;
 const raw=textInput(value,'external URL',2048);let url:URL;
 try{url=new URL(raw);}catch{throw new Problem(400,'Invalid external URL');}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.hostname.includes('*'))throw new Problem(400,'External URL must use HTTP(S)');
 return url.href;
}
export function metadataInput(value:unknown):Record<string,string|number|boolean>|undefined{
 if(value===undefined||value===null)return undefined;
 if(typeof value!=='object'||Array.isArray(value))throw new Problem(400,'Metadata must be a JSON object');
 const entries=Object.entries(value as Record<string,unknown>);
 if(entries.length>20)throw new Problem(400,'Metadata supports up to 20 fields');
 const seen=new Set<string>();
 const result:Record<string,string|number|boolean>={};
 for(const [rawKey,rawVal] of entries){
  const key=rawKey.trim();
  if(!/^[A-Za-z0-9_.:-]{1,64}$/.test(key))throw new Problem(400,`Invalid metadata key "${rawKey}"`);
  if(['__proto__','constructor','prototype'].includes(key)||seen.has(key))throw new Problem(400,'Reserved or duplicate metadata key');
  seen.add(key);
  if(rawVal===undefined||rawVal===null)continue;
  if(typeof rawVal==='string'){if(rawVal.length>500)throw new Problem(400,`Metadata value for "${key}" is too long (500 chars max)`);result[key]=rawVal.trim();}
  else if(typeof rawVal==='number'){if(!Number.isFinite(rawVal))throw new Problem(400,`Metadata value for "${key}" must be a finite number`);result[key]=rawVal;}
  else if(typeof rawVal==='boolean'){result[key]=rawVal;}
  else throw new Problem(400,`Metadata value for "${key}" must be a string, number, or boolean`);
 }
 return Object.keys(result).length?result:undefined;
}
export function searchPattern(query:string,name='search'){
 const value=textInput(query,name,200,0);
 if(value.includes('\0'))throw new Problem(400,'Invalid '+name);
 return value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
}
export function reportFilter(params:URLSearchParams) {
 const result:Record<string,unknown>={};
 for(const key of ['projectId','environment','source','externalId'])if(params.get(key))result[key]=textInput(params.get(key),key,key==='externalId'?200:100);
 const rawAssignees=[...params.getAll('assigneeId'),...params.getAll('assigneeIds').flatMap(v=>v.split(','))].map(v=>v.trim()).filter(Boolean);
 if(rawAssignees.length){
  const ids=[...new Set(rawAssignees.map(v=>textInput(v,'assigneeId',100)))];
  if(ids.length>20)throw new Problem(400,'Filter by up to 20 assignees');
  result.$or=ids.length===1?[{assigneeIds:ids[0]},{assigneeId:ids[0]}]:[{assigneeIds:{$in:ids}},{assigneeId:{$in:ids}}];
 }
 const status=params.get('status');
 if(status&&status!=='all'){
  if(status==='unresolved')result.status={$ne:'resolved'};
  else{if(!isStatus(status))throw new Problem(400,'Invalid status');result.status=status;}
 }
 if(params.get('page'))result.page=canonicalPage(params.get('page'));
 if(params.get('origin')){const origin=strictOrigin(params.get('origin'));result.$and=[{page:{$regex:'^'+origin.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'/'}}];}
 if(params.get('fileId')){
  const fileId=textInput(params.get('fileId'),'fileId',24);
  if(!/^[a-f0-9]{24}$/.test(fileId))throw new Problem(400,'Invalid fileId');
  result['fileFeedback.fileId']=fileId;
 }
 const query=params.get('q')?.trim();
 if(query)result.title={$regex:searchPattern(query),$options:'i'};
 return result;
}

export function normalizeEmail(value:unknown) {
 if(typeof value!=='string'||value.length>254||/[\x00-\x1f\x7f]/.test(value))throw new Problem(400,'Invalid email');
 const email=value.trim().toLowerCase();
 if(!/^[^\s@<> ,;:]+@[^\s@<> ,;:]+\.[^\s@<> ,;:]+$/.test(email))throw new Problem(400,'Invalid email');
 return email;
}

// Review links supply an editable hint, never proof of identity.
export function reviewEmailHint(url:URL):string {
 let email:string|null=null;
 // Preserve unencoded '+' in email aliases (e.g. ?email=name+tag@example.com)
 // instead of letting URLSearchParams turn '+' into a space.
 for(const part of url.search.slice(1).split('&')){
  if(!part)continue;
  const eq=part.indexOf('=');
  const rawKey=eq===-1?part:part.slice(0,eq);
  try{if(decodeURIComponent(rawKey)!=='email')continue;}catch{continue;}
  try{email=decodeURIComponent(eq===-1?'':part.slice(eq+1));}catch{return '';}
  break;
 }
 if(!email)return '';
 try{return normalizeEmail(email);}catch{return '';}
}

export function visitorEnvironment(value:unknown):string {
 if(value===undefined||value===null)return 'production';
 if(typeof value!=='string')throw new Problem(400,'Invalid environment');
 const trimmed=value.trim();
 if(!trimmed)return 'production';
 if(value.length>80||/[\x00-\x1f\x7f]/.test(trimmed)||trimmed.toLowerCase()==='review')throw new Problem(400,'Invalid environment');
 return trimmed;
}
