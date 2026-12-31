import { mediaType } from './media-type.js';
import {DEFAULT_BRANDING} from '../branding.js';
import {normalizeCommentReactions} from '../reactions.js';
import {Problem,statuses,type ApiKeyScope} from './policy.js';
import type {ApiKey,Store} from './store.js';

export const publicApiHeaders:Record<string,string>={
 'Cache-Control':'no-store',
 'X-Content-Type-Options':'nosniff',
 'Referrer-Policy':'no-referrer',
 'Access-Control-Allow-Origin':'*',
 'Access-Control-Allow-Headers':'Authorization, Content-Type, X-API-Key, Idempotency-Key, Range',
 'Access-Control-Allow-Methods':'GET, HEAD, POST, PATCH, OPTIONS',
 'Access-Control-Expose-Headers':'Content-Range, Accept-Ranges, Content-Length, Content-Disposition'
};

export function extractApiKey(request:Request):string|null{
 const auth=request.headers.get('authorization')?.trim()||'';
 const headerKey=request.headers.get('x-api-key')?.trim()||'';
 let bearer='';
 if(auth){
  const match=/^Bearer\s+(\S+)$/i.exec(auth);
  if(!match)throw new Problem(401,'Authorization header must use Bearer <api-key>','INVALID_AUTH_HEADER');
  bearer=match[1];
 }
 if(bearer&&headerKey&&bearer!==headerKey)throw new Problem(400,'Conflicting Authorization and X-API-Key headers','CONFLICTING_AUTH');
 return bearer||headerKey||null;
}

export async function authenticateApiRequest(root:Store,request:Request,getClientAddress:()=>string,mcpResource?:string){
 // Both MCP and the Issues API require a key, even with a portal session.
 const ipKey='api-auth-ip:'+getClientAddress();
 await root.assertNotRateLimited(ipKey,30,15*60e3);
 let auth;
 try{
  const rawKey=extractApiKey(request);
  if(!rawKey)throw new Problem(401,'API key required. Pass Authorization: Bearer <key> or X-API-Key: <key>.','UNAUTHORIZED');
  auth=await root.authenticateApiKey(rawKey,mcpResource);
  if(!auth)throw new Problem(401,'Invalid, expired, or revoked API key','UNAUTHORIZED');
 }catch(error){
  if(error instanceof Problem&&[400,401,402].includes(error.status))await root.rate(ipKey,30,15*60e3);
  throw error;
 }
 const {apiKey,store}=auth;
 if(mcpResource)await store.rate(`mcp-key:${apiKey._id}`,300,60e3);
 else await store.rate(`api-key:${apiKey._id}`,120,60e3);
 return auth;
}

export async function readBoundedText(request:Request,maxBytes:number){
 const tooLarge=()=>new Problem(413,`Payload too large (${maxBytes} bytes max)`,'PAYLOAD_TOO_LARGE');
 const contentLength=Number(request.headers.get('content-length'));
 if(Number.isFinite(contentLength)&&contentLength>maxBytes)throw tooLarge();
 const reader=request.body?.getReader();
 let total=0;
 const chunks:Uint8Array[]=[];
 if(reader){
  try{
   while(true){
    const {done,value}=await reader.read();
    if(done)break;
    total+=value.length;
    if(total>maxBytes){
     await reader.cancel().catch(()=>{});
     break;
    }
    chunks.push(value);
   }
  }catch(error){
   if(typeof error==='object'&&error!==null&&'status' in error&&error.status===413)throw tooLarge();
   throw error;
  }finally{
   reader.releaseLock();
  }
  if(total>maxBytes)throw tooLarge();
 }
 return Buffer.concat(chunks).toString();
}

export async function readJsonObject(request:Request,maxBytes=2900000):Promise<Record<string,any>>{
 if(mediaType(request) !== 'application/json')throw new Problem(415,'Content-Type: application/json required','UNSUPPORTED_MEDIA_TYPE');
 const raw=await readBoundedText(request,maxBytes);
 let body:unknown;
 try{body=JSON.parse(raw||'{}');}
 catch{throw new Problem(400,'Invalid JSON body','INVALID_JSON');}
 if(!body||typeof body!=='object'||Array.isArray(body))throw new Problem(400,'JSON object required','INVALID_JSON');
 return body as Record<string,any>;
}

export function requireScope(apiKey:ApiKey,scope:ApiKeyScope){
 if(!apiKey.scopes.includes(scope))throw new Problem(403,`API key is missing required "${scope}" permission`,'INSUFFICIENT_SCOPE');
}

