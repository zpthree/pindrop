import type {RequestHandler} from './$types';
import {json} from '@sveltejs/kit';
import {getStore} from '$lib/server/db';
import {Problem} from '$lib/server/policy';
import {oid} from '$lib/server/store';
import {
 defaultErrorCode,
 extractApiKey,
 openApiSpec,
 publicApiHeaders,
 requireScope,
 serializeApiKeySummary,
 serializeComment,
 serializeIssue,
 serializeProject
} from '$lib/server/public-api';

async function readJsonObject(request:Request):Promise<Record<string,any>>{
 if(!request.headers.get('content-type')?.startsWith('application/json'))throw new Problem(415,'Content-Type: application/json required','UNSUPPORTED_MEDIA_TYPE');
 const reader=request.body?.getReader();
 let total=0;
 const chunks:Uint8Array[]=[];
 if(reader){
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   total+=value.length;
   if(total>2900000){await reader.cancel();throw new Problem(413,'Payload too large (2.9 MB max)','PAYLOAD_TOO_LARGE');}
   chunks.push(value);
  }
 }
 let body:unknown;
 try{body=JSON.parse(Buffer.concat(chunks).toString()||'{}');}
 catch{throw new Problem(400,'Invalid JSON body','INVALID_JSON');}
 if(!body||typeof body!=='object'||Array.isArray(body))throw new Problem(400,'JSON object required','INVALID_JSON');
 return body as Record<string,any>;
}

const handler:RequestHandler=async(event)=>{
 const {request,params,url}=event;
 const headers={...publicApiHeaders};
 const reply=(value:unknown,status=200)=>json(value,{status,headers});
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
 try{
  const portal=new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin;
  const path=(params.path||'').replace(/\/+$/,'');
  const method=request.method;

  if(path===''&&method==='GET'){
   let appName='Field Notes';
   try{appName=(await (await getStore()).getBranding()).appName;}catch{}
   return reply({
    name:`${appName} Issues API`,
    version:'v1',
    openapi:`${portal}/api/v1/openapi.json`,
    authentication:['Authorization: Bearer <api-key>','X-API-Key: <api-key>'],
    endpoints:{
     me:'GET /api/v1/me',
     projects:'GET /api/v1/projects',
     listIssues:'GET /api/v1/issues',
     createIssue:'POST /api/v1/issues',
     getIssue:'GET /api/v1/issues/:id',
     updateIssue:'PATCH /api/v1/issues/:id',
     addComment:'POST /api/v1/issues/:id/comments',
     screenshot:'GET /api/v1/issues/:id/screenshot'
    }
   });
  }
  if(path==='openapi.json'&&method==='GET'){
   let appName='Field Notes';
   try{appName=(await (await getStore()).getBranding()).appName;}catch{}
   return reply(openApiSpec(portal,appName));
  }

  const store=await getStore();
  // Never honor session cookies on /api/v1/* — API keys only.
  let rawKey:string|null=null;
  try{rawKey=extractApiKey(request);}
  catch(error){
   await store.rate(`api-auth-ip:${event.getClientAddress()}`,30,15*60e3);
   throw error;
  }
  if(!rawKey){
   await store.rate(`api-auth-ip:${event.getClientAddress()}`,30,15*60e3);
   throw new Problem(401,'API key required. Pass Authorization: Bearer <key> or X-API-Key: <key>.','UNAUTHORIZED');
  }
  const auth=await store.authenticateApiKey(rawKey);
  if(!auth){
   await store.rate(`api-auth-ip:${event.getClientAddress()}`,30,15*60e3);
   throw new Problem(401,'Invalid, expired, or revoked API key','UNAUTHORIZED');
  }
  const {apiKey,user}=auth;
  const canRead=apiKey.scopes.includes('issues:read');
  await store.rate(`api-key:${apiKey._id}`,120,60e3);

  const body=['POST','PATCH'].includes(method)?await readJsonObject(request):{};

  if(path==='me'&&method==='GET')return reply({key:serializeApiKeySummary(apiKey)});

  if(path==='projects'&&method==='GET'){
   requireScope(apiKey,'issues:read');
   const projects=apiKey.projectId
    ?await store.db.collection('projects').find({_id:oid(apiKey.projectId)}).toArray()
    :await store.db.collection('projects').find({}).sort({createdAt:-1}).limit(200).toArray();
   return reply({projects:projects.map(serializeProject)});
  }

  if(path==='issues'){
   if(method==='GET'){
    requireScope(apiKey,'issues:read');
    const result=await store.listExternalIssues(apiKey,url.searchParams);
    return reply({
     issues:result.reports.map(report=>serializeIssue(report,portal)),
     total:result.total,
     limit:result.limit,
     offset:result.offset
    });
   }
   if(method==='POST'){
    requireScope(apiKey,'issues:write');
    const idempotencyKey=request.headers.get('idempotency-key')?.trim()||undefined;
    const {report,created}=await store.createExternalIssue(apiKey,user,body,idempotencyKey);
    const issue=created||canRead?serializeIssue(report,portal):{id:String(report._id)};
    return reply({created,issue},created?201:200);
   }
  }

  const issueMatch=/^issues\/([a-f0-9]{24})(?:\/(comments|screenshot))?$/.exec(path);
  if(issueMatch){
   const [,id,sub]=issueMatch;
   if(method==='GET'&&!sub){
    requireScope(apiKey,'issues:read');
    const report=await store.report(id);
    if(apiKey.projectId&&report.projectId!==apiKey.projectId)throw new Problem(403,'API key is restricted to a different project','PROJECT_FORBIDDEN');
    const {comments,...pagination}=await store.reportComments(id,Number(url.searchParams.get('commentOffset')||0));
    return reply({issue:serializeIssue(report,portal),...pagination,comments:comments.map(serializeComment)});
   }
   if(method==='GET'&&sub==='screenshot'){
    requireScope(apiKey,'issues:read');
    const report=await store.report(id);
    if(apiKey.projectId&&report.projectId!==apiKey.projectId)throw new Problem(403,'API key is restricted to a different project','PROJECT_FORBIDDEN');
    const shot=await store.screenshot(id);
    if(!shot)throw new Problem(404,'No screenshot','NOT_FOUND');
    return new Response(new Uint8Array(shot.bytes),{headers:{...headers,'Content-Type':'image/png','Content-Disposition':'inline'}});
   }
   if(method==='PATCH'&&!sub){
    requireScope(apiKey,'issues:write');
    const updated=await store.updateExternalIssue(apiKey,user,id,body);
    return reply({issue:canRead?serializeIssue(updated,portal):{id}});
   }
   if(method==='POST'&&sub==='comments'){
    requireScope(apiKey,'issues:write');
    const comment=await store.addExternalComment(apiKey,user,id,body);
    return reply({comment:canRead?serializeComment(comment):{id:String(comment._id),issueId:id}},201);
   }
  }

  throw new Problem(404,'Endpoint not found','NOT_FOUND');
 }catch(error){
  const known=error instanceof Problem;
  const status=known?error.status:503;
  return json({
   error:known?error.message:'Service unavailable; check private server configuration',
   code:known?(error.code||defaultErrorCode(status)):'SERVICE_UNAVAILABLE'
  },{status,headers});
 }
};

export const GET=handler;
export const POST=handler;
export const PATCH=handler;
export const OPTIONS=handler;
