import type {RequestHandler} from './$types';
import {json} from '@sveltejs/kit';
import {DEFAULT_BRANDING} from '#lib/branding.ts';
import {getStore} from '#lib/server/db.ts';
import {Problem} from '#lib/server/policy.ts';
import {oid} from '#lib/server/store.ts';
import {streamUploadContent} from '#lib/server/uploads.ts';
import {
 defaultErrorCode,
 authenticateApiRequest,
 readJsonObject,
 openApiSpec,
 publicApiHeaders,
 requireScope,
 serializeApiKeySummary,
 serializeComment,
 serializeIssue,
 serializeIssueVideo,
 serializeProject
} from '#lib/server/public-api.ts';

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
   const appName=DEFAULT_BRANDING.appName;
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
     setApproval:'POST /api/v1/issues/:id/approval',
     addComment:'POST /api/v1/issues/:id/comments',
     screenshot:'GET /api/v1/issues/:id/screenshot',
     uploadVideo:'POST /api/v1/videos',
     attachVideo:'POST /api/v1/issues/:id/videos',
     video:'GET /api/v1/issues/:id/videos/:fileId'
    }
   });
  }
  if(path==='openapi.json'&&method==='GET'){
   return reply(openApiSpec(portal));
  }

  const root=await getStore();
  const {apiKey,user,store}=await authenticateApiRequest(root,request,()=>event.getClientAddress());
  const canRead=apiKey.scopes.includes('issues:read');
  const body=['POST','PATCH'].includes(method)?await readJsonObject(request):{};

  if(path==='me'&&method==='GET')return reply({key:serializeApiKeySummary(apiKey)});

  if(path==='projects'&&method==='GET'){
   requireScope(apiKey,'issues:read');
   const projects=await store.externalProjects(apiKey);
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
    let issue:Record<string,unknown>;
    if(!created&&!canRead){
     issue={id:String(report._id)};
    }else{
     const serialized=serializeIssue(report,portal);
     issue=canRead?serialized:{
      ...serialized,
      videos:serialized.videos.map(({fileId,caption})=>({fileId,caption}))
     };
    }
    return reply({created,issue},created?201:200);
   }
  }

  const issueVideoMatch=/^issues\/([a-f0-9]{24})\/videos\/([a-f0-9]{24})$/.exec(path);
  if(issueVideoMatch&&(method==='GET'||method==='HEAD')){
   const [,id,fileId]=issueVideoMatch;
   requireScope(apiKey,'issues:read');
   const report=await store.externalIssue(apiKey,id);
   const attached=(report.videos||[]).find((v:{fileId?:string})=>v?.fileId===fileId);
   if(!attached)throw new Problem(404,'Video not found','NOT_FOUND');
   const file=await store.db.collection('uploads').findOne({...store.scope,projectId:report.projectId,_id:oid(fileId)});
   if(!file)throw new Problem(404,'Video not found','NOT_FOUND');
   return await streamUploadContent(request,store,file,attached.name,headers);
  }

  const issueMatch=/^issues\/([a-f0-9]{24})(?:\/(comments|screenshot|approval|videos))?$/.exec(path);
  if(issueMatch){
   const [,id,sub]=issueMatch;
   if(method==='GET'&&!sub){
    requireScope(apiKey,'issues:read');
    const report=await store.externalIssue(apiKey,id);
    const {comments,...pagination}=await store.reportComments(id,Number(url.searchParams.get('commentOffset')||0));
    return reply({issue:serializeIssue(report,portal),...pagination,comments:comments.map(serializeComment)});
   }
   if(method==='GET'&&sub==='screenshot'){
    requireScope(apiKey,'issues:read');
    await store.externalIssue(apiKey,id);
    const shot=await store.screenshot(id);
    if(!shot)throw new Problem(404,'No screenshot','NOT_FOUND');
    return new Response(new Uint8Array(shot.bytes),{headers:{...headers,'Content-Type':'image/png','Content-Disposition':'inline',
     'Content-Security-Policy':"default-src 'none'; sandbox",'X-Robots-Tag':'noindex, nofollow'}});
   }
   if(method==='PATCH'&&!sub){
    requireScope(apiKey,'issues:write');
    const updated=await store.updateExternalIssue(apiKey,user,id,body);
    return reply({issue:canRead?serializeIssue(updated,portal):{id}});
   }
   if(method==='POST'&&sub==='approval'){
    requireScope(apiKey,'issues:write');
    const updated=await store.setExternalApproval(apiKey,user,id,body.approved);
    return reply({issue:canRead?serializeIssue(updated,portal):{id}});
   }
   if(method==='POST'&&sub==='comments'){
    requireScope(apiKey,'issues:write');
    const comment=await store.addExternalComment(apiKey,user,id,body);
    return reply({comment:canRead?serializeComment(comment):{id:String(comment._id),issueId:id}},201);
   }
   if(method==='POST'&&sub==='videos'){
    requireScope(apiKey,'issues:write');
    const idempotencyKey=request.headers.get('idempotency-key')?.trim()||undefined;
    const saved=await store.attachExternalVideo(apiKey,user,id,{
     fileId:body.fileId,
     caption:body.caption,
     externalId:body.externalId||idempotencyKey
    });
    return reply(
     canRead
      ?{created:saved.created,video:serializeIssueVideo(saved.video,id,portal)}
      :{created:saved.created,issueId:id,...(saved.created?{fileId:saved.video.fileId}:{})},
     saved.created?201:200
    );
   }
  }

  throw new Problem(404,'Endpoint not found','NOT_FOUND');
 }catch(error){
  const known=error instanceof Problem;
  if(!known)console.error('Public API failure',request.method,error instanceof Error?error.name:'unknown');
  const status=known?error.status:503;
  return json({
   error:known?error.message:'Service unavailable; check private server configuration',
   code:known?(error.code||defaultErrorCode(status)):'SERVICE_UNAVAILABLE'
  },{status,headers:status===413?{...headers,Connection:'close'}:headers});
 }
};

export const GET=handler;
export const HEAD=handler;
export const POST=handler;
export const PATCH=handler;
export const OPTIONS=handler;
export const fallback:RequestHandler=()=>json({error:'Method not allowed',code:'METHOD_NOT_ALLOWED'},{
 status:405,headers:{...publicApiHeaders,Allow:'GET, HEAD, POST, PATCH, OPTIONS'}
});