export function serializeProject(project:Record<string,any>){
 return {
  id:String(project._id),
  name:project.name as string,
  createdAt:project.createdAt
 };
}

export function serializeIssueVideo(video:Record<string,any>,issueId:string,portal:string){
 const fileId=String(video.fileId);
 return {
  fileId,
  name:String(video.name||'Video'),
  mimeType:String(video.mimeType||'video/webm'),
  size:typeof video.size==='number'?video.size:0,
  caption:typeof video.caption==='string'&&video.caption?video.caption:null,
  authorId:String(video.authorId||''),
  viewerUrl:`${portal}/files/${fileId}`,
  contentUrl:`${portal}/api/v1/issues/${issueId}/videos/${fileId}`,
  createdAt:video.createdAt
 };
}

export function serializeIssue(report:Record<string,any>,portal:string){
 const id=String(report._id);
 const assigneeIds:string[]=Array.isArray(report.assigneeIds)
  ?[...new Set(report.assigneeIds.filter((v:unknown):v is string=>typeof v==='string'&&v.length>0))]
  :(typeof report.assigneeId==='string'&&report.assigneeId?[report.assigneeId]:[]);
 const assigneeSet=new Set(assigneeIds);
 const requiredApproverIds:string[]=Array.isArray(report.requiredApproverIds)
  ?[...new Set(report.requiredApproverIds.filter((v:unknown):v is string=>typeof v==='string'&&assigneeSet.has(v)))]
  :[];
 const requiredSet=new Set(requiredApproverIds);
 const seenApprovals=new Set<string>();
 const approvals:Array<{userId:string;approvedAt:unknown}>=[];
 if(Array.isArray(report.approvals)){
  for(const entry of report.approvals){
   if(!entry||typeof entry.userId!=='string'||!requiredSet.has(entry.userId)||seenApprovals.has(entry.userId))continue;
   seenApprovals.add(entry.userId);
   approvals.push({userId:entry.userId,approvedAt:entry.approvedAt});
  }
 }
 const videos=Array.isArray(report.videos)
  ?report.videos.filter((v:unknown)=>v&&typeof (v as Record<string,unknown>).fileId==='string').map((v:Record<string,any>)=>serializeIssueVideo(v,id,portal))
  :[];
 return {
  id,
  projectId:report.projectId as string,
  feedbackNumber:report.feedbackNumber??null,
  title:report.title as string,
  description:(report.description??'') as string,
  status:report.status as string,
  dueDate:report.dueDate??null,
  environment:report.environment as string,
  page:report.page as string,
  url:`${portal}/issues/${id}`,
  reporterId:report.reporterId as string,
  assigneeId:assigneeIds[0]??null,
  assigneeIds,
  requiredApproverIds,
  approvals,
  source:report.source??null,
  externalId:report.externalId??null,
  externalUrl:report.externalUrl??null,
  metadata:report.metadata??null,
  pin:report.pin??null,
  pdfPin:report.pdfPin??null,
  screenshotPin:report.screenshotPin??null,
  viewport:report.viewport??null,
  hasScreenshot:Boolean(report.hasScreenshot),
  screenshotUrl:report.hasScreenshot?`${portal}/api/v1/issues/${id}/screenshot`:null,
  hasVideo:videos.length>0,
  videoCount:videos.length,
  videos,
  createdAt:report.createdAt,
  updatedAt:report.updatedAt
 };
}

export function commentReactionFields(comment:Record<string,any>){
 const reactions=normalizeCommentReactions(comment.reactions);
 return Object.keys(reactions).length?{reactions}:{};
}

export function serializeComment(comment:Record<string,any>){
 return {
  ...(comment._id?{id:String(comment._id)}:{}),
  issueId:comment.reportId as string,
  authorId:comment.authorId as string,
  apiSubmitted:!!comment.apiSubmitted,
  unverifiedAuthor:!!comment.unverifiedAuthor,
  body:comment.body as string,
  mentions:(comment.mentions||[]).map(({_id,username,firstName,lastName,guest}:Record<string,unknown>)=>
   ({_id,username,firstName,lastName,guest})),
  parentId:comment.parentId,replyToId:comment.replyToId,editedAt:comment.editedAt,
  ...commentReactionFields(comment),
  createdAt:comment.createdAt
 };
}

export function serializeApiKeySummary(apiKey:ApiKey){
 return {
  id:String(apiKey._id),
  name:apiKey.name,
  prefix:apiKey.prefix,
  projectId:apiKey.projectId,
  scopes:apiKey.scopes,
  expiresAt:apiKey.expiresAt,
  createdAt:apiKey.createdAt,
  lastUsedAt:apiKey.lastUsedAt
 };
}

export function defaultErrorCode(status:number):string{
 if(status===400)return 'BAD_REQUEST';
 if(status===401)return 'UNAUTHORIZED';
 if(status===403)return 'FORBIDDEN';
 if(status===404)return 'NOT_FOUND';
 if(status===409)return 'CONFLICT';
 if(status===413)return 'PAYLOAD_TOO_LARGE';
 if(status===415)return 'UNSUPPORTED_MEDIA_TYPE';
 if(status===429)return 'RATE_LIMITED';
 return 'INTERNAL_ERROR';
}

export function openApiSpec(portal:string,appName=DEFAULT_BRANDING.appName){
 const dueDate={type:['string','null'],format:'date'};
 return {
  openapi:'3.1.0',
  info:{
   title:`${appName} Issues API`,
   version:'1.0.0',
   description:`Create issues in your ${appName} portal, read issue status, and post updates using scoped API keys.`
  },
  servers:[{url:`${portal}/api/v1`}],
  security:[{BearerAuth:[]},{ApiKeyHeader:[]}],
  components:{
   securitySchemes:{
    BearerAuth:{type:'http',scheme:'bearer',bearerFormat:'fnk_<token>',description:'Pass your API key as Authorization: Bearer fnk_...'},
    ApiKeyHeader:{type:'apiKey',in:'header',name:'X-API-Key',description:'Pass your API key in the X-API-Key header.'}
   },
   schemas:{
    Error:{
     type:'object',
     required:['error','code'],
     properties:{
      error:{type:'string'},
      code:{type:'string'}
     }
    },
    Project:{
     type:'object',
     required:['id','name','createdAt'],
     properties:{
      id:{type:'string'},
      name:{type:'string'},
      createdAt:{type:'string',format:'date-time'}
     }
    },
    CreateIssueRequest:{
     type:'object',
     required:['title'],
     properties:{
      projectId:{type:'string',description:'24-character project ID. Optional when the API key is scoped to a single project.'},
      title:{type:'string',minLength:1,maxLength:200,description:'Short issue summary.'},
      description:{type:'string',maxLength:10000,description:'Detailed issue description formatted as Markdown (supports task lists and links).'},
      page:{type:'string',maxLength:2048,description:'Page or file URL (alias: url). Defaults to the issue URL.'},
      url:{type:'string',maxLength:2048,description:'Alias for page.'},
      environment:{type:'string',maxLength:80,default:'api',description:'Environment label (e.g. production, staging, ios, api).'},
      dueDate:{...dueDate,description:'Optional calendar date (YYYY-MM-DD).'},
      status:{type:'string',enum:[...statuses],default:'open'},
      assigneeIds:{type:'array',maxItems:20,items:{type:'string'},nullable:true,description:'Workspace member user IDs (up to 20).'},
      assigneeEmails:{type:'array',maxItems:20,items:{type:'string',format:'email'},nullable:true,description:'Workspace member email addresses (up to 20).'},
      assigneeId:{type:'string',nullable:true,description:'Single workspace member user ID (shorthand for assigneeIds).'},
      assigneeEmail:{type:'string',format:'email',nullable:true,description:'Single workspace member email address (shorthand for assigneeEmails).'},
      requiredApproverIds:{type:'array',maxItems:20,items:{type:'string'},nullable:true,description:'Assigned workspace member user IDs whose approval is required before the issue can be resolved.'},
      requiredApproverEmails:{type:'array',maxItems:20,items:{type:'string',format:'email'},nullable:true,description:'Assigned workspace member email addresses whose approval is required before the issue can be resolved.'},
      reporter:{
       type:'object',
       required:['email'],
       properties:{
        email:{type:'string',format:'email'},
        name:{type:'string',maxLength:80}
       },
       description:'External or workspace reporter identity. Defaults to the API key creator.'
      },
      reporterEmail:{type:'string',format:'email',description:'Shorthand alternative to reporter.email.'},
      reporterName:{type:'string',maxLength:80,description:'Shorthand alternative to reporter.name.'},
      source:{type:'string',maxLength:60,description:'Originating integration or channel (e.g. zendesk, slack, support-form).'},
      externalId:{type:'string',maxLength:200,description:'Unique ID per project for idempotent ingestion (can also be sent via Idempotency-Key header).'},
      externalUrl:{type:'string',format:'uri',maxLength:2048,description:'Optional HTTP(S) link back to the original ticket or message.'},
      metadata:{type:'object',additionalProperties:{oneOf:[{type:'string',maxLength:500},{type:'number'},{type:'boolean'}]},description:'Up to 20 flat key/value attributes.'},
      screenshot:{type:'string',description:'Optional PNG data URL (data:image/png;base64,..., max 2 MiB decoded).'},
      videos:{type:'array',maxItems:10,items:{type:'object',required:['fileId'],properties:{fileId:{type:'string',pattern:'^[a-f0-9]{24}$'},caption:{type:'string',maxLength:200}}},description:'Up to 10 previously uploaded videos (from POST /api/v1/videos) to attach to the issue.'},
      pdfPin:{allOf:[{$ref:'#/components/schemas/CreateIssueRequest/properties/screenshotPin'},
       {type:'object',required:['pageNumber','documentId'],properties:{pageNumber:{type:'integer',minimum:1,maximum:100000},documentId:{type:'string',pattern:'^[a-f0-9]{64}$'}}}],
       description:'Requires a local file URL and screenshot.'},
      screenshotPin:{type:'object',dependentRequired:{width:['height'],height:['width']},required:['x','y'],properties:{x:{type:'number',minimum:0,maximum:1},y:{type:'number',minimum:0,maximum:1},width:{type:'number',exclusiveMinimum:0,maximum:1},height:{type:'number',exclusiveMinimum:0,maximum:1}}},
      pin:{type:'object',dependentRequired:{width:['height'],height:['width']},required:['selector','x','y'],properties:{selector:{type:'string',maxLength:1000},x:{type:'number',minimum:0,maximum:1},y:{type:'number',minimum:0,maximum:1},width:{type:'number',exclusiveMinimum:0,maximum:1},height:{type:'number',exclusiveMinimum:0,maximum:1},signature:{type:'string',maxLength:150},scrollContent:{const:true,description:'Area coordinates relative to scrollable content.'}}},
      viewport:{type:'object',required:['width','height'],properties:{width:{type:'integer',minimum:1,maximum:20000},height:{type:'integer',minimum:1,maximum:20000}}}
     }
    },
    Issue:{
     type:'object',
     required:['id','projectId','title','description','status','environment','page','url','reporterId','hasScreenshot','createdAt','updatedAt'],
     properties:{
      id:{type:'string'},
      projectId:{type:'string'},
      feedbackNumber:{type:'integer',nullable:true},
      title:{type:'string'},
      description:{type:'string'},
      dueDate:{...dueDate,description:'Calendar date (YYYY-MM-DD), or null if no due date is set.'},
      status:{type:'string',enum:[...statuses]},
      environment:{type:'string'},
      page:{type:'string'},
      url:{type:'string',format:'uri'},
      reporterId:{type:'string'},
      assigneeId:{type:'string',nullable:true,description:'Primary (first) assignee user ID, or null when unassigned.'},
      assigneeIds:{type:'array',items:{type:'string'},description:'Assigned workspace member user IDs.'},
      requiredApproverIds:{type:'array',items:{type:'string'},description:'Assigned workspace member user IDs required to approve before resolving.'},
      approvals:{type:'array',items:{type:'object',required:['userId','approvedAt'],properties:{userId:{type:'string'},approvedAt:{type:'string',format:'date-time'}}},description:'Recorded approvals from required approvers.'},
      source:{type:'string',nullable:true},
      externalId:{type:'string',nullable:true},
      externalUrl:{type:'string',nullable:true},
      metadata:{type:'object',nullable:true},
      pin:{anyOf:[{$ref:'#/components/schemas/CreateIssueRequest/properties/pin'},{type:'null'}]},
      pdfPin:{anyOf:[{$ref:'#/components/schemas/CreateIssueRequest/properties/pdfPin'},{type:'null'}]},
      screenshotPin:{anyOf:[{$ref:'#/components/schemas/CreateIssueRequest/properties/screenshotPin'},{type:'null'}]},
      viewport:{anyOf:[{$ref:'#/components/schemas/CreateIssueRequest/properties/viewport'},{type:'null'}]},
      hasScreenshot:{type:'boolean'},
      screenshotUrl:{type:'string',nullable:true},
      hasVideo:{type:'boolean'},
      videoCount:{type:'integer'},
      videos:{type:'array',items:{type:'object',required:['fileId','name','mimeType','size','viewerUrl','contentUrl','createdAt'],properties:{fileId:{type:'string'},name:{type:'string'},mimeType:{type:'string'},size:{type:'integer'},caption:{type:'string',nullable:true},authorId:{type:'string'},viewerUrl:{type:'string',format:'uri'},contentUrl:{type:'string',format:'uri'},createdAt:{type:'string',format:'date-time'}}}},
      createdAt:{type:'string',format:'date-time'},
      updatedAt:{type:'string',format:'date-time'}
     }
    },
    Comment:{
     type:'object',
     required:['issueId','authorId','body','mentions','createdAt'],
     properties:{
      id:{type:'string'},
      issueId:{type:'string'},
      authorId:{type:'string'},
      body:{type:'string'},
      parentId:{type:'string'},replyToId:{type:'string'},editedAt:{type:'string',format:'date-time'},
      mentions:{type:'array',items:{type:'object'}},
      reactions:{type:'object',additionalProperties:{type:'array',items:{type:'string'}},description:'Map of reaction keys (e.g. thumbs_up) to user IDs who reacted.'},
      createdAt:{type:'string',format:'date-time'}
     }
    }
   }
  },
  paths:{
   '/me':{
    get:{
     summary:'Inspect the authenticated API key',
     responses:{
      '200':{description:'API key details'},
      '401':{description:'Invalid or missing API key'}
     }
    }
   },
   '/projects':{
    get:{
     summary:'List projects accessible to this API key (requires issues:read)',
     responses:{
      '200':{description:'Accessible projects'},
      '401':{description:'Invalid or missing API key'},
      '403':{description:'Missing issues:read scope'}
     }
    }
   },
   '/issues':{
    get:{
     summary:'List issues (requires issues:read)',
     parameters:[
      {name:'projectId',in:'query',schema:{type:'string'}},
      {name:'assigneeId',in:'query',schema:{type:'string'},description:'Filter to issues assigned to a workspace member user ID.'},
      {name:'assigneeIds',in:'query',style:'form',explode:false,schema:{type:'array',maxItems:20,items:{type:'string'}}},
      {name:'page',in:'query',schema:{type:'string',format:'uri'}},
      {name:'origin',in:'query',schema:{type:'string',format:'uri'}},
      {name:'status',in:'query',schema:{type:'string',enum:[...statuses,'unresolved','all']}},
      {name:'environment',in:'query',schema:{type:'string'}},
      {name:'source',in:'query',schema:{type:'string'}},
      {name:'externalId',in:'query',schema:{type:'string'}},
      {name:'q',in:'query',schema:{type:'string'}},
      {name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:200,default:50}},
      {name:'offset',in:'query',schema:{type:'integer',minimum:0,default:0}}
     ],
     responses:{
      '200':{description:'Matching issues and total count'},
      '401':{description:'Invalid or missing API key'},
      '403':{description:'Forbidden'}
     }
    },
    post:{
     summary:'Create an issue (requires issues:write)',
     parameters:[
      {name:'Idempotency-Key',in:'header',required:false,schema:{type:'string',maxLength:200},description:'Optional deduplication key per project (used as externalId when body.externalId is omitted).'}
     ],
     requestBody:{required:true,content:{'application/json':{schema:{$ref:'#/components/schemas/CreateIssueRequest'}}}},
     responses:{
      '201':{description:'Issue created'},
      '200':{description:'Duplicate externalId or Idempotency-Key. Only the issue ID is returned without issues:read.'},
      '400':{description:'Validation error'},
      '401':{description:'Invalid or missing API key'},
      '403':{description:'Missing issues:write scope or project restriction'},
      '409':{description:'Missing required approvals to resolve, or the screenshot would exceed organization storage (STORAGE_LIMIT_EXCEEDED)'}
     }
    }
   },
   '/issues/{id}':{
    get:{
     summary:'Get an issue and its comments (requires issues:read)',
     parameters:[
      {name:'id',in:'path',required:true,schema:{type:'string'}},
      {name:'commentOffset',in:'query',schema:{type:'integer',minimum:0},description:'Skip this many newest comments. Up to 300 are returned in chronological order.'}
     ],
     responses:{'200':{description:'Issue detail and comments'},'404':{description:'Issue not found'}}
    },
    patch:{
     summary:'Update issue status, due date, assignees, or approval requirements (requires issues:write)',
     parameters:[{name:'id',in:'path',required:true,schema:{type:'string'}}],
     requestBody:{required:true,content:{'application/json':{schema:{type:'object',properties:{dueDate:{...dueDate,description:'Calendar date (YYYY-MM-DD). Set to null to clear.'},status:{type:'string',enum:[...statuses]},assigneeIds:{type:'array',maxItems:20,items:{type:'string'},nullable:true},assigneeEmails:{type:'array',maxItems:20,items:{type:'string',format:'email'},nullable:true},assigneeId:{type:'string',nullable:true},assigneeEmail:{type:'string',format:'email',nullable:true},requiredApproverIds:{type:'array',maxItems:20,items:{type:'string'},nullable:true},requiredApproverEmails:{type:'array',maxItems:20,items:{type:'string',format:'email'},nullable:true}}}}}},
     responses:{'200':{description:'Updated issue. Only the issue ID is returned without issues:read.'},'404':{description:'Issue not found'},'409':{description:'Missing required approvals prevent resolution'}}
    }
   },
   '/issues/{id}/approval':{
    post:{
     summary:'Approve or revoke approval for an issue as the authenticated member (requires issues:write)',
     parameters:[{name:'id',in:'path',required:true,schema:{type:'string'}}],
     requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['approved'],properties:{approved:{type:'boolean'}}}}}},
     responses:{'200':{description:'Updated issue. Only the issue ID is returned without issues:read.'},'403':{description:'Authenticated member is not a required approver'},'404':{description:'Issue not found'},'409':{description:'Issue must be reopened before revoking approval'}}
    }
   },
   '/issues/{id}/comments':{
    post:{
     summary:'Add a comment to an issue (requires issues:write)',
     parameters:[{name:'id',in:'path',required:true,schema:{type:'string'}}],
     requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['body'],properties:{body:{type:'string',minLength:1,maxLength:5000,description:'Comment body formatted as Markdown (supports task lists and links).'},author:{type:'object',required:['email'],properties:{email:{type:'string',format:'email'},name:{type:'string',maxLength:80}}}}}}}},
     responses:{'201':{description:'Comment created. Only comment and issue IDs are returned without issues:read.'},'404':{description:'Issue not found'}}
    }
   },
   '/issues/{id}/screenshot':{
    get:{
     summary:'Download the PNG screenshot attached to an issue (requires issues:read)',
     parameters:[{name:'id',in:'path',required:true,schema:{type:'string'}}],
     responses:{'200':{description:'PNG image bytes',content:{'image/png':{}}},'404':{description:'No screenshot'}}
    }
   },
   '/videos':{
    post:{
     summary:'Upload an MP4, WebM, or MOV video (up to 100 MB) to attach to issues (requires issues:write)',
     parameters:[
      {name:'projectId',in:'query',schema:{type:'string'},description:'Required for organization-wide API keys.'},
      {name:'name',in:'query',schema:{type:'string',maxLength:200},description:'Original filename (e.g. checkout-test.webm).'}
     ],
     requestBody:{required:true,content:{'application/octet-stream':{schema:{type:'string',format:'binary'}}}},
     responses:{'201':{description:'Video uploaded'},'400':{description:'Invalid video file'},'409':{description:'Storage limit exceeded'},'413':{description:'File exceeds 100 MB'}}
    }
   },
   '/issues/{id}/videos':{
    post:{
     summary:'Attach a previously uploaded video to an issue (requires issues:write)',
     parameters:[{name:'id',in:'path',required:true,schema:{type:'string'}}],
     requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['fileId'],properties:{fileId:{type:'string',pattern:'^[a-f0-9]{24}$'},caption:{type:'string',maxLength:200},externalId:{type:'string',maxLength:200}}}}}},
     responses:{'201':{description:'Video attached'},'200':{description:'Video already attached'},'404':{description:'Issue or video upload not found'}}
    }
   },
   '/issues/{id}/videos/{fileId}':{
    get:{
     summary:'Stream a video attached to an issue with HTTP Range support (requires issues:read)',
     parameters:[
      {name:'id',in:'path',required:true,schema:{type:'string'}},
      {name:'fileId',in:'path',required:true,schema:{type:'string'}}
     ],
     responses:{'200':{description:'Video bytes'},'206':{description:'Partial video bytes'},'404':{description:'Issue or video not found'}}
    }
   }
  }
 };
}
