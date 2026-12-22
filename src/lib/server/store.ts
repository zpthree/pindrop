import type {Kind} from '../notification-settings.js';
import {emailDueAt,schedules} from './notification-email.js';
import {mentionIndex,mentionParts,mentionTokens,type Participant} from '../mentions.js';
import {reviewTarget} from '../review-target.js';
import {commentMentionText} from '../comment-markdown.js';
import {isCommentReaction,normalizeCommentReactions} from '../reactions.js';
import {defaultReviewHours,reviewGuideDays,reviewExpiry} from '../review-duration.js';
import {DEFAULT_SESSION_DAYS,sessionExpiry} from '../session-duration.js';
import {DEFAULT_BRANDING,normalizeHexColor,type PublicBranding} from '../branding.js';
import {avatarUrlFor,validateAvatarAsset} from './avatar-assets.js';
import {commentImageUrlFor,validateCommentImage} from './comment-images.js';
import {validateBrandAsset,type BrandAssetKind} from './branding-assets.js';
import {accessExpiry, approvalRules, approvedExtensionEmail, grantsExtensionAccess} from './extension-access.js';
import { withStorage } from './storage.js';
import { isDuplicateKey, retryUpsert } from './mongo.js';
import { Organizations, ORIGINAL_ORG } from './organizations.js';
import { normalizeEmail, Problem, textInput, canonicalPage, strictOrigin, pinInput, pdfPinInput, filePinInput, fileMetaInput, fileSyncEntriesInput, requireAdmin, reportFilter, isStatus, visitorEnvironment, apiKeyScopesInput, apiKeyExpiry, optionalExternalUrl, metadataInput, feedbackViewInput, type ApiKeyScope, type FeedbackView } from './policy.js';
import { proofFileHistory, indexProofRevisions, type ProofFileRevision, type FileScreenshotSource, type FileSourceKind, fileNameOf, parentFolderOf, projectFilePageUrl, SHA256_RE, type FileRevisionRecord, type SyncSummary } from '../file-feedback.js';
import { classifyFile, inferMimeType, isMediaKind } from '../files/registry.js';
import { connectionKey } from '../files/handles-db.js';
import { randomBytes, randomInt, createHash, createHmac } from 'node:crypto';
import { type Db, type Document, type AnyBulkWriteOperation, ObjectId, Binary } from 'mongodb';
import { checkRecapture, currentScreenshot, screenshotInput } from './screenshots.js';

export const hash = (value:string) => createHash('sha256').update(value).digest('hex');
export const secret = () => randomBytes(32).toString('base64url');
export type User = { _id:ObjectId; email:string; role:'admin'|'member'; guest?:boolean; mergedInto?:ObjectId; contactEmail?:string; name?:string; firstName?:string; lastName?:string; username?:string; avatarVersion?:string; avatarUrl?:string|null; feedbackViews?:Record<string,FeedbackView> };
export function presentUser<T extends {_id:ObjectId|string;avatarVersion?:string;feedbackViews?:Record<string,FeedbackView>}>(user:T):Omit<T,'avatarVersion'|'feedbackViews'>&{avatarUrl:string|null} {
 const {avatarVersion,feedbackViews:_feedbackViews,...rest}=user;
 return {...rest,avatarUrl:avatarUrlFor(user._id,avatarVersion)};
}
export type ReportApproval = { userId:string; approvedAt:Date };
export function reportAssigneeIds(report:Record<string,any>):string[]{
 if(Array.isArray(report.assigneeIds)){
  return [...new Set(report.assigneeIds.filter((id):id is string=>typeof id==='string'&&id.length>0))];
 }
 return typeof report.assigneeId==='string'&&report.assigneeId?[report.assigneeId]:[];
}
export function reportRequiredApproverIds(report:Record<string,any>,assignees?:string[]):string[]{
 const allowed=new Set(assignees??reportAssigneeIds(report));
 if(!Array.isArray(report.requiredApproverIds))return [];
 return [...new Set(report.requiredApproverIds.filter((id):id is string=>typeof id==='string'&&allowed.has(id)))];
}
export function reportApprovals(report:Record<string,any>,required?:string[]):ReportApproval[]{
 const allowed=new Set(required??reportRequiredApproverIds(report));
 if(!Array.isArray(report.approvals))return [];
 const seen=new Set<string>();
 const result:ReportApproval[]=[];
 for(const entry of report.approvals){
  if(!entry||typeof entry.userId!=='string'||!allowed.has(entry.userId)||seen.has(entry.userId))continue;
  seen.add(entry.userId);
  result.push({userId:entry.userId,approvedAt:entry.approvedAt instanceof Date?entry.approvedAt:new Date(entry.approvedAt)});
 }
 return result;
}
export function presentReport<T extends Record<string,any>>(report:T):Omit<T,'stateVersion'|'clientMutationId'>&{assigneeIds:string[];assigneeId:string|null;requiredApproverIds:string[];approvals:ReportApproval[]}{
 const {stateVersion:_stateVersion,clientMutationId:_mutation,...rest}=report;
 const assigneeIds=reportAssigneeIds(report);
 const requiredApproverIds=reportRequiredApproverIds(report,assigneeIds);
 const approvals=reportApprovals(report,requiredApproverIds);
 return {...rest,assigneeIds,assigneeId:assigneeIds[0]??null,requiredApproverIds,approvals};
}
export function presentProof<T extends Record<string,any>>(proof:T):Omit<T,'stateVersion'|'guideNotesVersion'|'recipients'>&{assigneeIds:string[];assigneeId:string|null;requiredApproverIds:string[];approvals:ReportApproval[]}{
 const {stateVersion:_stateVersion,guideNotesVersion:_guideNotesVersion,recipients:_recipients,...rest}=proof;
 const assigneeIds=reportAssigneeIds(proof);
 const requiredApproverIds=reportRequiredApproverIds(proof,assigneeIds);
 const approvals=reportApprovals(proof,requiredApproverIds);
 return {...rest,assigneeIds,assigneeId:assigneeIds[0]??null,requiredApproverIds,approvals};
}
export type ApiKey = { mcpSlot?:number; organizationId:string; _id:ObjectId; name:string; prefix:string; hash?:string; projectId:string|null; scopes:ApiKeyScope[]; createdBy:ObjectId; createdAt:Date; expiresAt:Date|null; lastUsedAt:Date|null; revokedAt?:Date };
export type NotificationKind = Kind;
export type NotificationFilter = 'all' | 'unread' | NotificationKind;
export type NotificationRecord = { organizationId:string; _id:ObjectId; recipientId:string; actorId:string; kind:NotificationKind; reportId:string; projectId:string; reportTitle:string; commentId?:string; commentBody?:string; mentions?:Array<{_id:string;email:string;username?:string;guest?:boolean}>; readAt:Date|null; createdAt:Date };
type ReviewGuideRecord={
 _id:ObjectId;projectId:string;rules:string[];createdAt?:Date;expiresAt:Date|null;revokedAt?:Date;
 reviewPages?:string[];fileLabels?:Record<string,string>;
};
export function canReviewPages(mode:unknown,visitorFeedback:unknown){
 return mode==='guide'||(mode==='visitor'&&visitorFeedback===true);
}
export function uploadPageUrl(id:string){
 return new URL('/files/'+id,process.env.APP_ORIGIN||'http://localhost:5173').href;
}
export function reviewUploadId(page:string){
 const url=new URL(page);
 if(url.origin!==new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin)return null;
 return /^\/files\/([a-f0-9]{24})\/?$/.exec(url.pathname)?.[1]??null;
}
function earlierConnectedIds(revisions:ProofFileRevision[]=[]){
 const latest=new Map(revisions.map(rev=>[rev.rootId,rev.fileId]));
 return revisions.filter(rev=>rev.source==='local'&&latest.get(rev.rootId)!==rev.fileId).map(rev=>rev.fileId);
}
function normalizeProofPage(page:string){
 return reviewUploadId(page)&&!new URL(page).search?page.replace(/\/$/,''):page;
}
function commentText(value:unknown){
 if(typeof value!=='string'||!value.trim()||value.length>5000)throw new Problem(400,'Invalid comment');
 return value; // Leading whitespace can turn Markdown prose into code.
}
const workflows={
 report:{collection:'reports',comments:'comments',activity:'reportActivity',key:'reportId',label:'issue',notFound:'Report not found'},
 proof:{collection:'proofs',comments:'proofComments',activity:'proofActivity',key:'proofId',label:'proof',notFound:'Proof not found'}
} as const;
type Workflow=keyof typeof workflows;
type WorkflowOptions={requestChanges?:boolean;apiSubmitted?:boolean;revokeOwnApproval?:boolean;restore?:boolean;allowGuestStatusChange?:boolean};
const resolvedReviewError=()=>new Problem(409,'Reopen this proof before requesting a review','PROOF_RESOLVED');
const resolvedProofChangeError=()=>new Problem(409,'Reopen this proof before requesting changes','PROOF_RESOLVED');
const resolvedProofLinkError=()=>new Problem(409,'Reopen this proof before linking an open issue','PROOF_RESOLVED');

export class Store {
 readonly organizations:Organizations;
 constructor(public readonly db:Db,readonly organizationId:string=ORIGINAL_ORG) {
  this.organizations=new Organizations(db);
 }
 // No request mutates the shared Store. Derive a fresh scope from authenticated
 // credentials, or from the project behind a public submission capability.
 forOrganization(id:string) {
  if(typeof id!=='string'||!/^[a-f0-9]{24}$/.test(id))throw new Problem(403,'Organization required');
  return new Store(this.db,id);
 }
 get scope(){return {organizationId:this.organizationId};}
 private get brandingId(){return this.organizationId===ORIGINAL_ORG?'branding':'branding:'+this.organizationId;}
 async memberEmails(){
  return (await this.organizations.team(this.organizationId)).members.filter(m=>!m.expiresAt).map(m=>m.email);
 }
 async projects(){
  return this.db.collection('projects').find(this.scope).toArray();
 }
 async init() {
  await Promise.all([
   this.db.collection('projects').createIndex({organizationId:1}),
   this.db.collection('devices').createIndex({organizationId:1}),
   this.db.collection('sessions').createIndex({userId:1,organizationId:1}),
   this.db.collection('sessions').createIndex({organizationId:1,expiresAt:1}),
   this.db.collection('invitations').createIndex({organizationId:1,kind:1,createdAt:-1}),
   this.db.collection('invitations').createIndex({organizationId:1,proofId:1}),
   this.db.collection('links').createIndex({email:1}),
   this.db.collection('screenshotHistory').createIndex({organizationId:1,reportId:1,externalId:1}),
   this.db.collection('reports').createIndex({organizationId:1,projectId:1,reporterId:1}),
   this.db.collection('reports').createIndex({organizationId:1,createdAt:-1,_id:-1}),
   this.db.collection('contacts').createIndex({organizationId:1,email:1},{unique:true}),
   this.db.collection('screenshotHistory').createIndex({organizationId:1,reportId:1,version:1},{unique:true}),
   this.db.collection('reportActivity').createIndex({organizationId:1,reportId:1,createdAt:-1,_id:-1}),
   this.db.collection('comments').createIndex({organizationId:1,reportId:1,clientMutationId:1},{unique:true,partialFilterExpression:{clientMutationId:{$type:'string'}}}),
   this.db.collection('comments').createIndex({organizationId:1,authorId:1,reportId:1}),
   // A partial index lets Mongo skip straight to the next distinct live author.
   this.db.collection('comments').createIndex({organizationId:1,projectId:1,authorId:1},{partialFilterExpression:{deletedAt:null}}),
   this.db.collection('comments').createIndex({organizationId:1,'mentions._id':1,reportId:1}),
   ...['reporterId','assigneeId','assigneeIds','requiredApproverIds'].map(field=>this.db.collection('reports').createIndex({organizationId:1,[field]:1})),
   this.db.collection('comments').createIndex({reportId:1,createdAt:-1,_id:-1}),
   this.db.collection('comments').createIndex({organizationId:1,reportId:1,parentId:1,createdAt:-1,_id:-1}),
   this.db.collection('notifications').createIndex({'delivery.dueAt':1,_id:1},{partialFilterExpression:{'delivery.dueAt':{$exists:true}}}),
   this.db.collection('notifications').createIndex({organizationId:1,recipientId:1,'delivery.dueAt':1},{partialFilterExpression:{'delivery.dueAt':{$exists:true}}}),
   this.db.collection('notifications').createIndex({'delivery.claim':1},{partialFilterExpression:{'delivery.claim':{$exists:true}}}),
   this.db.collection('notificationLocks').createIndex({expiresAt:1},{expireAfterSeconds:0}),
   this.db.collection('notifications').createIndex({recipientId:1,createdAt:-1,_id:-1}),
   this.db.collection('notifications').createIndex({recipientId:1,readAt:1}),
   this.db.collection('notifications').createIndex({organizationId:1,reportId:1,commentId:1}),
   this.db.collection('users').createIndex({email:1},{unique:true}),
   this.db.collection('users').createIndex({username:1},{unique:true,partialFilterExpression:{username:{$type:'string'}}}),
   ...['links','sessions','devices','pairings','invitations','apiKeys'].map(c=>this.db.collection(c).createIndex({hash:1},{unique:true})),
   this.db.collection('apiKeys').createIndex({organizationId:1,createdBy:1,_id:-1}),
   // Unique numbered slots enforce the personal key cap across simultaneous requests.
   this.db.collection('apiKeys').createIndex({organizationId:1,createdBy:1,mcpSlot:1},{unique:true,partialFilterExpression:{mcpSlot:{$exists:true}}}),
   ...['codeHash','usedCodeHash','refreshHash','previousRefreshHash','accessHash'].map(field=>this.db.collection('mcpGrants').createIndex({[field]:1},{unique:true,sparse:true})),
   ...['links','sessions','devices','pairings','rates','invitations','extensionCodes','mcpGrants','mcpClients'].map(c=>this.db.collection(c).createIndex({expiresAt:1},{expireAfterSeconds:0})),
   this.db.collection('reports').createIndex({projectId:1,page:1,environment:1,createdAt:-1}),
   this.db.collection('reports').createIndex({projectId:1,externalId:1},{unique:true,partialFilterExpression:{externalId:{$type:'string'}}}),
   this.db.collection('reports').createIndex({projectId:1,clientMutationId:1},{unique:true,partialFilterExpression:{clientMutationId:{$type:'string'}}}),
   this.db.collection('reports').createIndex({organizationId:1,proofId:1,status:1}),
   this.db.collection('proofs').createIndex({organizationId:1,requiredApproverIds:1}),
   this.db.collection('proofComments').createIndex({organizationId:1,projectId:1,authorId:1},{partialFilterExpression:{deletedAt:null}}),
   this.db.collection('proofs').createIndex({organizationId:1,createdAt:-1,_id:-1}),
   this.db.collection('proofs').createIndex({organizationId:1,projectId:1,status:1,pages:1}),
   this.db.collection('proofs').createIndex({organizationId:1,proofNumber:1},{unique:true,partialFilterExpression:{proofNumber:{$exists:true}}}),
   this.db.collection('proofComments').createIndex({organizationId:1,proofId:1,parentId:1,createdAt:-1,_id:-1}),
   this.db.collection('proofComments').createIndex({organizationId:1,proofId:1,changeRequired:1,changeResolvedAt:1},{partialFilterExpression:{changeRequired:true,deletedAt:null}}),
   this.db.collection('proofActivity').createIndex({organizationId:1,proofId:1,createdAt:-1,_id:-1}),
   this.db.collection('uploads').createIndex({organizationId:1,projectId:1}),
   this.db.collection('commentImages').createIndex({organizationId:1,createdAt:-1,_id:-1}),
   this.db.collection('fileSyncLocks').createIndex({expiresAt:1},{expireAfterSeconds:0}),
   this.db.collection('folderConnections').createIndex({organizationId:1,projectId:1,proofId:1,createdAt:-1}),
   this.db.collection('folderConnections').createIndex({organizationId:1,createdAt:-1}),
   this.db.collection('projectFiles').createIndex({organizationId:1,projectId:1,status:1,updatedAt:-1}),
   this.db.collection('projectFiles').createIndex({organizationId:1,projectId:1,connectionId:1,status:1}),
   this.db.collection('projectFiles').createIndex({organizationId:1,proofId:1,status:1}),
   this.db.collection('projectFiles').createIndex({organizationId:1,projectId:1,currentFingerprint:1}),
   this.db.collection('reports').createIndex({organizationId:1,'fileFeedback.connectionId':1,status:1},{partialFilterExpression:{'fileFeedback.connectionId':{$exists:true}}}),
   this.db.collection('reports').createIndex({organizationId:1,projectId:1,'fileFeedback.fileId':1,createdAt:-1})
  ]);
  await this.db.collection('mcpClients').updateMany({expiresAt:{$exists:false}},{$set:{expiresAt:new Date(Date.now()+90*86400e3)}});
  // Migrate single-root unique index to multi-connection unique index safely.
  await this.db.collection('projectFiles').dropIndex('organizationId_1_projectId_1_relativePath_1').catch(()=>{});
  await this.db.collection('projectFiles').createIndex(
   {organizationId:1,projectId:1,connectionId:1,relativePath:1},
   {unique:true,partialFilterExpression:{status:'active'}}
  );
  await this.mergeVisitorUsers();
  await this.organizations.upgrade();
  await this.backfillCommentProjects();
  for await(const user of this.db.collection<User>('users').find({guest:{$ne:true},username:{$exists:false}}))await this.ensureProfile(user);
  // Assign legacy feedback once, oldest first; future list sorting cannot change it.
  for await(const report of this.db.collection('reports').find({feedbackNumber:{$exists:false}},{projection:{projectId:1,page:1}}).sort({createdAt:1,_id:1})){
   const feedbackNumber=await this.nextFeedbackNumber(report.projectId,report.page);
   await this.db.collection('reports').updateOne({_id:report._id,feedbackNumber:{$exists:false}},{$set:{feedbackNumber}});
  }
  for await(const report of this.db.collection('reports').find({assigneeIds:{$exists:false}},{projection:{assigneeId:1}})){
   const assigneeIds=typeof report.assigneeId==='string'&&report.assigneeId?[report.assigneeId]:[];
   await this.db.collection('reports').updateOne({_id:report._id,assigneeIds:{$exists:false}},{$set:{assigneeIds,assigneeId:assigneeIds[0]??null}});
  }
  await this.db.collection('reports').createIndex({projectId:1,page:1,feedbackNumber:1},{unique:true,partialFilterExpression:{feedbackNumber:{$exists:true}}});
  // A rejected upgrade must leave the previous version's location settings intact.
  await this.db.collection('projects').updateMany({origins:{$exists:true}},{$unset:{origins:''}});
 }
 private async backfillCommentProjects(){
  // Reports cannot change projects. Resolve each legacy thread once, only
  // against its own organization. Orphaned comments confer no membership.
  const comments=this.db.collection('comments');
  const missing={projectId:{$exists:false}};
  const threads=comments.aggregate([
   {$match:{...missing,organizationId:{$type:'string'},reportId:/^[a-f0-9]{24}$/}},
   {$group:{_id:{organizationId:'$organizationId',reportId:'$reportId'}}}
  ],{allowDiskUse:true});
  for await(const {_id:{organizationId,reportId}} of threads){
   const report=await this.db.collection('reports').findOne({organizationId,_id:oid(reportId)},{projection:{projectId:1}});
   if(typeof report?.projectId==='string'){
    await comments.updateMany({organizationId,reportId,...missing},{$set:{projectId:report.projectId}});
   }
  }
 }
 private async mergeVisitorUsers(){
  const users=this.db.collection<User>('users'),reports=this.db.collection('reports');
  const legacy=users.find({guest:true,contactEmail:{$type:'string',$not:/@guest\.invalid$/i},email:/@guest\.invalid$/,mergedInto:{$exists:false}}).sort({_id:1});
  for await(const visitor of legacy){
   const email=normalizeEmail(visitor.contactEmail);
   const previousId=String(visitor._id);
   await reports.updateMany({reporterId:previousId,visitorSubmitted:{$exists:false}},{$set:{visitorSubmitted:true}});
   // Keep the oldest visitor ID when there is no account for the email.
   try{await users.updateOne({_id:visitor._id,email:visitor.email},{$set:{email,contactEmail:email}});}
   catch(error){if((error as {code?:number}).code!==11000)throw error;}
   const owner=await users.findOne({email});
   if(!owner)throw new Error('Visitor identity migration failed');
   if(owner._id.equals(visitor._id))continue;
   const reporterId=String(owner._id);
   await reports.updateMany({reporterId:previousId},{$set:{reporterId,visitorSubmitted:true}});
   for await(const doc of reports.find({$or:[{assigneeId:previousId},{assigneeIds:previousId},{requiredApproverIds:previousId},{'approvals.userId':previousId}]},{projection:{assigneeId:1,assigneeIds:1,requiredApproverIds:1,approvals:1}})){
    const nextIds=[...new Set(reportAssigneeIds(doc).map(id=>id===previousId?reporterId:id))];
    const nextRequired=[...new Set(reportRequiredApproverIds(doc).map(id=>id===previousId?reporterId:id))].filter(id=>nextIds.includes(id));
    const nextApprovals=reportApprovals({...doc,approvals:(doc.approvals||[]).map((a:any)=>({...a,userId:a.userId===previousId?reporterId:a.userId}))},nextRequired);
    await reports.updateOne({_id:doc._id},{$set:{assigneeIds:nextIds,assigneeId:nextIds[0]??null,requiredApproverIds:nextRequired,approvals:nextApprovals}});
   }
   await this.db.collection('notifications').updateMany({recipientId:previousId},{$set:{recipientId:reporterId}});
   await this.db.collection('notifications').updateMany({actorId:previousId},{$set:{actorId:reporterId}});
   await users.updateOne({_id:visitor._id},{$set:{mergedInto:owner._id}});
  }
 }
 private async emailUser(email:string,fields:Omit<User,'_id'|'email'>){
  const users=this.db.collection<User>('users');
  try{
   const user=await users.findOneAndUpdate({email},{$setOnInsert:fields},{upsert:true,returnDocument:'after'});
   if(user)return user;
  }catch(error){
   if((error as {code?:number}).code!==11000)throw error;
   const user=await users.findOne({email});
   if(user)return user;
  }
  throw new Error('User creation failed');
 }
 private async verifiedUser(email:string,role:User['role']){
  const user=await this.emailUser(email,{role});
  if(!user.guest)return this.ensureProfile(user);
  const users=this.db.collection<User>('users');
  const promoted=await users.findOneAndUpdate({_id:user._id,guest:true},{$set:{role},$unset:{guest:'',contactEmail:'',name:''}},{returnDocument:'after'});
  const verified=promoted??await users.findOne({_id:user._id});
  if(!verified)throw new Error('User creation failed');
  return this.ensureProfile(verified);
 }
 async ensureProfile(user:User){
  if(user.guest||user.username)return user;
  const updated=await this.db.collection<User>('users').findOneAndUpdate({_id:user._id,username:{$exists:false}},{$set:{username:'user_'+user._id,firstName:user.firstName||'',lastName:user.lastName||''}},{returnDocument:'after'});
  return updated||await this.db.collection<User>('users').findOne({_id:user._id})||user;
 }
 async updateProfile(user:User,input:any){
  if(user.guest)throw new Problem(403,'A member account is required');
  const firstName=textInput(input.firstName,'first name',80),lastName=textInput(input.lastName,'last name',80);
  const username=textInput(input.username,'username',32).toLowerCase();
  if(!/^[a-z][a-z0-9_]{2,31}$/.test(username))throw new Problem(400,'Username must be 3–32 characters, start with a letter, and contain only letters, numbers, or underscores');
  if(/^user_[a-f0-9]{24}$/.test(username)&&username!=='user_'+user._id)throw new Problem(400,'This username is reserved');
  try{
   const updated=await this.db.collection<User>('users').findOneAndUpdate({_id:user._id},{$set:{firstName,lastName,username,name:firstName+' '+lastName}},{returnDocument:'after'});
   if(!updated)throw new Problem(404,'User not found');return presentUser({...updated,role:user.role});
  }catch(error){if((error as {code?:number}).code===11000)throw new Problem(409,'That username is already taken');throw error;}
 }
 feedbackViewOf(user:User):FeedbackView|null{
  const saved=user.feedbackViews?.[this.organizationId];
  if(!saved)return null;
  const {projectId='',status='',assigneeId='',q=''}=saved;
  if(!projectId&&!status&&!assigneeId&&!q)return null;
  return {projectId,status,assigneeId,q};
 }
 async updateFeedbackView(user:User,input:unknown):Promise<FeedbackView|null>{
  if(user.guest)throw new Problem(403,'A member account is required');
  const view=feedbackViewInput(input);
  const key=`feedbackViews.${this.organizationId}`;
  const update=view?{$set:{[key]:view}}:{$unset:{[key]:'' as const}};
  const updated=await this.db.collection<User>('users').findOneAndUpdate({_id:user._id},update,{returnDocument:'after'});
  if(!updated)throw new Problem(404,'User not found');
  return this.feedbackViewOf(updated);
 }
 async setUserAvatar(user:User,bytes:Buffer){
  if(user.guest)throw new Problem(403,'A member account is required');
  const type=validateAvatarAsset(bytes);
  const version=randomBytes(8).toString('hex');
  const now=new Date();
  await retryUpsert(()=>this.db.collection<{_id:ObjectId;[key:string]:any}>('avatars').updateOne(
   {_id:user._id},
   {$set:{bytes:new Binary(bytes),type,size:bytes.length,version,updatedAt:now}},
   {upsert:true}
  ));
  const updated=await this.db.collection<User>('users').findOneAndUpdate(
   {_id:user._id},
   {$set:{avatarVersion:version}},
   {returnDocument:'after'}
  );
  if(!updated)throw new Problem(404,'User not found');
  return presentUser({...updated,role:user.role});
 }
 async deleteUserAvatar(user:User){
  if(user.guest)throw new Problem(403,'A member account is required');
  await this.db.collection<{_id:ObjectId}>('avatars').deleteOne({_id:user._id});
  const updated=await this.db.collection<User>('users').findOneAndUpdate(
   {_id:user._id},
   {$unset:{avatarVersion:''}},
   {returnDocument:'after'}
  );
  if(!updated)throw new Problem(404,'User not found');
  return presentUser({...updated,role:user.role});
 }
 async getUserAvatar(id:string):Promise<{bytes:Buffer;type:string;version:string}|null>{
  const targetId=oid(id);
  const person=await this.directoryUser(targetId);
  if(!person||person.guest)return null;
  const doc=await this.db.collection<{_id:ObjectId;[key:string]:any}>('avatars').findOne({_id:person._id});
  if(!doc?.bytes||typeof doc.type!=='string'||typeof doc.version!=='string')return null;
  return {bytes:Buffer.from(doc.bytes.buffer),type:doc.type,version:doc.version};
 }
 async saveCommentImage(user:User,bytes:Buffer,rawName?:string|null){
  if(user.guest)throw new Problem(403,'Account required');
  const {type,width,height}=validateCommentImage(bytes);
  const name=(rawName||'').replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,200);
  const _id=new ObjectId();
  await withStorage(this,bytes.length,()=>this.db.collection('commentImages').insertOne({
   ...this.scope,
   _id,
   bytes:new Binary(bytes),
   type,
   size:bytes.length,
   width,
   height,
   ...(name?{name}:{}),
   createdBy:String(user._id),
   createdAt:new Date()
  }));
  const id=String(_id);
  return {id,url:commentImageUrlFor(id),type,size:bytes.length,width,height};
 }
 async getCommentImage(id:string):Promise<{bytes:Buffer;type:string;size:number;name?:string}|null>{
  const doc=await this.db.collection<{_id:ObjectId;[key:string]:any}>('commentImages').findOne({...this.scope,_id:oid(id)});
  if(!doc?.bytes||typeof doc.type!=='string')return null;
  const bytes=Buffer.from(doc.bytes.buffer);
  return {bytes,type:doc.type,size:typeof doc.size==='number'?doc.size:bytes.length,name:typeof doc.name==='string'?doc.name:undefined};
 }
 private async nextFeedbackNumber(projectId:string,page:string){
  const counters=this.db.collection<{_id:string;value:number}>('feedbackCounters');
  const _id=hash(JSON.stringify([projectId,page]));
  const latest=await this.db.collection('reports').findOne({projectId,page,feedbackNumber:{$exists:true}},{sort:{feedbackNumber:-1},projection:{feedbackNumber:1}});
  await retryUpsert(()=>counters.updateOne({_id},{$max:{value:latest?.feedbackNumber||0}},{upsert:true}));
  const counter=await counters.findOneAndUpdate({_id},{$inc:{value:1}},{returnDocument:'after'});
  if(!counter)throw new Error('Could not assign feedback number');
  return counter.value;
 }
 private async nextFileFeedbackNumber(projectId:string,fileId:string,page:string){
  const counters=this.db.collection<{_id:string;value:number}>('feedbackCounters');
  const fileKey=hash(JSON.stringify([projectId,'projectFile',fileId]));
  const pageKey=hash(JSON.stringify([projectId,page]));
  const [latestFile,latestPage,fileCounter]=await Promise.all([
   this.db.collection('reports').findOne({...this.scope,projectId,'fileFeedback.fileId':fileId,feedbackNumber:{$exists:true}},{sort:{feedbackNumber:-1},projection:{feedbackNumber:1}}),
   this.db.collection('reports').findOne({...this.scope,projectId,page,feedbackNumber:{$exists:true}},{sort:{feedbackNumber:-1},projection:{feedbackNumber:1}}),
   counters.findOne({_id:fileKey})
  ]);
  // Page is the unique numbering scope, even when two connections share a path.
  const floor=Math.max(latestFile?.feedbackNumber||0,latestPage?.feedbackNumber||0,fileCounter?.value||0);
  await retryUpsert(()=>counters.updateOne({_id:pageKey},{$max:{value:floor}},{upsert:true}));
  const counter=await counters.findOneAndUpdate({_id:pageKey},{$inc:{value:1}},{returnDocument:'after'});
  if(!counter)throw new Error('Could not assign feedback number');
  await retryUpsert(()=>counters.updateOne({_id:fileKey},{$max:{value:counter.value}},{upsert:true}));
  return counter.value;
 }
 private codeHash(email:string,code:string) {
  const pepper=process.env.AUTH_CODE_SECRET||'';
  if(Buffer.byteLength(pepper)<32)throw new Error('AUTH_CODE_SECRET must contain at least 32 bytes');
  return createHmac('sha256',pepper).update(JSON.stringify([email,code])).digest('hex');
 }
 async issueChallenge(input:string) {
  const email=normalizeEmail(input),token=secret(),code=randomInt(0,1000000).toString().padStart(6,'0');
  const id='email:'+hash(email),codeHash=this.codeHash(email,code);
  // Retire pre-code records only for this email before publishing its replacement.
  // Legacy links for other users remain valid until their expiry or their next resend.
  await this.db.collection<any>('links').deleteMany({email,_id:{$ne:id}});
  // A deterministic ID makes replacement atomic on standalone Mongo, including concurrent resends.
  await retryUpsert(()=>this.db.collection<any>('links').replaceOne({_id:id},
   {_id:id,hash:hash(token),email,codeHash,attempts:0,expiresAt:new Date(Date.now()+15*60e3)}, {upsert:true}));
  return {token,code};
 }
 async issueLogin(email:string) {return (await this.issueChallenge(email)).token;}
 // Match and charge an attempt in one write. A correct guess exhausts the
 // challenge immediately, including the alternative magic link. TTL reaps it.
 private async claimCode(collection:'links'|'extensionCodes',id:string,codeHash:string) {
  const challenge=await this.db.collection<any>(collection).findOneAndUpdate(
   {_id:id,expiresAt:{$gt:new Date()},attempts:{$lt:5}},
   [{$set:{attempts:{$cond:[{$eq:['$codeHash',codeHash]},5,{$add:['$attempts',1]}]}}}],
   {returnDocument:'before'}
  );
  return challenge?.codeHash===codeHash?challenge:null;
 }
 async consumeCode(input:string,code:string,adminEmail:string) {
  let email:string;try{email=normalizeEmail(input);}catch{return null;}
  if(!/^\d{6}$/.test(code))return null;
  const link=await this.claimCode('links','email:'+hash(email),this.codeHash(email,code));
  if(!link)return null;
  return this.loginSession(link.email,adminEmail);
 }
 async consumeLogin(token:string, adminEmail:string, {requireEligible=false}:{requireEligible?:boolean}={}) {
  const link=await this.db.collection('links').findOneAndDelete({hash:hash(token),expiresAt:{$gt:new Date()},$or:[{attempts:{$lt:5}},{attempts:{$exists:false}}]});
  if(!link) return null;
  if(requireEligible&&!await this.organizations.canSignIn(link.email))throw new Problem(403,'Use an approved or invited email address');
  return this.loginSession(link.email,adminEmail);
 }
 private async loginSession(email:string,adminEmail:string) {
  const account=await this.verifiedUser(email,'member');
  if(email===adminEmail.trim().toLowerCase())await this.organizations.bootstrap(email);
  const teams=await this.organizations.list(email);
  const active=teams.find(team=>!team.pending);
  const session=secret(),createdAt=new Date();
  const sessionDays=active?active.sessionDays:DEFAULT_SESSION_DAYS;
  await this.db.collection('sessions').insertOne({hash:hash(session),userId:account._id,organizationId:active?.id??null,createdAt,expiresAt:sessionExpiry(sessionDays,createdAt.getTime())});
  return {token:session,sessionDays,user:{...account,role:active?.role??'member' as const},needsOrganization:!active};
 }
 async identity(token:string) {
  if(!token)return null;
  const session=await this.db.collection('sessions').findOne({hash:hash(token),$or:[{expiresAt:null},{expiresAt:{$gt:new Date()}}]});
  if(!session)return null;
  const account=await this.db.collection<User>('users').findOne({_id:session.userId,guest:{$ne:true},mergedInto:{$exists:false}});
  if(!account)return null;
  const teams=await this.organizations.list(account.email);
  const active=teams.find(team=>!team.pending);
  // An old session must never follow an account into a different organization.
  if(session.organizationId && session.organizationId!==active?.id)return null;
  if(active&&session.organizationId===null){
   const sessions=this.db.collection('sessions');
   const unbound={_id:session._id,organizationId:null};
   const expiresAt=sessionExpiry(active.sessionDays,session.createdAt?.getTime()??Date.now());
   if(expiresAt&&expiresAt<=new Date()){
    await sessions.deleteOne(unbound);
    return null;
   }
   const result=await sessions.updateOne(unbound,{$set:{organizationId:active.id,expiresAt}});
   // A simultaneous request may have bound or revoked this session.
   if(!result.matchedCount&&!await sessions.findOne({_id:session._id,organizationId:active.id,$or:[{expiresAt:null},{expiresAt:{$gt:new Date()}}]}))return null;
  }
  return {user:{...account,role:active?.role??'member' as const},invitations:active?[]:teams,active};
 }
 async session(token:string) {
  const identity=await this.identity(token);
  return identity?.active?identity.user:null;
 }
 async bindSessions(user:User,organizationId:string) {
  const sessionDays=await this.organizations.sessionDays(organizationId);
  const sessions=this.db.collection('sessions');
  const now=new Date();
  const expiresAt=sessionDays===null?null:{$add:[{$ifNull:['$createdAt',now]},sessionDays*86400e3]};
  await sessions.updateMany({userId:user._id,organizationId:null,$or:[{expiresAt:null},{expiresAt:{$gt:now}}]},
   [{$set:{organizationId,expiresAt}}]);
  await sessions.deleteMany({userId:user._id,organizationId,expiresAt:{$lte:now}});
  return sessionDays;
 }
 async logout(token:string) {await this.db.collection('sessions').deleteOne({hash:hash(token)});}
 async createProject(user:User,input:any) {
  requireAdmin(user); const name=textInput(input.name,'project name',100);
  const project={...this.scope,_id:new ObjectId(),name,shareWebsiteIssues:false,createdBy:String(user._id),createdAt:new Date()};await this.db.collection('projects').insertOne(project);return project;
 }
 async project(id:string) {const project=await this.db.collection('projects').findOne({...this.scope,_id:oid(id)});if(!project)throw new Problem(404,'Project not found');return project;}
 async createInvitation(user:User,input:any) {
  requireAdmin(user);await this.project(input.projectId);
  const token=secret(),expiresAt=accessExpiry(input.hours),rules=approvalRules(input.rules);
  const invitation={...this.scope,_id:new ObjectId(),hash:hash(token),projectId:input.projectId,rules,expiresAt,createdAt:new Date(),createdBy:user._id};
  await this.db.collection('invitations').insertOne(invitation);
  return {id:String(invitation._id),token,expiresAt};
 }
 async reviewFileNames(projectId:string,pages:string[]):Promise<Record<string,string>>{
  const ids=pages.map(reviewUploadId).filter(id=>id!==null).map(oid);
  if(!ids.length)return {};
  const files=await this.db.collection('uploads').find(
   {...this.scope,projectId,_id:{$in:ids}},{projection:{name:1}}
  ).toArray();
  return Object.fromEntries(files.map(file=>[String(file._id),file.name]));
 }
 private currentProofFiles(projectId:string,proofId:string,revisions?:ProofFileRevision[]){
  return {...this.scope,projectId,proofId,status:'active',connectionId:{$type:'string'},
   _id:{$nin:earlierConnectedIds(revisions).map(oid)}};
 }
 async connectedReviewFiles(projectId:string,proofId:string,token:string){
  if(!proofId)return [];
  const proof=await this.db.collection('proofs').findOne(
   {...this.scope,projectId,_id:oid(proofId),status:{$ne:'resolved'}},{projection:{fileRevisions:1}}
  );
  if(!proof)return [];
  const files=await this.db.collection('projectFiles').find(
   this.currentProofFiles(projectId,proofId,proof.fileRevisions),
   {projection:{size:1,currentFingerprint:1,relativePath:1,connectionId:1}}
  ).sort({relativePath:1}).toArray();
  // A browser with the saved connection can follow the path one directory
  // at a time. Keep names, connection IDs and raw fingerprints out of guide HTML.
  return files.map(file=>{
   const connection=connectionKey(this.organizationId,String(file.connectionId));
   return {
    key:hash(token+':'+file._id),digest:hash(token+':'+file.currentFingerprint),size:Number(file.size),
    connection:hash(token+':'+connection),
    path:String(file.relativePath).split('/').map(name=>hash(token+':'+connection+':'+name))
   };
  });
 }
 async submitConnectedReviewFeedback(token:string,key:string,fingerprint:string,input:Record<string,unknown>){
  const invite=await this.invitation(token);
  if(invite?.kind!=='review'||!invite.proofId||!SHA256_RE.test(fingerprint))throw new Problem(410,'This file review is no longer available.');
  const {projectId,proofId}=invite;
  const scoped=this.forOrganization(invite.organizationId);
  const proof=await scoped.db.collection('proofs').findOne(
   {...scoped.scope,projectId,_id:oid(proofId)},{projection:{fileRevisions:1,status:1}}
  );
  if(!proof||proof.status==='resolved')throw new Problem(410,'This proof is no longer open for review.');
  const files=await scoped.db.collection('projectFiles').find({
   ...scoped.currentProofFiles(projectId,proofId,proof.fileRevisions),currentFingerprint:fingerprint
  },{projection:{relativePath:1,currentRevision:1}}).toArray();
  const file=files.find(file=>hash(token+':'+file._id)===key);
  if(!file)throw new Problem(410,'This file has changed or is no longer available. Reopen the review guide.');
  const email=normalizeEmail(input.email);
  return scoped.submitPageFeedback(()=>scoped.visitorUser(email,input.name),projectId,projectFilePageUrl(file.relativePath),{
   title:input.title,description:input.description,requireChanges:input.requireChanges,separateIssue:input.separateIssue,
   review:token,environment:'review',
   fileFeedback:{fileId:String(file._id),fingerprint,revisionNumber:file.currentRevision,pin:filePinInput(input.pin)}
  });
 }
 async uploadGuestFeedback(projectId:string,page:string,input:any){
  const {title,description,name,separateIssue,requireChanges,review,fileFeedback,screenshot}=input;
  const invite=typeof review==='string'?await this.invitation(review):null;
  if(invite?.kind!=='review'||invite.organizationId!==this.organizationId||invite.projectId!==projectId||
     !invite.reviewPages?.includes(normalizeProofPage(page)))throw new Problem(410,'This file review is no longer available.');
  const id=reviewUploadId(page);
  if(!id||new URL(page).search||!(await this.reviewFileNames(projectId,[page]))[id])throw new Problem(403,'File is not available');
  const email=normalizeEmail(input.email);
  return this.submitPageFeedback(()=>this.visitorUser(email,name),projectId,normalizeProofPage(page),{
   title,description,name,email,separateIssue,requireChanges,review,fileFeedback,screenshot,environment:'review'
  });
 }
 async submitPageFeedback(author:User|(()=>Promise<User>),projectId:string,page:string,input:any){
  const separateIssue=input.separateIssue===true;
  const guest=typeof author==='function'||author.guest;
  const proof=separateIssue||(guest&&!input.review)?null:await this.findActiveProofForPage(projectId,page,input.review);
  if(guest&&input.review&&!separateIssue&&!proof){
   // A guide can close between validation and routing. Only legacy guides lack a proof.
   const invite=await this.invitation(input.review);
   if(invite?.kind!=='review'||invite.proofId)throw new Problem(410,'This proof is no longer open for review.');
  }
  if(proof&&!this.hasVisualFeedback(input)){
   const proofId=String(proof._id);
   const body=this.formatProofFeedbackComment(input.title,input.description,page,proof,input.fileFeedback?.fileId);
   const comment=await this.addProofComment(author,proofId,body,{
    action:input.requireChanges===true?'require_changes':undefined,
    ...(guest?{allowGuestAction:true,unverifiedAuthor:true}:{})
   });
   return {kind:'proof_comment',proofId,comment};
  }
  return this.createReport(author,{...input,projectId,page,proofId:proof?String(proof._id):null,separateIssue});
 }
 private defaultProofTitle(projectName:string,pages:string[],fileLabels:Record<string,string>){
  if(pages.length===1){
   const uploadId=reviewUploadId(pages[0]);
   if(uploadId&&fileLabels[uploadId])return fileLabels[uploadId];
   try{
    const parsed=new URL(pages[0]);
    const path=parsed.pathname&&parsed.pathname!=='/'?parsed.pathname:'';
    return `${parsed.hostname}${path}`.slice(0,200);
   }catch{
    return pages[0].slice(0,200);
   }
  }
  return `${projectName} review`.slice(0,200);
 }
 async nextProofNumber(){
  const key=`proof:${this.organizationId}`;
  const result=await retryUpsert(()=>this.db.collection<{_id:string;seq:number}>('counters').findOneAndUpdate(
   {_id:key},{$inc:{seq:1}},{upsert:true,returnDocument:'after'}
  ));
  return result!.seq;
 }
 private async prepareProofPages(projectId:string,rawPages:unknown,rawFileLabels:unknown,previousLabels?:Record<string,string>,allowEmpty=false){
  const list=rawPages===undefined&&allowEmpty?[]:rawPages;
  if(!Array.isArray(list)||(!allowEmpty&&list.length<1)||list.length>20)throw new Problem(400,'Provide 1–20 page URLs');
  if(!list.length)return {pages:[] as string[],fileLabels:{} as Record<string,string>};
  const pages=[...new Set<string>(list.map((value:unknown)=>{
   const page=canonicalPage(typeof value==='string'?reviewTarget(value):value);
   return normalizeProofPage(page);
  }))];
  const fileLabels=await this.reviewFileNames(projectId,pages);
  for(const page of pages){
   const id=reviewUploadId(page);
   if(id && (new URL(page).search || !Object.hasOwn(fileLabels,id)))throw new Problem(400,'Choose an uploaded file from this project');
  }
  // Preserve labels for retained files only. Caller-supplied keys must all be valid.
  for(const id of Object.keys(fileLabels)){
   if(previousLabels?.[id]&&!Object.hasOwn(rawFileLabels??{},id))fileLabels[id]=previousLabels[id];
  }
  if(rawFileLabels!==undefined){
   if(!rawFileLabels||typeof rawFileLabels!=='object'||Array.isArray(rawFileLabels))throw new Problem(400,'Invalid file labels');
   for(const [id,value] of Object.entries(rawFileLabels)){
    if(!Object.hasOwn(fileLabels,id))throw new Problem(400,'Choose a file in this review to label');
    const label=textInput(value,'file label',200,0);
    if(/[\x00-\x1f]/.test(label))throw new Problem(400,'Use a single line for each file label');
    if(label)fileLabels[id]=label;
   }
  }
  return {pages,fileLabels};
 }
 async createProof(user:User,input:any){
  if(user.guest)throw new Problem(403,'Account required');
  const project=await this.project(input.projectId);
  const projectId=String(project._id);
  const titleInput=textInput(input.title??'','proof title',200,0);
  const {pages,fileLabels}=await this.prepareProofPages(projectId,input.pages,input.fileLabels,undefined,Boolean(titleInput));
  if(Object.keys(fileLabels).length)requireAdmin(user);
  const notes=textInput(input.notes??'','review notes',2000,0);
  const title=titleInput||this.defaultProofTitle(project.name as string,pages,fileLabels);
  const now=new Date();
  const proofId=new ObjectId();
  const proofNumber=await this.nextProofNumber();
  const doc={
   ...this.scope,_id:proofId,projectId,proofNumber,title,notes,pages,fileLabels,
   invitationId:null as string|null,recipients:[] as string[],status:'open',
   assigneeId:null,assigneeIds:[],requiredApproverIds:[],approvals:[],
   createdBy:String(user._id),createdAt:now,updatedAt:now,stateVersion:1
  };
  await this.db.collection('proofs').insertOne(doc);
  return {...presentProof(doc),totalIssueCount:0,openIssueCount:0,openChangeCount:0};
 }
 async createReviewRequest(user:User,input:any){
  requireAdmin(user);
  let existingProof:Record<string,any>|null=null;
  if(input.proofId!==undefined&&input.proofId!==null&&input.proofId!==''){
   existingProof=await this.db.collection('proofs').findOne({...this.scope,_id:oid(String(input.proofId))});
   if(!existingProof)throw new Problem(404,'Proof not found');
   if(existingProof.status==='resolved')throw resolvedReviewError();
  }
  const project=await this.project(existingProof?existingProof.projectId:input.projectId);
  const projectId=String(project._id);
  let pages:string[],fileLabels:Record<string,string>,connectedFiles=false;
  if(existingProof){
   if(input.pages!==undefined||input.fileLabels!==undefined){
    throw new Problem(400,'Edit proof pages on the proof before requesting a review');
   }
   pages=existingProof.pages as string[];
   connectedFiles=!!await this.db.collection('projectFiles').findOne(
    this.currentProofFiles(projectId,String(existingProof._id),existingProof.fileRevisions),{projection:{_id:1}}
   );
   if(!pages.length&&!connectedFiles)throw new Problem(400,'Add at least one page or file to this proof before sending a review guide');
   fileLabels={...(existingProof.fileLabels||{})};
  }else{
   ({pages,fileLabels}=await this.prepareProofPages(projectId,input.pages,input.fileLabels));
  }
  if(!Array.isArray(input.recipients)||input.recipients.length<1||input.recipients.length>20)throw new Problem(400,'Provide 1–20 recipient emails');
  const recipients=[...new Set<string>(input.recipients.map(normalizeEmail))];
  const notes=textInput(input.notes!==undefined?input.notes:(existingProof?.notes??''),'review notes',2000,0);
  const titleInput=textInput(input.title??'','proof title',200,0);
  const title=existingProof?(existingProof.title as string):(titleInput||this.defaultProofTitle(project.name as string,pages,fileLabels));
  const fileCount=Object.keys(fileLabels).length;
  const filesOnly=fileCount===pages.length;
  const reviewMode=filesOnly?'files':'guide';
  const hours=input.hours??defaultReviewHours;
  if(hours!=='until-revoked'&&!reviewGuideDays.some(days=>hours===days*24))throw new Problem(400,'Choose 1, 3, 7, or 28 days, or Until revoked');
  const token=secret(),expiresAt=reviewExpiry(hours);
  const now=new Date();
  const proofId=existingProof?existingProof._id:new ObjectId();
  const proofNumber=existingProof?(existingProof.proofNumber as number):await this.nextProofNumber();
  const invitationId=new ObjectId();
  const proofStateVersion=existingProof?this.nextStateVersion(existingProof):1;
  const proofs=this.db.collection('proofs'),invitations=this.db.collection('invitations');
  // Publish version 1 only when the guide is attached, invalidating edits based on the draft.
  if(!existingProof){
   await proofs.insertOne({
    ...this.scope,_id:proofId,projectId,proofNumber,title,notes,pages,fileLabels,
    invitationId:null,recipients:[],status:'open',
    assigneeId:null,assigneeIds:[],requiredApproverIds:[],approvals:[],
    createdBy:String(user._id),createdAt:now,updatedAt:now,stateVersion:0
   });
  }
  try{
   await invitations.insertOne({
    ...this.scope,_id:invitationId,hash:hash(token),projectId,proofId:String(proofId),proofStateVersion,
    rules:recipients,expiresAt,createdAt:now,createdBy:user._id,
    kind:'review',reviewPages:pages,fileLabels,reviewNotes:notes,reviewMode,filesOnly,deliveries:[]
   });
  }catch(cause){
   if(!existingProof)await proofs.deleteOne({...this.scope,_id:proofId,stateVersion:0,invitationId:null});
   throw cause;
  }
  try{
   // A new proof can also be edited between its insert and publication of the guide.
   const attached=await proofs.updateOne(
    existingProof?this.workflowCasFilter(proofId,existingProof):{...this.scope,_id:proofId,stateVersion:0,invitationId:null},
    {$set:{invitationId:String(invitationId),stateVersion:proofStateVersion},$max:{updatedAt:now},$addToSet:{recipients:{$each:recipients}}}
   );
   if(!attached.matchedCount)throw new Problem(409,'The proof changed. Refresh it before requesting a review.');
  }catch(cause){
   await invitations.deleteOne({...this.scope,_id:invitationId});
   throw cause;
  }
  const invitation={id:String(invitationId),token,expiresAt};
  const pageLabels=pages.map(page=>{
   const id=reviewUploadId(page);
   return id?fileLabels[id]:page;
  });
  return {...invitation,proofId:String(proofId),proofNumber,title,projectName:project.name as string,visitorFeedback:project.visitorFeedback===true,pages,pageLabels,recipients,notes,uploadedFiles:fileCount>0,filesOnly,connectedFiles};
 }
 async recordReviewDelivery(id:string,email:string,status:'sent'|'captured'|'failed'){
  await this.db.collection('invitations').updateOne({...this.scope,_id:oid(id)},{$push:{deliveries:{email,status,at:new Date()}}} as any);
 }
 async invitation(token:string) {
  const invite=await this.db.collection('invitations').findOne({
   hash:hash(token),revokedAt:{$exists:false},
   $or:[{expiresAt:{$gt:new Date()}},{kind:'review',reviewMode:{$in:['guide','files']},expiresAt:{$type:'null'}}]
  });
  if(!invite||!await this.organizations.hasAccess(invite.organizationId))return null;
  if(invite.kind==='review'&&invite.proofId&&await this.forOrganization(invite.organizationId).isProofResolved(invite.proofId))return null;
  return invite;
 }
 private async visitorUser(email:string,name:unknown){
  if(email.endsWith('@guest.invalid'))throw new Problem(400,'Invalid email');
  const label=textInput(name??'','name',80,0)||'Guest';
  // Unverified input must never look up another team's account or contact.
  const contact=await retryUpsert(()=>this.db.collection<User & {organizationId:string}>('contacts').findOneAndUpdate(
   {...this.scope,email},{$setOnInsert:{role:'member',guest:true,name:label,contactEmail:email}},
   {upsert:true,returnDocument:'after'}));
  if(!contact)throw new Error('Could not save contact');
  return contact;
 }
 private async anonymousVisitorUser(name:unknown){
  const label=textInput(name??'','name',80,0)||'Guest';
  const _id=new ObjectId();
  const contact:User & {organizationId:string}={...this.scope,_id,email:`${_id}@guest.invalid`,role:'member',guest:true,name:label};
  await this.db.collection<User & {organizationId:string}>('contacts').insertOne(contact);
  return contact;
 }
 async updateProject(user:User,id:string,input:any){
  requireAdmin(user);await this.project(id);
  const changes:Record<string,unknown>={};
  if(input.memberEmails!==undefined){
   if(!Array.isArray(input.memberEmails)||input.memberEmails.length>100)throw new Problem(400,'Provide up to 100 member email addresses');
   changes.memberEmails=[...new Set(input.memberEmails.map(normalizeEmail))];
  }
  if(input.visitorFeedback!==undefined){
   if(typeof input.visitorFeedback!=='boolean')throw new Problem(400,'Choose whether visitor feedback is enabled');
   changes.visitorFeedback=input.visitorFeedback;
  }
  if(input.shareWebsiteIssues!==undefined){
   if(typeof input.shareWebsiteIssues!=='boolean')throw new Problem(400,'Choose whether to share website issues');
   changes.shareWebsiteIssues=input.shareWebsiteIssues;
  }
  if(input.requireVisitorEmail!==undefined){
   if(typeof input.requireVisitorEmail!=='boolean')throw new Problem(400,'Choose whether visitor email is required');
   changes.requireVisitorEmail=input.requireVisitorEmail;
  }
  if(!Object.keys(changes).length)throw new Problem(400,'No project settings provided');
  await this.db.collection('projects').updateOne({...this.scope,_id:oid(id)},{$set:changes});return this.project(id);
 }
 async setVisitorFeedback(user:User,id:string,enabled:unknown){
  return this.updateProject(user,id,{visitorFeedback:enabled});
 }
 async visitorProject(id:string){
  const project=await this.db.collection('projects').findOne({_id:oid(id),visitorFeedback:true});
  if(!project||!await this.organizations.hasAccess(project.organizationId))throw new Problem(404,'Visitor feedback is not available for this project');return project;
 }
 private widgetFilter(project:Document,projectId:string,origin:string){
  const portal=new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin;
  // Stored pages are canonical URLs. Match the whole authority before limiting results.
  const prefix=origin.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const page=new RegExp('^'+prefix+'/'+(origin===portal?'(?!(?:inbox|files)(?:/|\\?|$))':''));
  return {
   organizationId:project.organizationId,projectId,page,fileFeedback:{$exists:false},
   apiSubmitted:{$ne:true},proofId:null,environment:{$nin:['api','review']},status:{$ne:'resolved'},
   ...(project.shareWebsiteIssues===true?{}:{widgetPublic:true})
  };
 }
 async widgetIssues(id:string,currentPage:string){
  const project=await this.visitorProject(id);
  const origin=strictOrigin(new URL(currentPage).origin);
  const reports=this.db.collection('reports').find(this.widgetFilter(project,id,origin),
   {projection:{_id:1,page:1,title:1,feedbackNumber:1,pin:1}}).sort({createdAt:-1,_id:-1}).limit(200);
  function pageKey(value:string){
   const url=new URL(value);
   return url.origin+url.pathname;
  }
  const current=pageKey(currentPage);
  type WidgetPin={selector:string;x:number;y:number;width?:number;height?:number;scrollContent?:true;signature?:string};
  type Issue={id:string;title:string;feedbackNumber?:number;pin?:WidgetPin};
  const groups=new Map<string,Issue[]>([[current,[]]]);
  for await(const report of reports){
   const page=pageKey(report.page);
   if(!groups.has(page))groups.set(page,[]);
   const item:Issue={id:String(report._id),title:report.title};
   if(Number.isSafeInteger(report.feedbackNumber)&&report.feedbackNumber>0)item.feedbackNumber=report.feedbackNumber;
   const pin=this.widgetPin(report.pin);
   if(pin)item.pin=pin;
   groups.get(page)!.push(item);
  }
  return Array.from(groups,([page,issues])=>({page,issues,current:page===current}));
 }
 private widgetPin(raw:any){
  if(!raw||typeof raw.selector!=='string'||!raw.selector||typeof raw.x!=='number'||typeof raw.y!=='number')return undefined;
  const result:{selector:string;x:number;y:number;width?:number;height?:number;scrollContent?:true;signature?:string}={selector:raw.selector,x:raw.x,y:raw.y};
  if(typeof raw.width==='number'&&typeof raw.height==='number'&&raw.width>0&&raw.height>0){
   result.width=raw.width;result.height=raw.height;
   if(raw.scrollContent===true)result.scrollContent=true;
  }
  if(typeof raw.signature==='string'&&raw.signature)result.signature=raw.signature;
  return result;
 }
 private async widgetReport(projectId:string,reportId:string,origin:string|null){
  const project=await this.visitorProject(projectId);
  const report=await this.db.collection('reports').findOne({
   ...this.widgetFilter(project,projectId,strictOrigin(origin)),_id:oid(reportId)
  },{projection:{screenshot:0}});
  if(!report)throw new Problem(404,'Issue not found');
  return {project,report};
 }
 private widgetAuthorName(user:User|undefined,publicAuthorName?:unknown){
  if(typeof publicAuthorName==='string'&&publicAuthorName.trim())return publicAuthorName.trim();
  if(!user||user.guest)return 'Guest';
  const fullName=[user.firstName,user.lastName].filter(Boolean).join(' ').trim();
  return user.name||fullName||'Team member';
 }
 private sanitizeWidgetBody(body:string,mentions:any[]=[],accountsById=new Map<string,User>()){
  let result=body;
  if(mentions.length){
   const index=mentionIndex(mentions);
   if(index.size){
    const chunks:string[]=[];
    let cursor=0;
    for(const {start,text,key} of mentionTokens(result)){
     if(start<cursor)continue;
     const person:any=index.get(key);
     if(!person)continue;
     if(start>cursor)chunks.push(result.slice(cursor,start));
     const safe=person.guest
      ?'Guest'
      :this.widgetAuthorName(accountsById.get(person._id),
        [person.firstName,person.lastName].filter(Boolean).join(' ').trim()||undefined);
     chunks.push('@'+safe);
     cursor=start+text.length+1;
    }
    if(cursor>0){
     if(cursor<result.length)chunks.push(result.slice(cursor));
     result=chunks.join('');
    }
   }
  }
  return result
   .replace(/!\[[^\]]*\]\((?:https?:\/\/[^/\s)]+)?\/api\/comment-images\/[^)\s]+(?:\s+"[^"]*")?\)/g,'*[Image attached — view in inbox]*')
   .replace(/\/api\/comment-images\/[a-f0-9]{24}/gi,'[Image attached — view in inbox]')
   .replace(/@?[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/gi,'@Guest')
   .replace(/@user_[a-f0-9]{24}(?![a-f0-9])/gi,'@Team member');
 }
 async widgetIssueDetail(projectId:string,reportId:string,origin:string|null){
  const {project,report}=await this.widgetReport(projectId,reportId,origin);
  const scoped=this.forOrganization(project.organizationId);
  const filter={...scoped.scope,reportId};
  const commentsCol=this.db.collection('comments');
  const roots=(await commentsCol.aggregate([
   {$match:{...filter,parentId:null,deletedAt:null}},
   {$unionWith:{coll:'comments',pipeline:[
    {$match:{...filter,parentId:null,deletedAt:{$ne:null}}},
    {$lookup:{from:'comments',let:{root:{$toString:'$_id'}},pipeline:[
     {$match:{...filter,deletedAt:null,$expr:{$eq:['$parentId','$$root']}}},{$limit:1},{$project:{_id:1}}
    ],as:'children'}},{$match:{'children.0':{$exists:true}}},{$unset:'children'}
   ]}},
   {$sort:{createdAt:-1,_id:-1}},{$limit:300}
  ]).toArray()).reverse();
  const rootIds=roots.map(c=>String(c._id));
  const replies=rootIds.length
   ?await commentsCol.find({...filter,deletedAt:null,parentId:{$in:rootIds}},{projection:{projectId:0}}).sort({createdAt:1,_id:1}).limit(1000).toArray()
   :[];
  const allComments=[...roots,...replies];
  const rawIds=new Set<string>();
  if(!report.publicAuthorName&&typeof report.reporterId==='string'&&/^[a-f0-9]{24}$/.test(report.reporterId))rawIds.add(report.reporterId);
  for(const c of allComments){
   if(c.deletedAt)continue;
   if(!c.publicAuthorName&&typeof c.authorId==='string'&&/^[a-f0-9]{24}$/.test(c.authorId))rawIds.add(c.authorId);
   for(const m of c.mentions||[]){
    if(!m?.guest&&typeof m?._id==='string'&&/^[a-f0-9]{24}$/.test(m._id))rawIds.add(m._id);
   }
  }
  const accounts=rawIds.size?await scoped.directory([...rawIds].map(id=>oid(id)),false):[];
  const byId=new Map(accounts.map(u=>[String(u._id),u]));
  const pin=this.widgetPin(report.pin);
  return {
   id:String(report._id),
   title:report.title as string,
   description:typeof report.description==='string'?this.sanitizeWidgetBody(report.description):'',
   ...(Number.isSafeInteger(report.feedbackNumber)&&report.feedbackNumber>0?{feedbackNumber:report.feedbackNumber as number}:{}),
   createdAt:report.createdAt,
   authorName:this.widgetAuthorName(byId.get(report.reporterId),report.publicAuthorName),
   linkImages:true,
   ...(pin?{pin}:{}),
   comments:allComments.map(c=>({
    id:String(c._id),
    parentId:c.parentId??null,
    replyToId:c.replyToId??null,
    authorName:c.deletedAt?'':this.widgetAuthorName(byId.get(c.authorId),c.publicAuthorName),
    body:c.deletedAt?'':this.sanitizeWidgetBody(String(c.body||''),c.mentions||[],byId),
    deleted:Boolean(c.deletedAt),
    createdAt:c.createdAt,
    ...(c.editedAt&&!c.deletedAt?{editedAt:c.editedAt}:{}),
    linkImages:true
   }))
  };
 }
 async submitWidgetComment(projectId:string,reportId:string,input:any,origin:string|null){
  const {project,report}=await this.widgetReport(projectId,reportId,origin);
  const rawEmail=input.email;
  const hasEmail=rawEmail!==undefined&&rawEmail!==null&&(typeof rawEmail!=='string'||rawEmail.trim().length>0);
  if(!hasEmail&&project.requireVisitorEmail===true)throw new Problem(400,'Email is required');
  const email=hasEmail?normalizeEmail(rawEmail):null;
  if(email?.endsWith('@guest.invalid'))throw new Problem(400,'Invalid email');
  const publicAuthorName=textInput(input.name??'','name',80,0)||'Guest';
  const text=commentText(input.body);
  const replyToId=input.replyToId!==undefined&&input.replyToId!==null&&input.replyToId!==''?input.replyToId:undefined;
  const scoped=this.forOrganization(project.organizationId);
  const created=await scoped.addComment(
   ()=>email?scoped.visitorUser(email,input.name):scoped.anonymousVisitorUser(input.name),
   reportId,
   text,
   {unverifiedAuthor:true,publicAuthorName,skipMentions:true,report:presentReport(report),...(replyToId!==undefined?{replyToId}:{})}
  );
  return {
   ok:true,
   comment:{
    id:String(created._id),
    parentId:(created as any).parentId??null,
    replyToId:(created as any).replyToId??null,
    authorName:publicAuthorName,
    body:this.sanitizeWidgetBody(created.body),
    deleted:false,
    createdAt:created.createdAt,
    linkImages:true
   }
  };
 }
 async reviewProject(id:string,page:string,token:unknown){
  const invite=typeof token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(token)?await this.invitation(token):null;
  if(invite?.kind!=='review'||!['guide','visitor'].includes(invite.reviewMode)||invite.projectId!==id||
     reviewUploadId(page)||!invite.reviewPages?.includes(page)){
   throw new Problem(410,'This review has expired or is not available for this page.');
  }
  const project=await this.forOrganization(invite.organizationId).project(id);
  if(!canReviewPages(invite.reviewMode,project.visitorFeedback))throw new Problem(410,'This review is no longer available.');
  return project;
 }
 async submitReviewFeedback(id:string,input:any){
  const page=canonicalPage(input.page);
  const project=await this.reviewProject(id,page,input.review);
  const store=this.forOrganization(project.organizationId);
  const email=normalizeEmail(input.email);
  return store.submitPageFeedback(()=>store.visitorUser(email,input.name),id,page,{
   title:input.title,description:input.description,environment:'review',review:input.review,
   separateIssue:input.separateIssue,requireChanges:input.requireChanges
  });
 }
 async submitVisitorFeedback(id:string,input:any){
  const project=await this.visitorProject(id),page=canonicalPage(input.page);
  if(reviewUploadId(page))throw new Problem(400,'Invalid visitor page');
  const rawEmail=input.email;
  const hasEmail=rawEmail!==undefined&&rawEmail!==null&&(typeof rawEmail!=='string'||rawEmail.trim().length>0);
  if(!hasEmail&&project.requireVisitorEmail===true)throw new Problem(400,'Email is required');
  const email=hasEmail?normalizeEmail(rawEmail):null;
  const publicAuthorName=textInput(input.name??'','name',80,0)||'Guest';
  const title=textInput(input.title,'title',200),description=textInput(input.description??'','description',10000,0);
  const environment=visitorEnvironment(input.environment);
  const store=this.forOrganization(project.organizationId);
  return store.submitPageFeedback(()=>email?store.visitorUser(email,input.name):store.anonymousVisitorUser(input.name),id,page,{
   title,description,widgetPublic:input.widgetPublic===true,publicAuthorName,
   pin:input.pin,environment,screenshot:input.screenshot,screenshotPin:input.screenshotPin,viewport:input.viewport,
   separateIssue:input.separateIssue
  });
 }
 async portalExtensionCode(user:User,projectId:string) {
  if(user.guest||!await this.organizations.role(this.organizationId,user.email))throw new Problem(403,'Workspace sign-in required');
  if(!await this.organizations.hasAccess(this.organizationId))throw new Problem(402,'An active subscription is required.','SUBSCRIPTION_REQUIRED');
  await this.project(projectId);
  const token=secret(),expiresAt=new Date(Date.now()+7*86400e3);
  const invitation=await this.db.collection('invitations').insertOne({...this.scope,kind:'portal',hash:hash(token),projectId,rules:[user.email],createdBy:String(user._id),createdAt:new Date(),expiresAt});
  const code=randomInt(0,100000000).toString().padStart(8,'0');
  const codeExpiresAt=new Date(Date.now()+15*60e3);
  await retryUpsert(()=>this.db.collection<any>('extensionCodes').replaceOne({_id:hash(user.email)},
   {_id:hash(user.email),email:user.email,codeHash:this.codeHash(user.email,code),invitationId:invitation.insertedId,attempts:0,expiresAt:codeExpiresAt},{upsert:true}));
  return {email:user.email,code,expiresAt:codeExpiresAt,accessExpiresAt:expiresAt};
 }
 async requestExtensionCode(token:string,input:string) {
  const email=normalizeEmail(input),invite=await this.invitation(token);
  if(!invite||!grantsExtensionAccess(invite)||!approvedExtensionEmail(email,invite.rules))return null;
  const code=randomInt(0,100000000).toString().padStart(8,'0');
  // One current challenge per email, across invitations. Resends replace the old code.
  await retryUpsert(()=>this.db.collection<any>('extensionCodes').replaceOne({_id:hash(email)},
   {_id:hash(email),email,codeHash:this.codeHash(email,code),invitationId:invite._id,attempts:0,expiresAt:invite.expiresAt},{upsert:true}));
  return {code,expiresAt:invite.expiresAt};
 }
 async exchangeExtensionCode(input:string,code:string) {
  let email:string;try{email=normalizeEmail(input);}catch{return null;}
  if(typeof code!=='string'||!/^\d{8}$/.test(code))return null;
  const challenge=await this.claimCode('extensionCodes',hash(email),this.codeHash(email,code));
  if(!challenge)return null;
  const invite=await this.db.collection('invitations').findOne({_id:challenge.invitationId,expiresAt:{$gt:new Date()},revokedAt:{$exists:false}});
  if(!invite||!grantsExtensionAccess(invite)||!approvedExtensionEmail(email,invite.rules))return null;
  if(!await this.organizations.hasAccess(invite.organizationId))return null;
  if(invite.kind==='portal'&&!await this.organizations.role(invite.organizationId,email))return null;
  const user=await this.verifiedUser(email,'member');
  const token=secret(),id=new ObjectId();
  await this.db.collection('devices').insertOne({organizationId:invite.organizationId,_id:id,hash:hash(token),userId:user._id,email,invitationId:invite._id,projectId:invite.projectId,name:email+' · Chrome',createdAt:new Date(),expiresAt:invite.expiresAt});
  return {token,id:String(id),projectId:invite.projectId,expiresAt:invite.expiresAt};
 }
 async revokeInvitation(user:User,id:string) {
  requireAdmin(user);
  const result=await this.db.collection('invitations').updateOne({...this.scope,_id:oid(id)},{$set:{revokedAt:new Date()}});
  if(!result.matchedCount)throw new Problem(404,'Invitation not found');
  await this.db.collection('devices').deleteMany({...this.scope,invitationId:oid(id)});
 }
 async device(token:string) {
  const device=await this.db.collection('devices').findOne({hash:hash(token),expiresAt:{$gt:new Date()}});
  // Devices issued by the old shared pairing flow must sign in with an approved email.
  if(!device?.invitationId)return null;
  const invite=await this.db.collection('invitations').findOne({_id:device.invitationId,expiresAt:{$gt:new Date()},revokedAt:{$exists:false}});
  if(!invite||invite.organizationId!==device.organizationId)return null;
  if(!await this.organizations.hasAccess(device.organizationId))return null;
  if(invite.kind==='portal'&&!await this.organizations.role(device.organizationId,device.email))return null;
  return invite.projectId===device.projectId&&grantsExtensionAccess(invite)&&approvedExtensionEmail(device.email,invite.rules)?device:null;
 }
 private async activeExtensionInvitations(email?:string,projectId?:string){
  const query={
   ...this.scope,kind:{$ne:'portal'},expiresAt:{$gt:new Date()},revokedAt:{$exists:false},
   ...(projectId?{projectId}:{}),
   ...(email?{rules:{$in:[email,'@'+email.split('@')[1]]}}:{})
  };
  const invites=await this.db.collection('invitations').find(query,{
   projection:{projectId:1,rules:1,kind:1,reviewMode:1,reviewPages:1,filesOnly:1}
  }).toArray();
  return invites.filter(invite=>grantsExtensionAccess(invite));
 }
 // Legacy explicitly named extension reviewers keep their original access
 // only while paired there. This never grants portal membership or a role.
 private originalReviewer(email:string){
  return this.organizationId===ORIGINAL_ORG&&(process.env.EXTENSION_WORKSPACE_EMAILS||'')
   .split(',').some(value=>value.trim().toLowerCase()===email);
 }
 async extensionProjects(user:User,homeProjectId:string){
  if(this.originalReviewer(user.email)||await this.organizations.role(this.organizationId,user.email))return this.projects();
  const invitations=await this.activeExtensionInvitations(user.email);
  const ids=new Set([homeProjectId,...invitations.map(invite=>invite.projectId)]);
  return this.db.collection('projects').find({...this.scope,$or:[{_id:{$in:[...ids].map(id=>oid(id))}},{memberEmails:user.email}]}).toArray();
 }
 async listDevices(user:User) {
  return this.db.collection('devices').find(
   {...this.scope,...(user.role==='admin'?{}:{userId:user._id}),$or:[{expiresAt:null},{expiresAt:{$gt:new Date()}}]},
   {projection:{_id:1,kind:1,name:1,email:1,userId:1,createdAt:1,expiresAt:1}}
  ).sort({createdAt:-1,_id:-1}).toArray();
 }
 async revoke(user:User,id:string) {
  const result=await this.db.collection('devices').deleteOne({...this.scope,_id:oid(id),...(user.role==='admin'?{}:{userId:user._id})});
  if(!result.deletedCount)throw new Problem(404,'Device not found');
 }
 async createApiKey(user:User,input:any,kind:'api'|'mcp'|'personal'='api'){
  if(kind==='api')requireAdmin(user);
  else if(user.guest||!await this.organizations.role(this.organizationId,user.email))throw new Problem(403,'Organization membership required');
  const personal=kind==='personal';
  const name=textInput(input.name,'key name',personal?80:100);
  const projectId=input.projectId!==undefined&&input.projectId!==null&&input.projectId!==''?textInput(input.projectId,'project ID',24):null;
  if(projectId)await this.project(projectId);
  const scopes=apiKeyScopesInput(input.scopes);
  const expiresAt=personal?null:apiKeyExpiry(input.days);
  // OAuth permission records (mcp_) never act as bearer tokens.
  const token=personal?'pdm_'+randomBytes(24).toString('base64url'):(kind==='mcp'?'mcp_':'fnk_')+secret();
  const record:ApiKey={...this.scope,_id:new ObjectId(),name,prefix:token.slice(0,12),hash:hash(token),projectId,scopes,createdBy:user._id,createdAt:new Date(),expiresAt,lastUsedAt:null};
  const keys=this.db.collection<ApiKey>('apiKeys');
  if(personal){
   const used=new Set(await keys.distinct('mcpSlot',{...this.scope,createdBy:user._id,mcpSlot:{$exists:true}}));
   for(let slot=0;slot<20;slot++){
    if(used.has(slot))continue;
    try{
     await keys.insertOne({...record,mcpSlot:slot});
     const {hash:_,...key}=record;
     return {key,token};
    }catch(error){
     const duplicate=error as {code?:number;keyPattern?:{mcpSlot?:number}};
     if(duplicate.code!==11000||!duplicate.keyPattern?.mcpSlot)throw error;
    }
   }
   throw new Problem(409,'You can have up to 20 active MCP keys. Revoke one before creating another.');
  }
  await keys.insertOne(record);
  const {hash:_,...key}=record;
  return {key,token};
 }
 async listMcpKeys(user:User,organization=false){
  if(organization)requireAdmin(user);
  return this.db.collection<ApiKey>('apiKeys').find(
   {...this.scope,...(organization?{}:{createdBy:user._id}),prefix:/^pdm_/,mcpSlot:{$exists:true},
    revokedAt:{$exists:false},$or:[{expiresAt:null},{expiresAt:{$gt:new Date()}}]},
   {projection:{hash:0,mcpSlot:0}}
  ).sort({_id:-1}).toArray();
 }
 async revokeMcpKey(user:User,id:string){
  const result=await this.db.collection<ApiKey>('apiKeys').updateOne(
   {...this.scope,...(user.role==='admin'?{prefix:/^(pdm|mcp)_/}:{prefix:/^pdm_/,createdBy:user._id}),
    _id:oid(id),revokedAt:{$exists:false}},
   {$set:{revokedAt:new Date()},$unset:{mcpSlot:''}}
  );
  if(!result.matchedCount)throw new Problem(404,'MCP key not found');
 }
 async listApiKeys(user:User,kind:string|null=null,organization=false){
  if(organization||kind!=='mcp')requireAdmin(user);
  const oauth={prefix:/^mcp_/,...(organization?{}:{createdBy:user._id})};
  const rest={prefix:{$not:/^(mcp|pdm)_/}};
  const filter=kind==='mcp'?oauth:kind==='api'?rest:{$or:[oauth,rest]};
  return this.managementRecords<ApiKey>('apiKeys',filter,{hash:0});
 }
 async listReviewGuides(user:User){
  requireAdmin(user);
  const guides=await this.managementRecords<ReviewGuideRecord>('invitations',{kind:'review'},{
   projectId:1,rules:1,expiresAt:1,revokedAt:1,createdAt:1,reviewPages:1,fileLabels:1
  });
  const ids=new Set<string>();
  for(const guide of guides)for(const page of guide.reviewPages??[]){
   const id=reviewUploadId(page);
   if(id)ids.add(id);
  }
  const files=ids.size?await this.db.collection('uploads').find(
   {...this.scope,_id:{$in:[...ids].map(oid)}},{projection:{projectId:1,name:1}}
  ).toArray():[];
  const names=new Map(files.map(file=>[file.projectId+'/'+file._id,file.name]));
  return guides.map(({reviewPages=[],fileLabels,...guide})=>({
   ...guide,targets:reviewPages.map((page:string)=>{
    const id=reviewUploadId(page);
    if(!id)return page;
    const name=names.get(guide.projectId+'/'+id),label=fileLabels?.[id];
    return (name&&label&&name!==label?label+' ('+name+')':name||label||'Uploaded file')+' · '+id.slice(-6);
   })
  }));
 }
 // Limit history independently so older live credentials remain revocable.
 private async managementRecords<T extends Record<string,any>>(collection:string,filter:Record<string,unknown>,projection:Record<string,number>){
  const active={revokedAt:null,$or:[{expiresAt:null},{expiresAt:{$gt:new Date()}}]};
  const records=this.db.collection(collection);
  const query={...this.scope,...filter};
  const [live,past]=await Promise.all([
   records.find<T>({$and:[query,active]},{projection}).sort({createdAt:-1,_id:-1}).toArray(),
   records.find<T>({...query,$nor:[active]},{projection}).sort({createdAt:-1,_id:-1}).limit(200).toArray()
  ]);
  return [...new Map([...live,...past].map(item=>[String(item._id),item])).values()];
 }
 async revokeApiKey(user:User,id:string){
  const filter=user.role==='admin'?{}:{prefix:/^mcp_/,createdBy:user._id};
  const result=await this.db.collection<ApiKey>('apiKeys').updateOne({...this.scope,...filter,_id:oid(id),revokedAt:{$exists:false}},{$set:{revokedAt:new Date()},$unset:{mcpSlot:''}});
  if(!result.matchedCount)throw new Problem(404,'API key not found');
 }
 async authenticateApiKey(rawToken:string,mcpResource?:string){
  const now=new Date();
  let filter;
  const personal=!!mcpResource&&/^pdm_[A-Za-z0-9_-]{32}$/.test(rawToken);
  const oauth=!!mcpResource&&/^fnm_[A-Za-z0-9_-]{43}$/.test(rawToken);
  if(/^fnk_[A-Za-z0-9_-]{43}$/.test(rawToken)){
   filter={hash:hash(rawToken)};
  }else if(personal){
   filter={hash:hash(rawToken),mcpSlot:{$exists:true}};
  }else if(oauth){
   const grant=await this.db.collection('mcpGrants').findOne({accessHash:hash(rawToken),resource:mcpResource,accessUntil:{$gt:now}});
   if(!grant)return null;
   filter={_id:grant.keyId,prefix:/^mcp_/};
  }else return null;
  const keys=this.db.collection<ApiKey>('apiKeys');
  const apiKey=await keys.findOne(
   {...filter,revokedAt:{$exists:false},$or:[{expiresAt:null},{expiresAt:{$gt:now}}]},
   {projection:{hash:0,mcpSlot:0}}
  );
  if(!apiKey)return null;
  const creator=await this.db.collection<User>('users').findOne({_id:apiKey.createdBy});
  if(!creator||creator.guest||creator.mergedInto)return null;
  const role=await this.organizations.role(apiKey.organizationId,creator.email);
  if(!role||(!personal&&!oauth&&role!=='admin'))return null;
  if(!await this.organizations.hasAccess(apiKey.organizationId))throw new Problem(402,'An active subscription is required.','SUBSCRIPTION_REQUIRED');
  const user={...await this.ensureProfile(creator),role};
  apiKey.lastUsedAt=now;
  const touch=keys.updateOne({_id:apiKey._id},{$max:{lastUsedAt:now}});
  if(mcpResource)void touch.catch(()=>{});else await touch;
  return {apiKey,user,store:this.forOrganization(apiKey.organizationId)};
 }
 private async resolveAssigneeIds(input:any,allowEmails=true):Promise<string[]|undefined>{
  const keys=allowEmails?(['assigneeIds','assigneeEmails','assigneeId','assigneeEmail'] as const):(['assigneeIds','assigneeId'] as const);
  const present=keys.filter(key=>input[key]!==undefined);
  if(!present.length)return undefined;
  if(present.length>1)throw new Problem(400,allowEmails?'Provide only one of assigneeIds, assigneeEmails, assigneeId, or assigneeEmail':'Provide either assigneeIds or assigneeId, not both');
  const members=await this.memberEmails();
  const key=present[0];
  const value=input[key];
  if(key==='assigneeIds'){
   if(value===null)return [];
   if(!Array.isArray(value)||value.length>20)throw new Problem(400,'Provide up to 20 assignees');
   const ids:string[]=[];
   for(const item of value){
    if(typeof item!=='string')throw new Problem(400,'Invalid assignee ID');
    const id=String(oid(item));
    if(!ids.includes(id))ids.push(id);
   }
   if(!ids.length)return [];
   const found=await this.db.collection<User>('users').find({_id:{$in:ids.map(id=>oid(id))},email:{$in:members},guest:{$ne:true}},{projection:{_id:1}}).toArray();
   if(found.length!==ids.length)throw new Problem(400,'Unknown assignee');
   return ids;
  }
  if(key==='assigneeEmails'){
   if(value===null)return [];
   if(!Array.isArray(value)||value.length>20)throw new Problem(400,'Provide up to 20 assignees');
   const emails:string[]=[];
   for(const item of value){
    const email=normalizeEmail(item);
    if(!emails.includes(email))emails.push(email);
   }
   if(!emails.length)return [];
   const found=await this.db.collection<User>('users').find({email:{$in:emails.filter(email=>members.includes(email))},guest:{$ne:true}},{projection:{_id:1,email:1}}).toArray();
   const byEmail=new Map(found.map(u=>[u.email,String(u._id)]));
   const ids:string[]=[];
   for(const email of emails){
    const id=byEmail.get(email);
    if(!id)throw new Problem(400,'Unknown assignee');
    ids.push(id);
   }
   return ids;
  }
  if(key==='assigneeId'){
   if(value===null||value==='')return [];
   const assignee=await this.db.collection<User>('users').findOne({_id:oid(value),email:{$in:members},guest:{$ne:true}},{projection:{_id:1}});
   if(!assignee)throw new Problem(400,'Unknown assignee');
   return [String(assignee._id)];
  }
  if(key==='assigneeEmail'){
   if(value===null||value==='')return [];
   const email=normalizeEmail(value);
   if(!members.includes(email))throw new Problem(400,'Unknown assignee');
   const assignee=await this.db.collection<User>('users').findOne({email,guest:{$ne:true}},{projection:{_id:1}});
   if(!assignee)throw new Problem(400,'Unknown assignee');
   return [String(assignee._id)];
  }
  return undefined;
 }
 private async resolveRequiredApproverIds(input:any,allowEmails=true):Promise<string[]|undefined>{
  const keys=allowEmails?(['requiredApproverIds','requiredApproverEmails'] as const):(['requiredApproverIds'] as const);
  const present=keys.filter(key=>input[key]!==undefined);
  if(!present.length)return undefined;
  if(present.length>1)throw new Problem(400,'Provide only one of requiredApproverIds or requiredApproverEmails');
  const key=present[0];
  const value=input[key];
  if(key==='requiredApproverIds'){
   if(value===null)return [];
   if(!Array.isArray(value)||value.length>20)throw new Problem(400,'Provide up to 20 required approvers');
   const ids:string[]=[];
   for(const item of value){
    if(typeof item!=='string')throw new Problem(400,'Invalid required approver ID');
    const id=String(oid(item));
    if(!ids.includes(id))ids.push(id);
   }
   return ids;
  }
  if(key==='requiredApproverEmails'){
   if(value===null)return [];
   if(!Array.isArray(value)||value.length>20)throw new Problem(400,'Provide up to 20 required approvers');
   const emails:string[]=[];
   for(const item of value){
    const email=normalizeEmail(item);
    if(!emails.includes(email))emails.push(email);
   }
   if(!emails.length)return [];
   const members=await this.memberEmails();
   const found=await this.db.collection<User>('users').find({email:{$in:emails.filter(email=>members.includes(email))},guest:{$ne:true}},{projection:{_id:1,email:1}}).toArray();
   const byEmail=new Map(found.map(u=>[u.email,String(u._id)]));
   const ids:string[]=[];
   for(const email of emails){
    const id=byEmail.get(email);
    if(!id)throw new Problem(400,'Unknown required approver');
    ids.push(id);
   }
   return ids;
  }
  return undefined;
 }
 async externalProjects(apiKey:ApiKey){
  const filter=apiKey.projectId?{...this.scope,_id:oid(apiKey.projectId)}:this.scope;
  return this.db.collection('projects').find(filter).sort({createdAt:-1,_id:-1}).toArray();
 }
 async externalIssue(apiKey:ApiKey,id:string){
  const report=await this.report(id);
  if(apiKey.projectId&&report.projectId!==apiKey.projectId)throw new Problem(403,'API key is restricted to a different project','PROJECT_FORBIDDEN');
  return report;
 }
 async createExternalIssue(apiKey:ApiKey,creator:User,input:any,idempotencyKey?:string){
  let projectId:string;
  const requestedProject=input.projectId!==undefined&&input.projectId!==null&&input.projectId!==''?textInput(input.projectId,'projectId',24):undefined;
  if(apiKey.projectId){
   if(requestedProject&&requestedProject!==apiKey.projectId)throw new Problem(403,'API key is restricted to a different project','PROJECT_FORBIDDEN');
   projectId=apiKey.projectId;
  }else{
   if(!requestedProject)throw new Problem(400,'projectId is required for workspace-wide API keys','PROJECT_REQUIRED');
   projectId=requestedProject;
  }
  await this.project(projectId);
  const rawExternalId=input.externalId!==undefined&&input.externalId!==null&&input.externalId!==''?input.externalId:idempotencyKey;
  const externalId=rawExternalId!==undefined&&rawExternalId!==null&&rawExternalId!==''?textInput(rawExternalId,'externalId',200):undefined;
  if(externalId){
   const existing=await this.db.collection('reports').findOne({...this.scope,projectId,externalId},{projection:{screenshot:0}});
   if(existing)return {report:presentReport(existing),created:false};
  }
  const rawPage=input.page!==undefined&&input.page!==null&&input.page!==''?input.page:(input.url!==undefined&&input.url!==null&&input.url!==''?input.url:undefined);
  const reportId=new ObjectId();
  const page=canonicalPage(rawPage??new URL('/inbox/'+reportId,process.env.APP_ORIGIN||'http://localhost:5173').href);
  const environment=input.environment!==undefined&&input.environment!==null&&input.environment!==''?textInput(input.environment,'environment',80):'api';
  const source=input.source!==undefined&&input.source!==null&&input.source!==''?textInput(input.source,'source',60):undefined;
  const externalUrl=optionalExternalUrl(input.externalUrl);
  const metadata=metadataInput(input.metadata);
  let status='open';
  if(input.status!==undefined&&input.status!==null&&input.status!==''){
   if(!isStatus(input.status))throw new Problem(400,'Invalid status');
   status=input.status;
  }
  const assigneeIds=(await this.resolveAssigneeIds(input,true))??[];
  const assigneeId=assigneeIds[0]??null;
  const requiredApproverIds=(await this.resolveRequiredApproverIds(input,true))??[];
  if(requiredApproverIds.some(id=>!assigneeIds.includes(id))){
   throw new Problem(400,'Required approvers must be assigned to the issue');
  }
  if(status==='resolved'&&requiredApproverIds.length){
   throw new Problem(409,`Approval is required before this issue can be resolved (waiting on ${requiredApproverIds.length} ${requiredApproverIds.length===1?'approver':'approvers'})`,'APPROVAL_REQUIRED');
  }
  let reporterResolver:User|(()=>Promise<User>)=creator;
  if(input.reporter!==undefined&&input.reporter!==null){
   if(typeof input.reporter!=='object'||Array.isArray(input.reporter))throw new Problem(400,'reporter must be an object with email and optional name');
   const email=normalizeEmail(input.reporter.email);
   reporterResolver=()=>this.visitorUser(email,input.reporter.name);
  }else if(input.reporterEmail!==undefined&&input.reporterEmail!==null&&input.reporterEmail!==''){
   const email=normalizeEmail(input.reporterEmail);
   reporterResolver=()=>this.visitorUser(email,input.reporterName);
  }
  const report:any={...this.scope,_id:reportId,projectId,page,environment,title:textInput(input.title,'title',200),description:textInput(input.description??'','description',10000,0),pin:pinInput(input.pin),status,assigneeId,assigneeIds,requiredApproverIds,approvals:[],createdAt:new Date(),updatedAt:new Date(),apiSubmitted:true,apiKeyId:String(apiKey._id)};
  if(source)report.source=source;
  if(externalId)report.externalId=externalId;
  if(externalUrl)report.externalUrl=externalUrl;
  if(metadata)report.metadata=metadata;
  if(input.pdfPin!==undefined){if(!page.startsWith('file:'))throw new Problem(400,'PDF pins require a local file URL');report.pdfPin=pdfPinInput(input.pdfPin);}
  const {screenshot,...capture}=screenshotInput(input,report.pdfPin);
  Object.assign(report,capture);
  report.visitorSubmitted=typeof reporterResolver==='function';
  const reporterUser=typeof reporterResolver==='function'?await reporterResolver():reporterResolver;
  report.reporterId=String(reporterUser._id);
  report.feedbackNumber=await this.nextFeedbackNumber(projectId,page);
  try{
   await withStorage(this,screenshot?.length()??0,()=>this.db.collection('reports').insertOne({...report,...(screenshot?{screenshot}:{})}));
  }catch(error){
   if(isDuplicateKey(error)&&externalId){
    const existing=await this.db.collection('reports').findOne({...this.scope,projectId,externalId},{projection:{screenshot:0}});
    if(existing)return {report:presentReport(existing),created:false};
   }
   throw error;
  }
  const initialEvents:Record<string,unknown>[]=[];
  if(assigneeIds.length){
   initialEvents.push({
    ...this.scope,reportId:String(report._id),authorId:String(creator._id),createdAt:report.createdAt,
    kind:'assignment',added:assigneeIds,removed:[],apiSubmitted:true
   });
  }
  if(requiredApproverIds.length){
   initialEvents.push({
    ...this.scope,reportId:String(report._id),authorId:String(creator._id),createdAt:report.createdAt,
    kind:'approval_requirement',added:requiredApproverIds,removed:[],apiSubmitted:true
   });
  }
  if(initialEvents.length){
   await this.db.collection('reportActivity').insertMany(initialEvents);
  }
  const actorId=String(creator._id);
  await this.notifyAssignments(assigneeIds,actorId,report,report.createdAt);
  await this.notifyNewIssue(report);
  return {report:presentReport(report),created:true};
 }
 async listExternalIssues(apiKey:ApiKey,params:URLSearchParams){
  const scoped=new URLSearchParams(params);
  if(apiKey.projectId){
   const requested=scoped.get('projectId');
   if(requested&&requested!==apiKey.projectId)throw new Problem(403,'API key is restricted to a different project','PROJECT_FORBIDDEN');
   scoped.set('projectId',apiKey.projectId);
  }
  return this.reportPage(scoped);
 }
 async reportCount(){
  return this.db.collection('reports').countDocuments(this.scope);
 }
 async reportPage(scoped:URLSearchParams){
  const offset=Number(scoped.get('offset')||0);
  if(!Number.isSafeInteger(offset)||offset<0||offset>100_000)throw new Problem(400,'Invalid offset');
  const rawLimit=scoped.get('limit');
  const limit=rawLimit===null||rawLimit===''?50:Number(rawLimit);
  if(!Number.isSafeInteger(limit)||limit<1||limit>200)throw new Problem(400,'Limit must be between 1 and 200');
  const filter={...reportFilter(scoped),...this.scope};
  const [reports,total]=await Promise.all([
   this.db.collection('reports').find(filter,{projection:{screenshot:0}}).sort({createdAt:-1,_id:-1}).skip(offset).limit(limit).toArray(),
   this.db.collection('reports').countDocuments(filter)
  ]);
  return {reports:reports.map(presentReport),total,limit,offset};
 }
 async updateExternalIssue(apiKey:ApiKey,creator:User,id:string,input:any){
  await this.externalIssue(apiKey,id);
  const assigneeIds=await this.resolveAssigneeIds(input,true);
  const requiredApproverIds=await this.resolveRequiredApproverIds(input,true);
  const payload:Record<string,unknown>={};
  if(input.status!==undefined)payload.status=input.status;
  if(assigneeIds!==undefined)payload.assigneeIds=assigneeIds;
  if(requiredApproverIds!==undefined)payload.requiredApproverIds=requiredApproverIds;
  if(input.pdfPin!==undefined)payload.pdfPin=input.pdfPin;
  if(input.screenshotPin!==undefined)payload.screenshotPin=input.screenshotPin;
  if(!Object.keys(payload).length)throw new Problem(400,'Provide status or assignees to update');
  return this.updateReport(creator,id,payload,true);
 }
 async setExternalApproval(apiKey:ApiKey,creator:User,id:string,approved:unknown){
  await this.externalIssue(apiKey,id);
  return this.setApproval(creator,id,approved,true);
 }
 async addExternalComment(apiKey:ApiKey,creator:User,id:string,input:any){
  await this.externalIssue(apiKey,id);
  const body=commentText(input.body);
  let author:User=creator;
  if(input.author!==undefined&&input.author!==null){
   if(typeof input.author!=='object'||Array.isArray(input.author))throw new Problem(400,'author must be an object with email and optional name');
   const email=normalizeEmail(input.author.email);
   author=await this.visitorUser(email,input.author.name);
  }
  return this.addComment(author,id,body,{apiSubmitted:true,unverifiedAuthor:input.author!=null});
 }
 async updateExternalScreenshot(apiKey:ApiKey,creator:User,id:string,input:Record<string,unknown>){
  await this.externalIssue(apiKey,id);
  const saved=await this.updateScreenshot(creator,id,input,'mcp');
  return 'created' in saved?saved:{...saved,created:true};
 }
 async createReport(user:User|(()=>Promise<User>),input:any) {
  const projectId=textInput(input.projectId,'project ID',24);await this.project(projectId);
  let fileFeedback:Record<string,unknown>|undefined;
  let page:string;
  if(input.fileFeedback!==undefined&&input.fileFeedback!==null){
   if(typeof input.fileFeedback!=='object'||Array.isArray(input.fileFeedback))throw new Problem(400,'Invalid file feedback metadata');
   const fileId=textInput(input.fileFeedback.fileId,'file ID',24);
   const pin=filePinInput(input.fileFeedback.pin);
   if(input.fileFeedback.source==='upload'){
    const upload=await this.db.collection('uploads').findOne({...this.scope,projectId,_id:oid(fileId)},{projection:{bytes:0}});
    if(!upload)throw new Problem(404,'Uploaded file not found');
    const descriptor=classifyFile(String(upload.name||''),String(upload.type||''));
    fileFeedback={
     source:'upload',
     fileId:String(upload._id),
     relativePath:String(upload.name||'Uploaded file'),
     fingerprint:'',
     revisionNumber:1,
     mediaKind:descriptor.kind,
     mimeType:String(upload.type||'application/octet-stream'),
     ...(pin?{pin}:{})
    };
    page=uploadPageUrl(fileId);
   }else{
    const file=await this.db.collection('projectFiles').findOne({...this.scope,projectId,_id:oid(fileId)});
    if(!file)throw new Problem(404,'Project file not found');
    let revisionNumber=typeof file.currentRevision==='number'?file.currentRevision:1;
    if(input.fileFeedback.revisionNumber!==undefined&&input.fileFeedback.revisionNumber!==null){
     if(!Number.isSafeInteger(input.fileFeedback.revisionNumber)||input.fileFeedback.revisionNumber<1||input.fileFeedback.revisionNumber>revisionNumber){
      throw new Problem(400,'Invalid file revision number');
     }
     revisionNumber=input.fileFeedback.revisionNumber;
    }
    let fingerprint=String(file.currentFingerprint||'');
    if(input.fileFeedback.fingerprint!==undefined&&input.fileFeedback.fingerprint!==null&&input.fileFeedback.fingerprint!==''){
     if(typeof input.fileFeedback.fingerprint!=='string'||!SHA256_RE.test(input.fileFeedback.fingerprint))throw new Problem(400,'Invalid file fingerprint');
     fingerprint=input.fileFeedback.fingerprint;
    }
    fileFeedback={
     fileId:String(file._id),
     ...(file.connectionId?{connectionId:String(file.connectionId)}:{}),
     ...(file.proofId?{proofId:String(file.proofId)}:{}),
     relativePath:file.relativePath,
     fingerprint,
     revisionNumber,
     mediaKind:file.mediaKind,
     mimeType:file.mimeType,
     ...(pin?{pin}:{})
    };
    page=projectFilePageUrl(file.relativePath);
   }
  }else{
   page=canonicalPage(input.page);
  }
  let proofId:string|null=null;
  const requestedProofId=input.proofId!==undefined&&input.proofId!==null&&input.proofId!==''
   ?input.proofId
   :(input.proofId!==null&&input.separateIssue!==true&&fileFeedback?.proofId?fileFeedback.proofId:undefined);
  let linkedProof;
  if(requestedProofId!==undefined){
   if(typeof requestedProofId!=='string')throw new Problem(400,'Invalid proof ID');
   const proof=await this.db.collection('proofs').findOne({...this.scope,_id:oid(requestedProofId),projectId},{projection:{status:1,fileRevisions:1}});
   if(!proof)throw new Problem(404,'Proof not found');
   if(proof.status==='resolved')throw resolvedProofLinkError();
   linkedProof=proof;
  }else if(input.proofId!==null&&input.separateIssue!==true){
   linkedProof=await this.findActiveProofForPage(projectId,page);
  }
  if(linkedProof){
   proofId=String(linkedProof._id);
   if(fileFeedback?.source==='upload'){
    const revision=linkedProof.fileRevisions?.find((rev:ProofFileRevision)=>rev.fileId===fileFeedback.fileId);
    if(revision)fileFeedback.revisionNumber=revision.number;
   }
  }
  const environment=fileFeedback&&(!input.environment||!String(input.environment).trim())?'files':textInput(input.environment,'environment',80);
  const report:any={...this.scope,_id:new ObjectId(),projectId,proofId,page,environment,title:textInput(input.title,'title',200),description:textInput(input.description??'','description',10000,0),pin:pinInput(input.pin),status:'open',assigneeId:null,assigneeIds:[],requiredApproverIds:[],approvals:[],createdAt:new Date(),updatedAt:new Date()};
  const clientMutationId=input.clientMutationId!==undefined&&input.clientMutationId!==null&&input.clientMutationId!==''
   ?textInput(input.clientMutationId,'clientMutationId',200):undefined;
  if(clientMutationId){
   const existing=await this.db.collection('reports').findOne({...this.scope,projectId,clientMutationId},{projection:{screenshot:0}});
   if(existing)return presentReport(existing);
  }
  if(fileFeedback)report.fileFeedback=fileFeedback;
  if(input.pdfPin!==undefined){if(!page.startsWith('file:'))throw new Problem(400,'PDF pins require a local file URL');report.pdfPin=pdfPinInput(input.pdfPin);}
  const filePin=fileFeedback?.pin as {x:number;y:number;width?:number;height?:number}|undefined;
  const fileShotInput=filePin&&input.screenshot&&input.screenshotPin===undefined&&(fileFeedback?.mediaKind==='pdf'||fileFeedback?.mediaKind==='image')
   ?{...input,screenshotPin:{x:filePin.x,y:filePin.y,...(filePin.width!==undefined&&filePin.height!==undefined?{width:filePin.width,height:filePin.height}:{})}}
   :input;
  const {screenshot,...capture}=screenshotInput(fileShotInput,report.pdfPin);
  Object.assign(report,capture);
  report.visitorSubmitted=typeof user==='function';
  if(report.visitorSubmitted&&input.widgetPublic===true)report.widgetPublic=true;
  if(report.visitorSubmitted&&typeof input.publicAuthorName==='string'&&input.publicAuthorName)report.publicAuthorName=input.publicAuthorName;
  if(typeof user==='function')user=await user();
  report.reporterId=String(user._id);
  report.feedbackNumber=fileFeedback&&fileFeedback.source!=='upload'
   ?await this.nextFileFeedbackNumber(projectId,String(fileFeedback.fileId),page)
   :await this.nextFeedbackNumber(projectId,page);
  // Binary is embedded in the same bounded document: report and screenshot are atomic.
  try{
   await withStorage(this,screenshot?.length()??0,async()=>{
    await this.db.collection('reports').insertOne({...report,...(clientMutationId?{clientMutationId}:{}),...(screenshot?{screenshot}:{})});
    if(proofId&&await this.isProofResolved(proofId)){
     // A proof may have closed after the lookup but before insertion.
     const undo=await this.db.collection('reports').deleteOne({...this.scope,_id:report._id,proofId,status:'open',stateVersion:{$exists:false}});
     if(undo.deletedCount)throw resolvedProofLinkError();
    }
   });
  }catch(error){
   if(isDuplicateKey(error)&&clientMutationId){
    const existing=await this.db.collection('reports').findOne({...this.scope,projectId,clientMutationId},{projection:{screenshot:0}});
    if(existing)return presentReport(existing);
   }
   throw error;
  }
  await this.notifyNewIssue(report);
  return report;
 }
 private async isProofResolved(proofId:string){
  return Boolean(await this.db.collection('proofs').findOne({...this.scope,_id:oid(proofId),status:'resolved'},{projection:{_id:1}}));
 }
 async reports(params:URLSearchParams) {
  const offset=Number(params.get('offset')||0);if(!Number.isSafeInteger(offset)||offset<0||offset>100_000)throw new Problem(400,'Invalid report offset');
  return (await this.db.collection('reports').find({...reportFilter(params),...this.scope},{projection:{screenshot:0}}).sort({createdAt:-1,_id:-1}).skip(offset).limit(200).toArray()).map(presentReport);
 }
 async report(id:string) {
  const report=await this.db.collection('reports').findOne({...this.scope,_id:oid(id)},{projection:{screenshot:0}});if(!report)throw new Problem(404,'Report not found');
  return presentReport(report);
 }
 async detail(id:string) {
  return {report:await this.report(id),...await this.reportComments(id)};
 }
 async reportActivity(id:string,offset=0,limit=300,focus?:string|null) {
  return this.activityTimeline('report',id,offset,limit,focus);
 }
 private async activityTimeline(kind:Workflow,id:string,offset:number,limit:number,focus?:string|null){
  const {comments,activity:eventsCollection,key}=workflows[kind];
  // The merged timeline sorts offset + limit rows in each branch before paging.
  const maxOffset=100_000;
  if(!Number.isSafeInteger(offset)||offset<0||offset>maxOffset)throw new Problem(400,'Invalid activity offset');
  if(!Number.isSafeInteger(limit)||limit<1||limit>300)throw new Problem(400,'Invalid activity limit');
  const collection=this.db.collection(comments);
  const filter={...this.scope,[key]:id};
  // Page changes and root comments together, then attach a bounded set of replies.
  const sort={createdAt:-1,_id:-1};
  // Keep stripped roots durable so a reply racing deletion always has an anchor.
  // Only deleted roots with surviving replies take up a place in the timeline.
  const rootsPipeline=[
   {$match:{...filter,parentId:null,deletedAt:null}},
   {$unionWith:{coll:comments,pipeline:[
    {$match:{...filter,parentId:null,deletedAt:{$ne:null}}},
    {$lookup:{from:comments,let:{root:{$toString:'$_id'}},pipeline:[
     {$match:{...filter,deletedAt:null,$expr:{$eq:['$parentId','$$root']}}},{$limit:1},{$project:{_id:1}}
    ],as:'children'}},{$match:{'children.0':{$exists:true}}},{$unset:'children'}
   ]}}
  ];
  if(focus&&/^[a-f0-9]{24}$/.test(focus)){
   const target=await collection.findOne({...filter,_id:oid(focus)});
   const root=target?.parentId?await collection.findOne({...filter,_id:oid(target.parentId)}):target;
   if(root){
    const newer={$or:[{createdAt:{$gt:root.createdAt}},{createdAt:root.createdAt,_id:{$gt:root._id}}]};
    const [count]=await collection.aggregate([...rootsPipeline,{$match:newer},{$count:'n'}]).toArray();
    const events=await this.db.collection(eventsCollection).countDocuments({...filter,...newer});
    offset=Math.min(Math.floor(((count?.n||0)+events)/limit),Math.floor(maxOffset/limit))*limit;
   }
  }
  const recent=await collection.aggregate([
   ...rootsPipeline,{$sort:sort},{$limit:offset+limit+1},
   {$unionWith:{coll:eventsCollection,pipeline:[{$match:filter},{$sort:sort},{$limit:offset+limit+1}]}},
   {$sort:sort},{$skip:offset},{$limit:limit+1},{$unset:'projectId'}
  ]).toArray();
  const activity=recent.slice(0,limit).reverse();
  const roots=activity.filter(item=>!item.kind);
  if(roots.length){
   const parentIds=roots.map(comment=>String(comment._id));
   const replies=await collection.find({...filter,deletedAt:null,parentId:{$in:parentIds}},{projection:{projectId:0}}).sort({createdAt:1,_id:1}).limit(2000).toArray();
   await this.populateMentions([...roots,...replies]);
   for(const reply of replies)activity.push(reply);
  }
  const activityTruncated=recent.length>limit&&offset+limit>maxOffset;
  return {activity,commentOffset:offset,commentLimit:limit,hasOlderActivity:recent.length>limit&&!activityTruncated,activityTruncated};
 }
 async reportComments(id:string,offset=0,limit=300) {
  if(!Number.isSafeInteger(offset)||offset<0||offset>100_000)throw new Problem(400,'Invalid comment offset');
  if(!Number.isSafeInteger(limit)||limit<1||limit>300)throw new Problem(400,'Invalid comment limit');
  const recent=await this.db.collection('comments').find({...this.scope,reportId:id,deletedAt:null},{projection:{projectId:0}}).sort({createdAt:-1,_id:-1}).skip(offset).limit(limit+1).toArray();
  const comments=recent.slice(0,limit).reverse();
  await this.populateMentions(comments);
  return {comments,commentOffset:offset,commentLimit:limit,hasOlderComments:recent.length>limit};
 }
 private async populateMentions(comments:Record<string,any>[]) {
  const ids=comments.flatMap(comment=>(comment.mentions||[]).filter((person:any)=>!person.guest&&!person.username&&/^[a-f0-9]{24}$/.test(person._id)).map((person:any)=>oid(person._id)));
  const people=new Map((ids.length?await this.directory(ids,false):[]).map(user=>[String(user._id),user.username]));
  for(const comment of comments){
   comment.mentions=(comment.mentions||[]).map((person:any)=>person.guest?person:({...person,username:person.username||people.get(person._id)}));
   if(comment.reactions!==undefined){
    const normalized=normalizeCommentReactions(comment.reactions);
    if(Object.keys(normalized).length)comment.reactions=normalized;
    else delete comment.reactions;
   }
  }
 }
 // Account profiles are shared only with teams the account has joined or
 // explicitly paired with. A domain rule or typed project email isn't proof.
 private async directory(ids?:ObjectId[],includeContacts=true):Promise<Array<User & {reviewer?:boolean}>>{
  const team=await this.organizations.team(this.organizationId);
  const roles=new Map(team.members.filter(m=>!m.expiresAt).map(m=>[m.email,m.role]));
  const paired=await this.db.collection('devices').distinct('userId',{...this.scope,$or:[{expiresAt:null},{expiresAt:{$gt:new Date()}}]});
  const filter=ids?{_id:{$in:ids}}:{};
  const accounts=await this.db.collection<User>('users').find({...filter,guest:{$ne:true},mergedInto:{$exists:false},
   $or:[{email:{$in:[...roles.keys()]}},{_id:{$in:paired}}]
  }).toArray();
  const contacts=includeContacts?await this.db.collection<User & {organizationId:string}>('contacts').find({
   ...this.scope,...filter,...(ids?{}:{email:{$not:/@guest\.invalid$/i}})
  }).limit(500).toArray():[];
  // A promoted pre-upgrade contact can share its historical ID with an account.
  // Prefer the verified profile only when it is visible to this organization.
  const verifiedIds=new Set(accounts.map(user=>String(user._id)));
  return [
   ...accounts.map(account=>({...account,role:roles.get(account.email)??'member' as const,reviewer:!roles.has(account.email)})),
   ...contacts.filter(contact=>!verifiedIds.has(String(contact._id)))
  ];
 }
 private async directoryUser(id:ObjectId):Promise<User|undefined>{
  if(this.organizationId===ORIGINAL_ORG){
   const legacy=await this.db.collection<User>('users').findOne({_id:id,mergedInto:{$exists:true}});
   if(legacy?.mergedInto)id=legacy.mergedInto;
  }
  return (await this.directory([id]))[0];
 }
 async users(ids?:ObjectId[]){
  return (await this.directory(ids)).map(user=>({...presentUser(user),email:user.guest?undefined:user.email,contactEmail:undefined,hasContactEmail:user.guest?Boolean(user.contactEmail):undefined}));
 }
 async userSummary(id:string){
  const person=await this.directoryUser(oid(id));
  if(!person)throw new Problem(404,'User not found');
  return {_id:person._id,guest:!!person.guest,contactEmail:person.guest?person.contactEmail:undefined};
 }
 async userProfile(id:string,page=1){
  const person=await this.directoryUser(oid(id));
  if(!person)throw new Problem(404,'User not found');
  id=String(person._id);
  const offset=(page-1)*50;
  if(!Number.isSafeInteger(page)||page<1||page>2000)throw new Problem(400,'Invalid profile page');
  const comments=this.db.collection('comments');
  const [commented,mentioned]=await Promise.all([
   comments.distinct('reportId',{...this.scope,authorId:id}),
   comments.distinct('reportId',{...this.scope,'mentions._id':id})
  ]);
  const involved=[...new Set([...commented,...mentioned])]
   .filter(id=>typeof id==='string'&&/^[a-f0-9]{24}$/.test(id)).map(oid);
  const [result]=await this.db.collection('reports').aggregate([
   {$match:{...this.scope,$or:[{reporterId:id},{assigneeId:id},{assigneeIds:id},{_id:{$in:involved}}]}},
   {$facet:{
    feedback:[
     {$sort:{updatedAt:-1,_id:-1}},{$skip:offset},{$limit:50},
     {$project:{title:1,page:1,projectId:1,status:1,updatedAt:1,createdAt:1,environment:1,source:1,reporterId:1,assigneeId:1,assigneeIds:1,requiredApproverIds:1,approvals:1,visitorSubmitted:1,involvement:{
      reported:{$eq:['$reporterId',id]},
      assigned:{$or:[{$eq:['$assigneeId',id]},{$in:[id,{$ifNull:['$assigneeIds',[]]}]}]},
      commented:{$in:[{$toString:'$_id'},commented]},
      mentioned:{$in:[{$toString:'$_id'},mentioned]}
     }}}
    ],
    projects:[{$group:{_id:'$projectId',feedbackCount:{$sum:1}}}],
    total:[{$count:'count'}]
   }}
  ]).toArray();
  const invites=person.guest?[]:await this.activeExtensionInvitations(person.email);
  const ids=new Set<string>(result.projects.map((project:any)=>project._id));
  for(const invite of invites)ids.add(invite.projectId);
  const projects=await this.db.collection('projects').find({...this.scope,$or:[{_id:{$in:[...ids].filter(id=>/^[a-f0-9]{24}$/.test(id)).map(id=>oid(id))}},{createdBy:{$in:[id,person._id]}},{memberEmails:person.email}]},{projection:{name:1}}).sort({name:1}).toArray();
  return {person:{...presentUser(person),email:person.guest?undefined:person.email},projects:projects.map(project=>({...project,feedbackCount:result.projects.find((item:any)=>item._id===String(project._id))?.feedbackCount||0})),feedback:result.feedback,total:result.total[0]?.count||0,page,pageSize:50};
 }
 async updateGuestName(user:User,id:string,input:any){
  requireAdmin(user);
  const name=textInput(input?.name,'name',80);
  const person=await this.directoryUser(oid(id));
  if(!person)throw new Problem(404,'User not found');
  if(!person.guest)throw new Problem(400,'Only guest names can be edited');
  const updated=await this.db.collection<User & {organizationId:string}>('contacts').findOneAndUpdate(
   {...this.scope,_id:person._id,guest:true},
   {$set:{name}},
   {returnDocument:'after'}
  );
  if(!updated)throw new Problem(404,'User not found');
  return {...presentUser(updated),email:undefined};
 }
 private async projectAccounts(projectId:string){
  const [project,invites,users]=await Promise.all([
   this.project(projectId),this.activeExtensionInvitations(undefined,projectId),this.directory(undefined,false)
  ]);
  const members=new Set(project.memberEmails);
  return users.filter(user=>!user.guest&&(!user.reviewer||this.originalReviewer(user.email)||members.has(user.email)||invites.some(invite=>approvedExtensionEmail(user.email,invite.rules))));
 }
 // Report details carry accounts only. Resolve guest addresses exactly on
 // save, narrowing project indexes to the matching contact IDs.
 async mentionableUsers(projectId:string,emails:string[]=[]):Promise<Participant[]> {
  const users=await this.projectAccounts(projectId);
  const accounts=users.map(user=>({_id:String(user._id),email:user.email,username:user.username,firstName:user.firstName,lastName:user.lastName,avatarUrl:avatarUrlFor(user._id,user.avatarVersion)}))
   .sort((a,b)=>(a.username||a.email).localeCompare(b.username||b.email,'en')||a.email.localeCompare(b.email,'en'));
  if(!emails.length)return accounts;
  const ids=await this.db.collection('contacts').find({...this.scope,email:{$in:emails}},{projection:{_id:1}}).map(c=>String(c._id)).toArray();
  if(!ids.length)return accounts;
  const guests=await this.guestParticipants(projectId,users,{email:{$in:emails}},ids).toArray();
  return [...accounts,...guests];
 }
 private guestParticipants(projectId:string,accounts:User[],filter:Record<string,unknown>,ids?:string[]){
  // Group on indexed, project-local IDs before touching names. A prolific
  // author or someone who both submitted and commented needs one contact
  // lookup. Search still filters and sorts the project's distinct contacts.
  const project={...this.scope,projectId};
  return this.db.collection('reports').aggregate<Participant>([
   {$match:{...project,...(ids?{reporterId:{$in:ids}}:{})}},
   {$group:{_id:'$reporterId'}},
   ...['comments','proofComments'].map(coll=>({$unionWith:{coll,pipeline:[
    {$match:{...project,deletedAt:null,...(ids?{authorId:{$in:ids}}:{})}},
    {$group:{_id:'$authorId'}}
   ]}})),
   {$group:{_id:'$_id'}},
   {$project:{contactId:{$convert:{input:'$_id',to:'objectId',onError:null,onNull:null}}}},
   {$lookup:{from:'contacts',localField:'contactId',foreignField:'_id',as:'contact'}},
   {$unwind:'$contact'},
   {$replaceWith:'$contact'},
   {$match:{...this.scope,guest:true,mergedInto:{$exists:false},...filter}},
   {$match:{email:{$gt:'',$not:/@guest\.invalid$/i,$nin:accounts.map(p=>p.email.toLowerCase())},_id:{$nin:accounts.map(p=>p._id)}}},
   {$project:{_id:{$toString:'$_id'},email:1,name:1,guest:1}},
   {$sort:{email:1}}
  ],{allowDiskUse:true});
 }
 async mentionGuestPage(projectId:string,query:string,after:string) {
  if(query.length>254||after.length>254||query.includes('\0'))throw new Problem(400,'Invalid mention search');
  // Recheck eligibility on every request, without building account cards.
  const accounts=await this.projectAccounts(projectId);
  const prefix='^'+query.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const limit=40;
  const guests=await this.guestParticipants(projectId,accounts,{
   email:{$gt:after},...(query?{$or:[{email:{$regex:prefix}},{name:{$regex:prefix,$options:'i'}}]}:{})
  }).limit(limit+1).toArray();
  const more=guests.length>limit;
  if(more)guests.pop();
  return {guests,next:more?guests.at(-1)!.email:undefined};
 }
 async addComment(user:User|(()=>Promise<User>),id:string,body:unknown,options:{apiSubmitted?:true;unverifiedAuthor?:boolean;publicAuthorName?:string;skipMentions?:boolean;report?:Record<string,any>;replyToId?:unknown;action?:unknown;clientMutationId?:unknown}={}) {
  const text=commentText(body),report=options.report??await this.report(id);
  const {replyToId,action,skipMentions,report:_report,clientMutationId:mutation,...source}=options;
  const clientMutationId=mutation!=null&&mutation!==''?textInput(mutation,'clientMutationId',200):undefined;
  if(action!==undefined){
   if(action!=='approve')throw new Problem(400,'Invalid comment action');
   if(typeof user==='function'||user.guest)throw new Problem(403,'Account required');
   if(replyToId!==undefined)throw new Problem(400,'Comment actions cannot be used on replies');
   if(!report.requiredApproverIds.includes(String(user._id))){
    throw new Problem(403,'Only required approvers can approve this issue');
   }
  }
  let thread;
  if(replyToId!==undefined){
   const target=await this.db.collection('comments').findOne(
    {...this.scope,reportId:id,_id:oid(replyToId),deletedAt:null},{projection:{parentId:1}}
   );
   if(!target)throw new Problem(404,'Comment not found');
   thread={parentId:target.parentId??String(target._id),replyToId:String(target._id)};
  }
  const author=typeof user==='function'?await user():user;
  const mentions=skipMentions?[]:await this.commentMentions(report.projectId,text);
  const now=new Date();
  const comment={...this.scope,_id:new ObjectId(),reportId:id,authorId:String(author._id),body:text,mentions,createdAt:now,...source,...thread};
  const comments=this.db.collection('comments');
  try{
   await comments.insertOne({...comment,projectId:report.projectId,...(clientMutationId?{clientMutationId}:{})});
  }catch(error){
   if(clientMutationId&&isDuplicateKey(error)){
    const existing=await comments.findOne<typeof comment>(
     {...this.scope,reportId:id,clientMutationId,authorId:comment.authorId},{projection:{projectId:0,clientMutationId:0}}
    );
    if(existing)return existing;
   }
   throw error;
  }
  if(action==='approve'){
   try{
    await this.setApproval(author,id,true);
   }catch(error){
    // Approval requirements or the report itself may have changed since validation.
    if(error instanceof Problem)await this.db.collection('comments').deleteOne({...this.scope,_id:comment._id});
    throw error;
   }
  }
  await this.db.collection('reports').updateOne({...this.scope,_id:report._id},{$max:{updatedAt:now}});
  if(!skipMentions)await this.syncCommentNotifications(report,comment);
  return comment;
 }
 private async ownedComment(kind:Workflow,user:User,id:string,commentId:unknown){
  const {key,comments}=workflows[kind];
  const owner={...this.scope,[key]:id,_id:oid(commentId),authorId:String(user._id),deletedAt:null};
  const previous=await this.db.collection(comments).findOne(owner,{projection:{revision:1,mentions:1}});
  if(!previous)throw new Problem(404,'Comment not found');
  return {owner,previous};
 }
 async editComment(user:User,id:string,commentId:string,body:unknown,expectedRevision?:number) {
  return this.editThreadComment('report',user,id,commentId,body,expectedRevision);
 }
 async editProofComment(user:User,id:string,commentId:string,body:unknown,expectedRevision?:number){
  return this.editThreadComment('proof',user,id,commentId,body,expectedRevision);
 }
 private async editThreadComment(kind:Workflow,user:User,id:string,commentId:string,body:unknown,expectedRevision?:number){
  const {collection,comments}=workflows[kind];
  const text=commentText(body);
  const item=await this[kind](id);
  const {owner,previous}=await this.ownedComment(kind,user,id,commentId);
  if(expectedRevision!==undefined&&expectedRevision!==(previous.revision??0))
   throw new Problem(409,'Comment changed. Reload before editing again.');
  const mentions=await this.commentMentions(item.projectId,text,previous.mentions);
  const editedAt=new Date();
  const comment=await this.db.collection(comments).findOneAndUpdate(
   {...owner,revision:previous.revision??null},
   {$set:{body:text,mentions,editedAt},$inc:{revision:1}},{returnDocument:'after',projection:{projectId:0}}
  );
  if(!comment)throw new Problem(409,'Comment changed. Reload before editing again.');
  await this.db.collection(collection).updateOne({...this.scope,_id:item._id},{$max:{updatedAt:editedAt}});
  if(kind==='report')await this.syncCommentNotifications(item,comment);
  return comment;
 }
 async setProofCommentChangeState(user:User,id:string,commentId:string,done:unknown){
  if(user.guest)throw new Problem(403,'Account required');
  if(typeof done!=='boolean')throw new Problem(400,'done must be a boolean');
  const proof=await this.proof(id);
  if(!done&&proof.status==='resolved')throw resolvedProofChangeError();
  const now=new Date();
  const update=done
   ?{changeResolvedAt:now,changeResolvedBy:String(user._id)}
   :{changeResolvedAt:null,changeResolvedBy:null};
  const comments=this.db.collection('proofComments');
  const filter={...this.scope,proofId:id,_id:oid(commentId),deletedAt:null,changeRequired:true};
  const projection={projectId:0};
  for(;;){
   const previous=await comments.findOneAndUpdate(
    {...filter,changeResolvedAt:done?null:{$ne:null}},
    {$set:update},
    {returnDocument:'before',projection}
   );
   if(!previous){
    const existing=await comments.findOne(filter,{projection});
    if(!existing)throw new Problem(404,'Requested change not found');
    if(Boolean(existing.changeResolvedAt)!==done)continue;
    await this.populateMentions([existing]);
    return existing;
   }
   try{
    if(done)await this.applyWorkflowUpdate('proof',user,id,{},{restore:true});
    else await this.applyWorkflowUpdate('proof',user,id,{status:'changes_required'},{requestChanges:true,revokeOwnApproval:true});
   }catch(error){
    if(error instanceof Problem){
     await comments.updateOne(
      {...filter,changeResolvedAt:update.changeResolvedAt,changeResolvedBy:update.changeResolvedBy},
      {$set:{changeResolvedAt:previous.changeResolvedAt??null,changeResolvedBy:previous.changeResolvedBy??null}}
     );
    }
    throw error;
   }
   await this.db.collection('proofs').updateOne({...this.scope,_id:oid(id)},{$max:{updatedAt:now}});
   const comment:typeof previous={...previous,...update};
   await this.populateMentions([comment]);
   return comment;
  }
 }
 async toggleCommentReaction(user:User,id:string,commentId:string,reaction:unknown,active?:unknown){
  return this.updateThreadCommentReaction('report',user,id,commentId,reaction,active);
 }
 async toggleProofCommentReaction(user:User,id:string,commentId:string,reaction:unknown,active?:unknown){
  return this.updateThreadCommentReaction('proof',user,id,commentId,reaction,active);
 }
 private async updateThreadCommentReaction(kind:Workflow,user:User,id:string,commentId:string,reaction:unknown,active?:unknown){
  if(!isCommentReaction(reaction))throw new Problem(400,'Invalid reaction');
  if(active!==undefined&&typeof active!=='boolean')throw new Problem(400,'active must be a boolean');
  const {key,comments:collectionName}=workflows[kind];
  await this[kind](id);
  const userId=String(user._id);
  const filter={...this.scope,[key]:id,_id:oid(commentId),deletedAt:null};
  const field=`reactions.${reaction}`;
  const update=active===true
   ?{$addToSet:{[field]:userId}}
   :active===false
    ?{$pull:{[field]:userId}}
    :[{$set:{reactions:{$mergeObjects:[
     {$cond:[{$eq:[{$type:'$reactions'},'object']},'$reactions',{}]},
     {[reaction]:{$cond:[
      {$in:[userId,{$cond:[{$isArray:`$${field}`},`$${field}`,[]]}]},
      {$setDifference:[{$cond:[{$isArray:`$${field}`},`$${field}`,[]]},[userId]]},
      {$setUnion:[{$cond:[{$isArray:`$${field}`},`$${field}`,[]]},[userId]]}
     ]}}
    ]}}}];
  const updated=await this.db.collection(collectionName).findOneAndUpdate(
   filter,
   update as any,
   {returnDocument:'after',projection:{_id:1,reactions:1}}
  );
  if(!updated)throw new Problem(404,'Comment not found');
  return {commentId:String(updated._id),reactions:normalizeCommentReactions(updated.reactions)};
 }
 async deleteComment(user:User,id:string,commentId:string) {
  return this.deleteThreadComment('report',user,id,commentId);
 }
 async deleteProofComment(user:User,id:string,commentId:string){
  await this.proof(id);
  return this.deleteThreadComment('proof',user,id,commentId);
 }
 private async deleteThreadComment(kind:Workflow,user:User,id:string,commentId:string){
  const {key,collection}=workflows[kind];
  const comments=this.db.collection(workflows[kind].comments);
  const filter={...this.scope,[key]:id};
  const deletedAt=new Date();
  // Strip the content first. Retain a content-free root even if a reply is still in flight.
  const previous=await comments.findOneAndUpdate(
   {...filter,_id:oid(commentId),authorId:String(user._id),deletedAt:null},
   {$set:{deletedAt},$unset:{body:'',mentions:'',authorId:'',editedAt:'',changeRequired:'',changeResolvedAt:'',changeResolvedBy:'',reactions:''}},
   {returnDocument:'before',projection:{parentId:1,changeRequired:1,changeResolvedAt:1}}
  );
  if(!previous)throw new Problem(404,'Comment not found');
  if(previous.parentId)await comments.deleteOne({...filter,_id:previous._id});
  if(kind==='report')await this.db.collection('notifications').deleteMany({...filter,commentId,kind:'mention'});
  await this.db.collection(collection).updateOne({...this.scope,_id:oid(id)},{$max:{updatedAt:deletedAt}});
  if(kind==='proof'&&previous.changeRequired&&!previous.changeResolvedAt){
   await this.applyWorkflowUpdate('proof',user,id,{},{restore:true});
  }
 }
 async previewMentions(user:User,id:string,body:unknown,commentId?:unknown){
  return this.previewThreadMentions('report',user,id,body,commentId);
 }
 async previewProofMentions(user:User,id:string,body:unknown,commentId?:unknown){
  if(user.guest)throw new Problem(403,'Account required');
  return this.previewThreadMentions('proof',user,id,body,commentId);
 }
 private async previewThreadMentions(kind:Workflow,user:User,id:string,body:unknown,commentId?:unknown):Promise<Participant[]>{
  const text=commentText(body);
  const item=await this[kind](id);
  const edit=commentId===undefined?undefined:await this.ownedComment(kind,user,id,commentId);
  return this.commentMentions(item.projectId,text,edit?.previous.mentions);
 }
 private async commentMentions(projectId:string,text:string,previous:Array<{_id:string;username?:string}>=[]) {
  if(!text.includes('@'))return [];
  const prose=commentMentionText(text);
  const keys=new Set(Array.from(mentionTokens(prose),token=>token.key));
  if(!keys.size)return [];
  const current=await this.mentionableUsers(projectId,[...keys].filter(key=>key.includes('@')));
  // Keep an existing handle bound to its original identity after a rename.
  const reserved=new Set(previous.map(p=>p.username?.toLowerCase()).filter(Boolean));
  const byId=new Map(previous.map(p=>[p._id,p]));
  const people=current.map(person=>{
   const old=byId.get(person._id);
   if(old?.username&&keys.has(old.username.toLowerCase()))return {...person,username:old.username};
   return reserved.has(person.username?.toLowerCase())?{...person,username:undefined}:person;
  });
  const ids=new Set(mentionParts(prose,people).map(part=>part.userId));
  return people.filter(person=>ids.has(person._id)).map(({_id,email,username,firstName,lastName,guest})=>({_id,email,username,firstName,lastName,...(guest?{guest:true}:{})}));
 }
 private async syncCommentNotifications(report:Record<string,any>,comment:Record<string,any>) {
  const filter={...this.scope,reportId:comment.reportId,commentId:String(comment._id),kind:'mention' as const};
  const notifications=this.db.collection('notifications');
  // A standalone MongoDB installation cannot use multi-document transactions.
  // Reconcile again if another writer changed or removed the source during sync.
  for(;;){
   const mentions=comment.mentions.map(({_id,email,username,guest}:Participant)=>({_id,email,username,...(guest?{guest:true}:{})}));
   const recipients=new Set<string>((comment.mentions as Participant[]).filter(person=>!person.guest).map(person=>person._id));
   recipients.delete(comment.authorId);
   await notifications.deleteMany({...filter,recipientId:{$nin:[...recipients]}});
   const deliveries=await schedules(this,[...recipients],'mention',comment.editedAt??comment.createdAt);
   for(const recipientId of recipients){
    const delivery=deliveries.get(recipientId);
    const key={...filter,recipientId};
    const existing=await notifications.findOne(key,{projection:{_id:1}});
    const _id=existing?._id??new ObjectId(hash(comment._id+':'+recipientId).slice(0,24));
    await retryUpsert(()=>notifications.updateOne({_id},{
     $set:{commentBody:comment.body,mentions},
     $setOnInsert:{...key,...(delivery?{delivery}:{}),actorId:comment.authorId,projectId:report.projectId,reportTitle:report.title,
      readAt:null,createdAt:comment.editedAt??comment.createdAt}
    },{upsert:true}));
   }
   const latest=await this.db.collection('comments').findOne({...this.scope,_id:comment._id,deletedAt:null});
   if(!latest){await notifications.deleteMany(filter);return;}
   if(latest.revision===comment.revision)return;
   comment=latest;
  }
 }
 private nextStateVersion(previous:Record<string,any>){
  return (typeof previous.stateVersion==='number'?previous.stateVersion:0)+1;
 }
 private workflowCasFilter(itemId:ObjectId,previous:Record<string,any>,extra:string[]=[]){
  const filter:Record<string,unknown>={...this.scope,_id:itemId,status:previous.status};
  for(const field of ['stateVersion','assigneeIds','assigneeId','requiredApproverIds','approvals',...extra]){
   filter[field]=previous[field]===undefined?{$exists:false}:previous[field];
  }
  return filter;
 }
 async updateReport(user:User,id:string,input:any,apiSubmitted=false) {
  return this.applyReportUpdate(user,id,input,{apiSubmitted});
 }
 private async applyReportUpdate(user:User,id:string,input:any,options:WorkflowOptions={}){
  return this.applyWorkflowUpdate('report',user,id,input,options);
 }
 private async applyWorkflowUpdate(kind:Workflow,user:User,id:string,input:any,{requestChanges=false,apiSubmitted=false,revokeOwnApproval=false,restore=false,allowGuestStatusChange=false}:WorkflowOptions){
  const {collection,key,activity,label,notFound}=workflows[kind];
  const isProof=kind==='proof';
  if(isProof&&user.guest&&!allowGuestStatusChange)throw new Problem(403,'Account required');
  if(!isProof&&input.pdfPin!==undefined)throw new Problem(400,'PDF pins are set when feedback is captured');
  if(!isProof&&input.screenshotPin!==undefined)throw new Problem(400,'Screenshot pin positions are set when feedback is captured');
  if(input.status!==undefined&&!isStatus(input.status))throw new Problem(400,'Invalid status');
  const nextTitle=isProof&&input.title!==undefined?textInput(input.title,'proof title',200):undefined;
  const nextNotes=isProof&&input.notes!==undefined?textInput(input.notes,'description',2000,0):undefined;
  const editPages=isProof&&(input.pages!==undefined||input.fileLabels!==undefined);
  const hasProofId=!isProof&&input.proofId!==undefined;
  let nextProofId:string|null=null;
  if(hasProofId&&input.proofId!==null&&input.proofId!==''){
   if(typeof input.proofId!=='string')throw new Problem(400,'Invalid proof ID');
   nextProofId=String(oid(input.proofId));
  }
  const nextAssignees=await this.resolveAssigneeIds(input,false);
  const nextRequired=await this.resolveRequiredApproverIds(input,false);
  if(!restore&&input.status===undefined&&!hasProofId&&!editPages&&nextTitle===undefined&&nextNotes===undefined&&nextAssignees===undefined&&nextRequired===undefined){
   throw new Problem(400,isProof?'Provide title, description, pages, status, or assignees to update':'Provide status, proof, or assignees to update');
  }
  const itemId=oid(id);
  const items=this.db.collection(collection);
  const openChanges=()=>isProof?this.openProofChangeRequestCount(id):Promise.resolve(0);
  const changesRequired=(open:number)=>new Problem(409,`All requested changes must be finished before this ${label} can be marked done (${open} open)`,'CHANGES_REQUIRED');
  const openIssuesRequired=(open:number)=>new Problem(409,`All linked issues must be resolved or unlinked before this proof can be marked done (${open} open)`,'OPEN_ISSUES_REQUIRED');
  let activeMemberIds:Set<string>|undefined;
  const loadActiveMemberIds=async()=>{
   if(!activeMemberIds){
    const members=await this.memberEmails();
    const found=await this.db.collection<User>('users').find({email:{$in:members},guest:{$ne:true}},{projection:{_id:1}}).toArray();
    activeMemberIds=new Set(found.map(u=>String(u._id)));
   }
   return activeMemberIds;
  };
  // Retry on concurrent edits so status, assignment, and approval invariants stay atomic.
  for(;;){
   const previous=await items.findOne({...this.scope,_id:itemId},{projection:{screenshot:0}});
   if(!previous)throw new Problem(404,notFound);
   if(requestChanges&&previous.status==='resolved')throw resolvedProofChangeError();
   const prevAssignees=reportAssigneeIds(previous);
   const prevRequired=reportRequiredApproverIds(previous,prevAssignees);
   const prevApprovals=reportApprovals(previous,prevRequired);
   let nextStatus=input.status!==undefined?input.status:previous.status;
   if(restore){
    if(previous.status!=='changes_required'||await openChanges()>0)return (isProof?presentProof:presentReport)(previous);
    const target=previous.statusBeforeChangesRequired;
    nextStatus=isStatus(target)&&target!=='changes_required'?target:'open';
   }
   const reopened=previous.status==='resolved'&&nextStatus!=='resolved';
   const effectiveAssignees=nextAssignees!==undefined?nextAssignees:prevAssignees;
   const effectiveAssigneeSet=new Set(effectiveAssignees);
   let effectiveRequired:string[];
   if(nextRequired!==undefined){
    if(nextRequired.some(uid=>!effectiveAssigneeSet.has(uid))){
     throw new Problem(400,`Required approvers must be assigned to the ${label}`);
    }
    if(nextAssignees===undefined){
     const newlyRequired=nextRequired.filter(uid=>!prevRequired.includes(uid));
     if(newlyRequired.length){
      const active=await loadActiveMemberIds();
      if(newlyRequired.some(uid=>!active.has(uid))){
       throw new Problem(400,'Unknown required approver');
      }
     }
    }
    effectiveRequired=nextRequired;
   }else{
    effectiveRequired=prevRequired.filter(uid=>effectiveAssigneeSet.has(uid));
    if(reopened&&effectiveRequired.length){
     const active=await loadActiveMemberIds();
     effectiveRequired=effectiveRequired.filter(uid=>active.has(uid));
    }
   }
   const effectiveRequiredSet=new Set(effectiveRequired);
   const actorId=String(user._id);
   const revoked=revokeOwnApproval&&!reopened&&prevApprovals.some(entry=>entry.userId===actorId);
   const effectiveApprovals=reopened?[]:prevApprovals.filter(entry=>
    effectiveRequiredSet.has(entry.userId)&&(!revoked||entry.userId!==actorId)
   );
   if(isProof&&nextStatus==='resolved'){
    const issues=await this.openProofIssueCount(id);
    if(issues&&!restore)throw openIssuesRequired(issues);
    if(issues)nextStatus='in_progress';
   }
   if(nextStatus==='resolved'){
    const changes=restore?0:await openChanges();
    if(changes)throw changesRequired(changes);
    const approvedSet=new Set(effectiveApprovals.map(entry=>entry.userId));
    const missing=effectiveRequired.filter(uid=>!approvedSet.has(uid));
    if(restore&&missing.length)nextStatus='in_progress';
    else if(missing.length){
     const message=previous.status==='resolved'
      ?`Reopen this ${label} before requiring approval from additional assignees`
      :`Approval is required before this ${label} can be marked done (waiting on ${missing.length} ${missing.length===1?'approver':'approvers'})`;
     throw new Problem(409,message,'APPROVAL_REQUIRED');
    }
   }
   if(editPages||nextNotes!==undefined)await this.requireGuideEditor(user,id);
   const preparedPages=editPages?await this.prepareProofPages(
    previous.projectId,input.pages===undefined?previous.pages:input.pages,input.fileLabels,previous.fileLabels,
    Boolean(!(previous.pages?.length)||await this.db.collection('projectFiles').findOne({...this.scope,proofId:id,status:'active'},{projection:{_id:1}}))
   ):null;
   const now=new Date();
   const nextVersion=this.nextStateVersion(previous);
   const update:Record<string,unknown>={updatedAt:now,stateVersion:nextVersion};
   const unset:Record<string,string>={};
   if(nextTitle!==undefined)update.title=nextTitle;
   if(nextNotes!==undefined){
    update.notes=nextNotes;
    update.guideNotesVersion=nextVersion;
   }
   if(preparedPages){
    const histories=indexProofRevisions(previous.fileRevisions);
    for(const fileId of Object.keys(preparedPages.fileLabels)){
     if(!Object.hasOwn(previous.fileLabels??{},fileId))requireAdmin(user);
     const history=histories.get(fileId);
     if(history&&history.at(-1)!.fileId!==fileId)throw new Problem(409,'This file is an earlier revision. Refresh the proof.');
    }
    Object.assign(update,preparedPages);
   }
   if(restore||input.status!==undefined){
    update.status=nextStatus;
    if(isProof){
     if(nextStatus==='changes_required'&&previous.status!=='changes_required'){
      update.statusBeforeChangesRequired=previous.status;
     }else if(nextStatus!=='changes_required'&&previous.statusBeforeChangesRequired!==undefined){
      unset.statusBeforeChangesRequired='';
     }
    }
   }
   const linkId=hasProofId?nextProofId:!isProof&&reopened?previous.proofId:null;
   if(linkId){
    const target=await this.db.collection('proofs').findOne({...this.scope,_id:oid(linkId)},{projection:{projectId:1,status:1}});
    if(!target)throw new Problem(404,'Proof not found');
    if(target.projectId!==previous.projectId)throw new Problem(400,'Proof belongs to a different project');
    if(nextStatus!=='resolved'&&target.status==='resolved')throw resolvedProofLinkError();
   }
   if(hasProofId)update.proofId=nextProofId;
   if(nextAssignees!==undefined){
    update.assigneeIds=effectiveAssignees;
    update.assigneeId=effectiveAssignees[0]??null;
   }
   if(nextRequired!==undefined||nextAssignees!==undefined||reopened||revoked){
    update.requiredApproverIds=effectiveRequired;
    update.approvals=effectiveApprovals;
   }
   const ops:Record<string,unknown>={$set:update};
   if(Object.keys(unset).length)ops.$unset=unset;
   const result=await items.updateOne(this.workflowCasFilter(itemId,previous,isProof?['statusBeforeChangesRequired']:[]),ops);
   if(!result.matchedCount)continue;
   // Standalone MongoDB cannot atomically check comments and linked issues with the write.
   // Reconcile before emitting activity, invitations or notifications.
   // A teammate may have completed the request before this status write.
   // Explicit manual status changes do not depend on checklist entries.
   if(requestChanges&&previous.status!=='changes_required'&&await openChanges()===0&&
      await this.rollbackWorkflowUpdate(kind,previous,nextVersion,update,unset,false)){
    return presentProof(previous);
   }
   let conflict:Problem|undefined;
   if(restore||nextStatus==='resolved'){
    const [changes,issues]=await Promise.all([openChanges(),isProof?this.openProofIssueCount(id):0]);
    if(changes)conflict=changesRequired(changes);
    else if(issues&&nextStatus==='resolved')conflict=openIssuesRequired(issues);
   }
   if(linkId&&nextStatus!=='resolved'&&await this.isProofResolved(linkId))conflict=resolvedProofLinkError();
   if(conflict&&await this.rollbackWorkflowUpdate(kind,previous,nextVersion,update,unset,restore)){
    if(restore)continue;
    throw conflict;
   }
   // If a later writer built on this version, retain our transition in the activity history.
   if(preparedPages||nextNotes!==undefined){
    // A notes edit may overtake a pending page removal. Publish the current pages too.
    const snapshot=preparedPages??{pages:previous.pages,fileLabels:previous.fileLabels??{}};
    const notesVersion=nextNotes!==undefined?nextVersion:previous.guideNotesVersion??0;
    await this.syncProofInvitations(id,snapshot,nextNotes??previous.notes,nextVersion,notesVersion);
   }
   const merged:Record<string,any>={...previous,...update};
   if(unset.statusBeforeChangesRequired!==undefined)delete merged.statusBeforeChangesRequired;
   const updated=(isProof?presentProof:presentReport)(merged);
   const event={...this.scope,[key]:id,authorId:actorId,createdAt:now,...(isProof?{}:{apiSubmitted})};
   const changes=[];
   if(revoked)changes.push({...event,kind:'approval',approved:false});
   if(previous.status!==nextStatus){
    changes.push({...event,kind:'status',from:previous.status,to:nextStatus});
   }
   const prevAssigneeSet=new Set(prevAssignees);
   const added=nextAssignees?.filter(uid=>!prevAssigneeSet.has(uid))??[];
   const removed=nextAssignees?prevAssignees.filter(uid=>!effectiveAssigneeSet.has(uid)):[];
   if(added.length || removed.length){
    changes.push({...event,kind:'assignment',added,removed});
   }
   const prevRequiredSet=new Set(prevRequired);
   const requiredAdded=effectiveRequired.filter(uid=>!prevRequiredSet.has(uid));
   const requiredRemoved=prevRequired.filter(uid=>!effectiveRequiredSet.has(uid));
   if(requiredAdded.length || requiredRemoved.length){
    changes.push({...event,kind:'approval_requirement',added:requiredAdded,removed:requiredRemoved});
   }
   if(changes.length)await this.db.collection(activity).insertMany(changes);
   if(!isProof&&added.length){
    await this.notifyAssignments(added,actorId,{_id:updated._id,projectId:updated.projectId,title:updated.title},now);
   }
   return updated;
  }
 }
 private async rollbackWorkflowUpdate(kind:Workflow,previous:Record<string,any>,version:number,update:Record<string,unknown>,unset:Record<string,string>,restore:boolean){
  const rollback:Record<string,unknown>={stateVersion:version+1};
  const remove:Record<string,string>={};
  for(const field of [...Object.keys(update),...Object.keys(unset)]){
   if(field==='stateVersion')continue;
   if(previous[field]===undefined)remove[field]='';
   else rollback[field]=previous[field];
  }
  if(restore)rollback.updatedAt=new Date();
  const result=await this.db.collection(workflows[kind].collection).updateOne(
   {...this.scope,_id:previous._id,stateVersion:version,...(restore?{status:update.status}:{})},
   {$set:rollback,...(Object.keys(remove).length?{$unset:remove}:{})}
  );
  return result.matchedCount===1;
 }
 async setApproval(user:User,id:string,approved:unknown,apiSubmitted=false) {
  return this.applyApproval('report',user,id,approved,apiSubmitted);
 }
 private async applyApproval(kind:Workflow,user:User,id:string,approved:unknown,apiSubmitted=false){
  const {collection,key,activity,label,notFound}=workflows[kind];
  if(user.guest)throw new Problem(403,'Account required');
  if(typeof approved!=='boolean')throw new Problem(400,'approved must be a boolean');
  const itemId=oid(id);
  const actorId=String(user._id);
  const items=this.db.collection(collection);
  for(;;){
   const previous=await items.findOne({...this.scope,_id:itemId},{projection:{screenshot:0}});
   if(!previous)throw new Problem(404,notFound);
   const prevAssignees=reportAssigneeIds(previous);
   const prevRequired=reportRequiredApproverIds(previous,prevAssignees);
   const prevApprovals=reportApprovals(previous,prevRequired);
   if(!prevRequired.includes(actorId)){
    throw new Problem(403,`Only required approvers can approve this ${label}`);
   }
   const alreadyApproved=prevApprovals.some(entry=>entry.userId===actorId);
   if(!approved&&previous.status==='resolved'){
    throw new Problem(409,`Reopen this ${label} before revoking your approval`,kind==='proof'?'PROOF_RESOLVED':'ISSUE_RESOLVED');
   }
   const present=kind==='proof'?presentProof:presentReport;
   if(approved===alreadyApproved)return present(previous);
   const now=new Date();
   const nextVersion=this.nextStateVersion(previous);
   const nextApprovals=approved
    ?[...prevApprovals,{userId:actorId,approvedAt:now}]
    :prevApprovals.filter(entry=>entry.userId!==actorId);
   const result=await items.updateOne(
    this.workflowCasFilter(itemId,previous),
    {$set:{approvals:nextApprovals,updatedAt:now,stateVersion:nextVersion}}
   );
   if(!result.matchedCount)continue;
   await this.db.collection(activity).insertOne({
    ...this.scope,[key]:id,authorId:actorId,createdAt:now,kind:'approval',approved,...(kind==='report'?{apiSubmitted}:{})
   });
   return present({...previous,approvals:nextApprovals,updatedAt:now});
  }
 }
 private async notifyNewIssue(report:{_id:ObjectId;projectId:string;reporterId:string;title:string;createdAt:Date}){
  const frequencies=await this.organizations.newIssueSubscribers(this.organizationId);
  if(!frequencies.size)return;
  const users=await this.db.collection<User>('users').find({
   email:{$in:[...frequencies.keys()]},guest:{$ne:true},mergedInto:{$exists:false}
  },{projection:{email:1}}).toArray();
  const docs=users.flatMap(user=>{
   const frequency=frequencies.get(user.email);
   if(!frequency)return [];
   return [{...this.scope,_id:new ObjectId(),recipientId:String(user._id),actorId:report.reporterId,
    kind:'newIssue' as const,reportId:String(report._id),projectId:report.projectId,reportTitle:report.title,
    createdAt:report.createdAt,readAt:null,delivery:{frequency,dueAt:emailDueAt(frequency,report.createdAt)}}];
  });
  if(docs.length)await this.db.collection<NotificationRecord>('notifications').insertMany(docs);
 }
 private async notifyAssignments(ids:string[],actorId:string,report:{_id:ObjectId;projectId:string;title:string},createdAt:Date){
  const recipients=ids.filter(id=>id&&id!==actorId);
  if(!recipients.length)return;
  const deliveries=await schedules(this,recipients,'assignment',createdAt);
  const docs:NotificationRecord[]=recipients.map(recipientId=>({
   _id:new ObjectId(),...this.scope,recipientId,actorId,kind:'assignment',
   reportId:String(report._id),projectId:report.projectId,reportTitle:report.title,
   readAt:null,createdAt,...(deliveries.has(recipientId)?{delivery:deliveries.get(recipientId)}:{})
  }));
  await this.db.collection<NotificationRecord>('notifications').insertMany(docs);
 }
 async unreadNotificationCount(user:User):Promise<number>{
  return this.db.collection<NotificationRecord>('notifications').countDocuments({...this.scope,recipientId:String(user._id),readAt:null});
 }
 async listNotifications(user:User,params?:URLSearchParams){
  const recipientId=String(user._id);
  const filter=(params?.get('filter')||'all') as NotificationFilter;
  if(!['all','unread','mention','assignment','newIssue'].includes(filter))throw new Problem(400,'Invalid notification filter');
  const offset=Number(params?.get('offset')||0);
  if(!Number.isSafeInteger(offset)||offset<0)throw new Problem(400,'Invalid notification offset');
  const rawLimit=params?.get('limit');
  const limit=rawLimit===null||rawLimit===undefined||rawLimit===''?50:Number(rawLimit);
  if(!Number.isSafeInteger(limit)||limit<1||limit>200)throw new Problem(400,'Limit must be between 1 and 200');
  const query:Record<string,unknown>={...this.scope,recipientId};
  if(filter==='unread')query.readAt=null;
  else if(filter!=='all')query.kind=filter;
  const col=this.db.collection<NotificationRecord>('notifications');
  const [items,total,unreadCount]=await Promise.all([
   col.find(query,{projection:{delivery:0}}).sort({createdAt:-1,_id:-1}).skip(offset).limit(limit).toArray(),
   col.countDocuments(query),
   col.countDocuments({...this.scope,recipientId,readAt:null})
  ]);
  const isHexId=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
  const reportIds=[...new Set(items.map(item=>item.reportId).filter(isHexId))].map(id=>oid(id));
  const projectIds=[...new Set(items.map(item=>item.projectId).filter(isHexId))].map(id=>oid(id));
  const userIds=[...new Set([
   ...items.map(item=>item.actorId).filter(isHexId),
   ...items.flatMap(item=>(item.mentions||[]).filter(m=>!m.guest).map(m=>m._id).filter(isHexId))
  ])].map(id=>oid(id));
  const [reports,projects,users]=await Promise.all([
   reportIds.length?this.db.collection('reports').find({...this.scope,_id:{$in:reportIds}},{projection:{title:1,status:1,projectId:1,environment:1,page:1}}).toArray():Promise.resolve([]),
   projectIds.length?this.db.collection('projects').find({...this.scope,_id:{$in:projectIds}},{projection:{name:1}}).toArray():Promise.resolve([]),
   userIds.length?this.directory(userIds):Promise.resolve([])
  ]);
  const reportsById=new Map(reports.map(r=>[String(r._id),r]));
  const projectsById=new Map(projects.map(p=>[String(p._id),p]));
  const usersById=new Map(users.map(u=>[String(u._id),u]));
  const notifications=items.map(item=>{
   const report=reportsById.get(item.reportId);
   const project=projectsById.get(report?.projectId||item.projectId);
   const actor=usersById.get(item.actorId);
   return {
    ...item,
    reportTitle:(report?.title as string|undefined)??item.reportTitle,
    reportStatus:(report?.status as string|undefined)??null,
    reportEnvironment:(report?.environment as string|undefined)??null,
    projectName:(project?.name as string|undefined)??null,
    actor:actor?{
     _id:String(actor._id),
     name:actor.name,
     firstName:actor.firstName,
     lastName:actor.lastName,
     username:actor.username,
     guest:actor.guest,
     avatarUrl:avatarUrlFor(actor._id,actor.avatarVersion),
     ...(actor.guest?{}:{email:actor.email})
    }:null,
    ...(item.kind==='mention'?{
     mentions:(item.mentions||[]).map(person=>({
      ...person,
      originalUsername:person.username,
      username:person.guest?undefined:usersById.get(person._id)?.username||person.username
     }))
    }:{})
   };
  });
  return {notifications,total,unreadCount,limit,offset};
 }
 async markNotificationRead(user:User,id:string,read=true){
  const readAt=read?new Date():null;
  const notification=await this.db.collection<NotificationRecord>('notifications').findOneAndUpdate(
   {...this.scope,_id:oid(id),recipientId:String(user._id)},
   {$set:{readAt}},
   {returnDocument:'after',projection:{delivery:0}}
  );
  if(!notification)throw new Problem(404,'Notification not found');
  const unreadCount=await this.unreadNotificationCount(user);
  return {notification,unreadCount};
 }
 async markAllNotificationsRead(user:User){
  await this.db.collection<NotificationRecord>('notifications').updateMany(
   {...this.scope,recipientId:String(user._id),readAt:null},
   {$set:{readAt:new Date()}}
  );
  return {ok:true,unreadCount:0};
 }
 private async screenshotSource(report:Record<string,any>,input:unknown):Promise<FileScreenshotSource> {
  if(!report.fileFeedback||!input||typeof input!=='object')throw new Problem(400,'Invalid file screenshot source');
  const {proofId,fileId,pageNumber}=input as Record<string,unknown>;
  if(report.proofId&&report.proofId!==proofId)throw new Problem(400,'Screenshot must come from the same proof');
  const scope={...this.scope,projectId:report.projectId};
  const proof=await this.db.collection('proofs').findOne({...scope,_id:oid(proofId)},{projection:{fileRevisions:1}});
  const revision=proofFileHistory(proof?.fileRevisions,report.fileFeedback.fileId).find(r=>r.fileId===fileId);
  if(!revision)throw new Problem(400,'Choose a revision of the same file');
  const upload=revision.source==='upload';
  const file=await this.db.collection(upload?'uploads':'projectFiles').findOne(
   {...scope,_id:oid(fileId)},{projection:{type:1,mediaKind:1}}
  );
  if(!file)throw new Problem(404,'Screenshot source file not found');
  const kind=upload?classifyFile(revision.name,file.type).kind:file.mediaKind;
  const source={fileId:revision.fileId,revisionNumber:revision.number};
  if(kind==='pdf'){
   if(typeof pageNumber!=='number'||!Number.isSafeInteger(pageNumber)||pageNumber<1||pageNumber>100000)throw new Problem(400,'Invalid PDF page number');
   return {...source,pageNumber};
  }
  if(pageNumber!==undefined||!['image','video'].includes(kind))throw new Problem(400,'Invalid file screenshot source');
  return source;
 }
 async updateScreenshot(user:User,id:string,input:Record<string,unknown>,source:'extension'|'widget'|'files'|'mcp') {
  if(user.guest)throw new Problem(403,'Account required');
  if(source==='widget'){
   const report=await this.report(id);
   if(!report.fileFeedback){
    if(!report.pin||report.pdfPin||!/^https?:/.test(report.page)||input.widgetPage!==report.page||input.projectId!==report.projectId){
     throw new Problem(403,'Capture the pinned page with the extension or widget.');
    }
    await this.visitorProject(report.projectId);
   }
  }
  const externalId=source==='mcp'&&input.externalId!==undefined?textInput(input.externalId,'externalId',200):undefined;
  const {undoVersion}=input;
  const undo=undoVersion!==undefined;
  const capture=screenshotInput(input);
  if(!undo&&!capture.screenshot)throw new Problem(400,'Capture a screenshot');
  if(undo&&(typeof undoVersion!=='number'||!Number.isSafeInteger(undoVersion)||undoVersion<2||capture.screenshot||input.screenshotSource!==undefined)){
   throw new Problem(400,'Invalid screenshot version to undo');
  }
  const reports=this.db.collection('reports');
  const history=this.db.collection('screenshotHistory');
  const filter={...this.scope,_id:oid(id)};
  const authorId=String(user._id);
  // Archive before replacing so a crash cannot lose the previous image. Two
  // writers can archive the same version, but only one can advance it.
  for(;;){
   const report=await reports.findOne(filter);
   if(!report)throw new Problem(404,'Report not found');
   if(source==='mcp'&&report.fileFeedback)throw new Problem(400,'File feedback screenshots must be updated from the file viewer.');
   if(externalId){
    if(report.screenshotExternalId===externalId)return {...currentScreenshot(report),created:false};
    const priorMatch=await history.findOne<ReturnType<typeof currentScreenshot>>(
     {...this.scope,reportId:id,externalId},
     {projection:{_id:0,version:1,authorId:1,createdAt:1,screenshotPin:1,screenshotSource:1,viewport:1}}
    );
    if(priorMatch)return {...priorMatch,created:false};
   }
   if((undo||input.screenshotSource!==undefined)&&(source==='extension'||source==='mcp'||!report.fileFeedback)){
    throw new Problem(403,'File feedback required');
   }
   checkRecapture(report,capture,source);
   const screenshotSource=input.screenshotSource===undefined?null:await this.screenshotSource(report,input.screenshotSource);
   const original=report.fileFeedback;
   const samePage=!screenshotSource||(screenshotSource.fileId===original.fileId&&
    (!original.pin?.pageNumber||original.pin.pageNumber===screenshotSource.pageNumber));
   let image={
    ...capture,...(original?{screenshotSource}:{}),
    screenshotPin:samePage?capture.screenshotPin??null:null,viewport:capture.viewport??null
   };
   if(undo){
    // Restore as another version. Never undo a newer update from a different tab or teammate.
    if(report.screenshotVersion!==undoVersion||report.screenshotAuthorId!==authorId)throw new Problem(409,'The screenshot has changed. Refresh and try again.');
    const prior=await history.findOne({...this.scope,reportId:id,version:undoVersion-1});
    if(!prior?.screenshot)throw new Problem(409,'Previous screenshot unavailable');
    image={hasScreenshot:true,screenshot:prior.screenshot,screenshotSource:prior.screenshotSource??null,
     screenshotPin:prior.screenshotPin??null,viewport:prior.viewport??null};
   }
   const previous=report.screenshot ? currentScreenshot(report) : null;
   const version=(previous?.version??0)+1;
   const createdAt=new Date();
   const update={
    ...image,screenshotExternalId:externalId??null,screenshotVersion:version,screenshotCreatedAt:createdAt,screenshotAuthorId:authorId
   };
   const result=await withStorage(this,image.screenshot?.length()??0,async()=>{
    if(previous){
     const key={...this.scope,reportId:id,version:previous.version};
     await retryUpsert(()=>history.updateOne(key,{$setOnInsert:{
      ...previous,screenshot:report.screenshot,...(report.screenshotExternalId?{externalId:report.screenshotExternalId}:{})
     }},{upsert:true}));
    }
    const updated=await reports.updateOne({...filter,screenshotVersion:report.screenshotVersion??null},
     {$set:update,$max:{updatedAt:createdAt}});
    return updated.matchedCount?updated:null;
   });
   if(!result)continue;
   await this.db.collection('reportActivity').insertOne({...this.scope,reportId:id,kind:'screenshot',version,authorId,createdAt,...(source==='mcp'?{apiSubmitted:true}:{})});
   return currentScreenshot(update);
  }
 }
 async screenshotHistory(report:Record<string,any>) {
  if(!report.hasScreenshot)return [];
  const current=currentScreenshot(report);
  if(current.version===1)return [current];
  const older=await this.db.collection('screenshotHistory').find({
   ...this.scope,reportId:String(report._id),version:{$lt:current.version}
  },{projection:{_id:0,version:1,authorId:1,createdAt:1,screenshotPin:1,screenshotSource:1,viewport:1}}).sort({version:-1}).toArray();
  return [current,...older];
 }
 async screenshot(id:string,version?:number) {
  if(version!==undefined&&(!Number.isSafeInteger(version)||version<1))throw new Problem(400,'Invalid screenshot version');
  const report=await this.db.collection('reports').findOne({...this.scope,_id:oid(id)},{projection:{screenshot:1,screenshotVersion:1}});
  if(!report?.screenshot)return null;
  const current=report.screenshotVersion??1;
  if(version!==undefined&&version>current)return null;
  const shot=version===undefined||version===current?report:
   await this.db.collection('screenshotHistory').findOne({...this.scope,reportId:id,version},{projection:{screenshot:1}});
  return shot?.screenshot?{bytes:Buffer.from(shot.screenshot.buffer),type:'image/png'}:null;
 }
 async getBranding():Promise<PublicBranding> {
  const doc=await this.db.collection<{_id:string;[key:string]:any}>('settings').findOne({_id:this.brandingId},{projection:{'logo.bytes':0,'favicon.bytes':0}});
  if(!doc)return {...DEFAULT_BRANDING};
  const accentColor=normalizeHexColor(doc.accentColor)||DEFAULT_BRANDING.accentColor;
  return {
   appName:typeof doc.appName==='string'&&doc.appName.trim()?doc.appName:DEFAULT_BRANDING.appName,
   workspaceLabel:typeof doc.workspaceLabel==='string'?doc.workspaceLabel:DEFAULT_BRANDING.workspaceLabel,
   loginHeadline:typeof doc.loginHeadline==='string'&&doc.loginHeadline.trim()?doc.loginHeadline:DEFAULT_BRANDING.loginHeadline,
   loginSubtitle:typeof doc.loginSubtitle==='string'?doc.loginSubtitle:DEFAULT_BRANDING.loginSubtitle,
   accentColor,
   logoIncludesName:doc.logoIncludesName===true,
   logoUrl:doc.logo?.version?`/api/branding/logo?v=${encodeURIComponent(doc.logo.version)}`:null,
   faviconUrl:doc.favicon?.version?`/api/branding/favicon?v=${encodeURIComponent(doc.favicon.version)}`:null,
   updatedAt:doc.updatedAt?new Date(doc.updatedAt).toISOString():null
  };
 }
 async updateBranding(user:User,input:any):Promise<PublicBranding> {
  requireAdmin(user);
  const changes:Record<string,unknown>={};
  if(input.appName!==undefined){
   const cleaned=textInput(input.appName,'app name',60,1).replace(/[\r\n\x00-\x1f]/g,' ').trim();
   if(!cleaned)throw new Problem(400,'Invalid app name');
   changes.appName=cleaned;
  }
  if(input.workspaceLabel!==undefined){
   changes.workspaceLabel=textInput(input.workspaceLabel,'workspace label',40,0).replace(/[\r\n\x00-\x1f]/g,' ').trim();
  }
  if(input.loginHeadline!==undefined){
   const cleaned=textInput(input.loginHeadline,'sign-in headline',120,1).replace(/\r\n?/g,'\n').replace(/[\x00-\x09\x0b-\x1f]/g,'').trim();
   if(!cleaned)throw new Problem(400,'Invalid sign-in headline');
   changes.loginHeadline=cleaned;
  }
  if(input.loginSubtitle!==undefined){
   changes.loginSubtitle=textInput(input.loginSubtitle,'sign-in subtitle',240,0).replace(/[\r\n\x00-\x1f]/g,' ').trim();
  }
  if(input.accentColor!==undefined){
   const color=normalizeHexColor(input.accentColor);
   if(!color)throw new Problem(400,'App color must be a valid hex color such as #2563eb');
   changes.accentColor=color;
  }
  if(input.logoIncludesName!==undefined){
   if(typeof input.logoIncludesName!=='boolean')throw new Problem(400,'Choose whether the logo already includes the app name');
   changes.logoIncludesName=input.logoIncludesName;
  }
  if(!Object.keys(changes).length)throw new Problem(400,'No branding settings provided');
  await retryUpsert(()=>this.db.collection<{_id:string;[key:string]:any}>('settings').updateOne({_id:this.brandingId},{$set:{...changes,updatedAt:new Date(),updatedBy:String(user._id)}},{upsert:true}));
  return this.getBranding();
 }
 async setBrandingAsset(user:User,kind:BrandAssetKind,bytes:Buffer):Promise<PublicBranding> {
  requireAdmin(user);
  const type=validateBrandAsset(kind,bytes);
  const version=randomBytes(8).toString('hex');
  await retryUpsert(()=>this.db.collection<{_id:string;[key:string]:any}>('settings').updateOne(
   {_id:this.brandingId},
   {$set:{[kind]:{bytes:new Binary(bytes),type,size:bytes.length,version},updatedAt:new Date(),updatedBy:String(user._id)}},
   {upsert:true}
  ));
  return this.getBranding();
 }
 async deleteBrandingAsset(user:User,kind:BrandAssetKind):Promise<PublicBranding> {
  requireAdmin(user);
  await this.db.collection<{_id:string;[key:string]:any}>('settings').updateOne(
   {_id:this.brandingId},
   {$unset:{[kind]:''},$set:{updatedAt:new Date(),updatedBy:String(user._id)}}
  );
  return this.getBranding();
 }
 async getBrandingAsset(kind:BrandAssetKind):Promise<{bytes:Buffer;type:string;version:string}|null> {
  const doc=await this.db.collection<{_id:string;[key:string]:any}>('settings').findOne({_id:this.brandingId},{projection:{[kind]:1}});
  const asset=doc?.[kind];
  if(!asset?.bytes||typeof asset.type!=='string'||typeof asset.version!=='string')return null;
  return {bytes:Buffer.from(asset.bytes.buffer),type:asset.type,version:asset.version};
 }
 async resetBranding(user:User):Promise<PublicBranding> {
  requireAdmin(user);
  await this.db.collection<{_id:string}>('settings').deleteOne({_id:this.brandingId});
  return this.getBranding();
 }
 hasVisualFeedback(input:any){
  return Boolean(input?.pin||input?.pdfPin||input?.screenshot||input?.fileFeedback?.pin);
 }
 formatProofFeedbackComment(title:unknown,description:unknown,page:string,proof:Record<string,any>,connectedFileId?:string){
  const summary=textInput(title,'summary',200).replace(/[\r\n]+/g,' ');
  const details=textInput(description??'','details',4500,0);
  const uploadId=reviewUploadId(page);
  const fileId=uploadId||connectedFileId;
  const revision=fileId&&proof.fileRevisions?.find((rev:ProofFileRevision)=>rev.fileId===fileId);
  const fileLabel=uploadId?(proof.fileLabels?.[uploadId]||'Uploaded file'):connectedFileId?decodeURIComponent(new URL(page).pathname.slice(1)):null;
  const pageLabel=revision?`Revision ${revision.number} · ${fileLabel}`:fileLabel||page;
  const body=details?`**${summary}**\n\n${details}`:`**${summary}**`;
  if(!revision&&!connectedFileId&&(proof.pages?.length??0)<=1)return body;
  // Keep all of the feedback even when a long URL would exceed the comment limit.
  const labelLimit=5000-body.length-'Page: \n\n'.length;
  const label=pageLabel.length>labelLimit?pageLabel.slice(0,labelLimit-1)+'…':pageLabel;
  return `Page: ${label}\n\n${body}`;
 }
 async findActiveProofForPage(projectId:string,page:string,reviewToken?:unknown){
  if(reviewToken!=null){
   if(typeof reviewToken!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(reviewToken))return null;
   const invite=await this.invitation(reviewToken);
   if(invite?.kind==='review'&&invite.proofId&&invite.projectId===projectId&&invite.organizationId===this.organizationId){
    return this.db.collection('proofs').findOne({
     ...this.scope,_id:oid(invite.proofId),projectId,status:{$ne:'resolved'}
    });
   }
   return null;
  }
  return this.db.collection('proofs').findOne(
   {...this.scope,projectId,status:{$ne:'resolved'},pages:normalizeProofPage(page)},
   {sort:{createdAt:-1,_id:-1}}
  );
 }
 async activeProofCount(){
  return this.db.collection('proofs').countDocuments({...this.scope,status:{$ne:'resolved'}});
 }
 async proofs(params?:URLSearchParams){
  const filter:Record<string,any>={...this.scope};
  const projectId=params?.get('projectId');
  if(projectId){
   if(!/^[a-f0-9]{24}$/.test(projectId))throw new Problem(400,'Invalid project ID');
   filter.projectId=projectId;
  }
  const status=params?.get('status');
  if(status){
   if(!isStatus(status))throw new Problem(400,'Invalid status');
   filter.status=status;
  }
  if(params?.get('active')==='1'){
   filter.status={$ne:'resolved'};
  }
  const rawPage=params?.get('page');
  if(rawPage){
   const page=canonicalPage(rawPage);
   const normalized=normalizeProofPage(page);
   filter.pages=normalized;
  }
  const docs=await this.db.collection('proofs').find(filter).sort({createdAt:-1,_id:-1}).limit(200).toArray();
  if(!docs.length)return [];
  const ids=docs.map(d=>String(d._id));
  const earlierFiles=docs.flatMap(doc=>earlierConnectedIds(doc.fileRevisions)).map(oid);
  const hiddenConnections=await this.historicalConnections(ids,earlierFiles);
  const [issueCounts,changeCounts,connectionCounts,connectedFileCounts]=await Promise.all([
   this.db.collection('reports').aggregate([
    {$match:{...this.scope,proofId:{$in:ids}}},
    {$group:{_id:'$proofId',total:{$sum:1},open:{$sum:{$cond:[{$ne:['$status','resolved']},1,0]}}}}
   ]).toArray(),
   this.db.collection('proofComments').aggregate([
    {$match:{...this.scope,proofId:{$in:ids},deletedAt:null,changeRequired:true,changeResolvedAt:null}},
    {$group:{_id:'$proofId',open:{$sum:1}}}
   ]).toArray(),
   this.db.collection('folderConnections').aggregate([
    {$match:{...this.scope,proofId:{$in:ids},$or:[{kind:'folder'},{_id:{$nin:hiddenConnections.map(oid)}}]}},
    {$group:{_id:'$proofId',count:{$sum:1}}}
   ]).toArray(),
   this.db.collection('projectFiles').aggregate([
    {$match:{...this.scope,proofId:{$in:ids},status:'active',_id:{$nin:earlierFiles}}},
    {$group:{_id:'$proofId',count:{$sum:1}}}
   ]).toArray()
  ]);
  const issueMap=new Map(issueCounts.map(r=>[String(r._id),{total:r.total as number,open:r.open as number}]));
  const changeMap=new Map(changeCounts.map(r=>[String(r._id),r.open as number]));
  const connMap=new Map(connectionCounts.map(r=>[String(r._id),r.count as number]));
  const fileMap=new Map(connectedFileCounts.map(r=>[String(r._id),r.count as number]));
  return docs.map(doc=>{
   const id=String(doc._id);
   const counts=issueMap.get(id)??{total:0,open:0};
   return {
    ...presentProof(doc),
    totalIssueCount:counts.total,
    openIssueCount:counts.open,
    openChangeCount:changeMap.get(id)??0,
    connectionCount:connMap.get(id)??0,
    connectedFileCount:fileMap.get(id)??0
   };
  });
 }
 async proof(id:string){
  const doc=await this.db.collection('proofs').findOne({...this.scope,_id:oid(id)});
  if(!doc)throw new Problem(404,'Proof not found');
  return presentProof(doc);
 }
 async proofSummary(id:string,fileId?:string){
  if(!/^[a-f0-9]{24}$/.test(id))return null;
  const doc=await this.db.collection('proofs').findOne(
   {...this.scope,_id:oid(id)},
   {projection:{title:1,proofNumber:1,status:1,...(fileId?{fileRevisions:1}:{})}}
  );
  if(!doc)return null;
  const history=fileId?proofFileHistory(doc.fileRevisions,fileId):[];
  return {
   _id:String(doc._id),title:doc.title,proofNumber:doc.proofNumber,status:doc.status,
   ...(history.length?{fileRevision:history.find(rev=>rev.fileId===fileId)!.number,revisionCount:history.length}:{})
  };
 }
 async openProofIssueCount(id:string){
  return this.db.collection('reports').countDocuments({...this.scope,proofId:id,status:{$ne:'resolved'}});
 }
 async openProofChangeRequestCount(id:string){
  return this.db.collection('proofComments').countDocuments({
   ...this.scope,proofId:id,deletedAt:null,changeRequired:true,changeResolvedAt:null
  });
 }
 async proofRequestedChanges(id:string){
  const items=await this.db.collection('proofComments').find(
   {...this.scope,proofId:id,deletedAt:null,changeRequired:true},
   {projection:{projectId:0}}
  ).sort({createdAt:1,_id:1}).toArray();
  await this.populateMentions(items);
  return items;
 }
 async proofActivity(id:string,offset=0,limit=300,focus?:string|null){
  return this.activityTimeline('proof',id,offset,limit,focus);
 }
 private async historicalConnections(proofIds:string[],earlierFiles:ObjectId[]):Promise<string[]>{
  if(!earlierFiles.length)return [];
  const rows=await this.db.collection('projectFiles').aggregate([
   {$match:{...this.scope,proofId:{$in:proofIds},connectionId:{$type:'string'}}},
   {$group:{_id:'$connectionId',historicalOnly:{$min:{$in:['$_id',earlierFiles]}}}},
   {$match:{historicalOnly:true}}
  ]).toArray();
  return rows.map(row=>String(row._id));
 }
 async proofDetail(user:User,id:string,offset=0,limit=300,focus?:string|null){
  const thread=await this.proofActivity(id,offset,limit,focus);
  const proof=await this.proof(id);
  const [linkedIssues,requestedChanges,mentionable,invitation,proofFolders]=await Promise.all([
   this.db.collection('reports').find({...this.scope,proofId:id},{projection:{screenshot:0}}).sort({createdAt:-1,_id:-1}).toArray(),
   this.proofRequestedChanges(id),
   user.guest?[]:this.mentionableUsers(proof.projectId),
   proof.invitationId&&/^[a-f0-9]{24}$/.test(proof.invitationId)
    ?this.db.collection('invitations').findOne({...this.scope,_id:oid(proof.invitationId)},{projection:{expiresAt:1,revokedAt:1,rules:1}})
    :Promise.resolve(null),
   this.listFolderConnections(new URLSearchParams({projectId:proof.projectId,proofId:id}))
  ]);
  const issues=linkedIssues.map(presentReport);
  const earlier=new Set(earlierConnectedIds(proof.fileRevisions));
  const connectedFiles=proofFolders.files.filter(file=>!earlier.has(String(file._id)));
  const hidden=new Set(await this.historicalConnections([id],[...earlier].map(oid)));
  const connections=proofFolders.connections.filter(conn=>conn.kind==='folder'||!hidden.has(String(conn._id)));
  return {
   proof:{
    ...proof,
    totalIssueCount:issues.length,
    openIssueCount:issues.filter(item=>item.status!=='resolved').length,
    openChangeCount:requestedChanges.filter((item:any)=>!item.changeResolvedAt).length,
    connectionCount:connections.length,
    connectedFileCount:connectedFiles.filter((f:any)=>f.status==='active').length
   },
   linkedIssues:issues,
   connections,
   connectedFiles,
   ...thread,
   requestedChanges,
   mentionable,
   invitation:invitation?{
    id:String(invitation._id),
    expiresAt:invitation.expiresAt??null,
    revokedAt:invitation.revokedAt??null,
    recipientCount:Array.isArray(invitation.rules)?invitation.rules.length:0,
    active:!invitation.revokedAt&&(!invitation.expiresAt||new Date(invitation.expiresAt)>new Date())
   }:null
  };
 }
 async proofRevisionChoices(user:User,id:string,query:string){
  if(user.guest)throw new Problem(403,'Account required');
  const proof=await this.proof(id);
  const used=(proof.fileRevisions??[]).map((rev:ProofFileRevision)=>oid(rev.fileId));
  const match=new RegExp(textInput(query,'filename',200,0).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');
  const scope={...this.scope,projectId:proof.projectId};
  const uploadIds=Object.keys(proof.fileLabels??{}).map(oid);
  const [uploads,locals]=await Promise.all([
   this.db.collection('uploads').find({
    ...scope,_id:{$nin:used,...(user.role==='admin'?{}:{$in:uploadIds})},name:match
   },{projection:{name:1,size:1,createdAt:1}}).sort({_id:-1}).limit(100).toArray(),
   this.db.collection('projectFiles').find({
    ...scope,proofId:id,status:'active',_id:{$nin:used},relativePath:match
   },{projection:{relativePath:1,size:1,createdAt:1}}).sort({_id:-1}).limit(100).toArray()
  ]);
  return [
   ...locals.map(f=>({source:'local',fileId:String(f._id),name:f.relativePath,size:f.size,createdAt:f.createdAt})),
   ...uploads.map(f=>({source:'upload',fileId:String(f._id),name:f.name,size:f.size,createdAt:f.createdAt}))
  ];
 }
 async addProofFileRevision(user:User,id:string,input:any){
  if(user.guest)throw new Problem(403,'Account required');
  const proof=await this.db.collection('proofs').findOne({...this.scope,_id:oid(id)});
  if(!proof)throw new Problem(404,'Proof not found');
  if(proof.status==='resolved')throw new Problem(409,'Reopen this proof before adding a revision');
  await this.requireGuideEditor(user,id);
  const currentId=String(oid(input.currentFileId));
  const fileId=String(oid(input.fileId));
  if(input.source!=='local'&&input.source!=='upload')throw new Problem(400,'Choose a connected file or upload');
  const revisions:ProofFileRevision[]=proof.fileRevisions??[];
  const history=proofFileHistory(revisions,currentId);
  if(history.length&&history.at(-1)!.fileId!==currentId)throw new Problem(409,'A newer revision is available. Refresh the proof.');
  if(currentId===fileId||revisions.some(rev=>rev.fileId===fileId)){
   throw new Problem(409,'This file is already part of a revision history on this proof.');
  }
  const pages:string[]=proof.pages;
  const currentSource=pages.some(page=>reviewUploadId(page)===currentId)?'upload':'local';
  const scope={...this.scope,projectId:proof.projectId};
  const lookup=async(fileId:string,source:FileSourceKind,current:boolean)=>{
   if(source==='upload'){
    if(!current&&!pages.some(page=>reviewUploadId(page)===fileId))requireAdmin(user);
    const file=await this.db.collection('uploads').findOne({...scope,_id:oid(fileId)},{projection:{name:1,createdAt:1,createdBy:1}});
    if(!file)throw new Problem(404,'Uploaded file not found in this project');
    return {fileId,source,name:String(file.name),addedAt:file.createdAt,addedBy:String(file.createdBy)};
   }
   const file=await this.db.collection('projectFiles').findOne({
    ...scope,proofId:id,_id:oid(fileId),...(current?{}:{status:'active'})
   },{projection:{relativePath:1,createdAt:1,lastSyncedBy:1}});
   if(!file)throw new Problem(404,'Connected file not found on this proof');
   return {fileId,source,name:String(file.relativePath),addedAt:file.createdAt,addedBy:String(file.lastSyncedBy)};
  };
  const [current,next]=await Promise.all([lookup(currentId,currentSource,true),lookup(fileId,input.source,false)]);
  const now=new Date();
  const rootId=history[0]?.rootId??currentId;
  if(!history.length)revisions.push({...current,rootId,number:1});
  const revision:ProofFileRevision={...next,rootId,number:(history.length||1)+1,addedAt:now,addedBy:String(user._id)};
  revisions.push(revision);

  // Only the current upload is a review page. Reusing another page on the
  // same proof folds that page into the history without duplicating it.
  const nextPages=pages.filter(page=>reviewUploadId(page)!==fileId);
  const labels={...proof.fileLabels};
  const label=labels[currentId];
  delete labels[currentId];
  const index=nextPages.findIndex(page=>reviewUploadId(page)===currentId);
  if(index>=0)nextPages.splice(index,1);
  if(next.source==='upload'){
   nextPages.splice(index>=0?index:nextPages.length,0,uploadPageUrl(fileId));
   labels[fileId]=label&&label!==current.name?label:labels[fileId]||next.name;
  }
  const prepared=await this.prepareProofPages(proof.projectId,nextPages,labels,undefined,true);
  const nextVersion=this.nextStateVersion(proof);
  const result=await this.db.collection('proofs').updateOne(
   this.workflowCasFilter(proof._id,proof),
   {$set:{...prepared,fileRevisions:revisions,updatedAt:now,stateVersion:nextVersion}}
  );
  if(!result.matchedCount)throw new Problem(409,'The proof changed. Refresh it before adding a revision.');
  await this.syncProofInvitations(id,prepared,proof.notes,nextVersion,proof.guideNotesVersion??0);
  return revision;
 }
 async updateProof(user:User,id:string,input:any){
  return this.applyProofUpdate(user,id,input);
 }
 private async applyProofUpdate(user:User,id:string,input:any,options:WorkflowOptions={}){
  return this.applyWorkflowUpdate('proof',user,id,input,options);
 }
 private async requireGuideEditor(user:User,id:string){
  if(user.role==='admin')return;
  const active=await this.db.collection('invitations').findOne({
   ...this.scope,kind:'review',proofId:id,revokedAt:{$exists:false},
   $or:[{expiresAt:{$gt:new Date()}},{expiresAt:null}]
  },{projection:{_id:1}});
  if(active)requireAdmin(user);
 }
 private async syncProofInvitations(id:string,preparedPages:{pages:string[];fileLabels:Record<string,string>},nextNotes:string|undefined,stateVersion:number,notesVersion=stateVersion){
  const {pages,fileLabels}=preparedPages;
  const filesOnly=Object.keys(fileLabels).length===pages.length;
  await this.db.collection('invitations').updateMany({
   ...this.scope,kind:'review',proofId:id,revokedAt:{$exists:false},
   $or:[{proofStateVersion:{$lt:stateVersion}},{proofStateVersion:{$exists:false}}]
  },[{$set:{
   reviewPages:{$literal:pages},fileLabels:{$literal:fileLabels},filesOnly,proofStateVersion:stateVersion,
   reviewMode:filesOnly?'files':{$cond:[{$eq:['$reviewMode','visitor']},'visitor','guide']},
   // A page edit can overtake a notes edit. Keep invitation-specific notes until a later proof edit replaces them.
   reviewNotes:{$cond:[
    {$lt:[{$ifNull:['$proofStateVersion',0]},notesVersion]},{$literal:nextNotes??''},'$reviewNotes'
   ]}
  }}]);
 }
 async setProofApproval(user:User,id:string,approved:unknown){
  return this.applyApproval('proof',user,id,approved);
 }
 async addProofComment(author:User|(()=>Promise<User>),id:string,body:unknown,options:{replyToId?:unknown;action?:unknown;allowGuestAction?:boolean;unverifiedAuthor?:boolean}={}){
  const text=commentText(body),proof=await this.proof(id);
  const {replyToId,action,allowGuestAction,...source}=options;
  if(action==='require_changes'&&proof.status==='resolved')throw resolvedProofChangeError();
  if(action!==undefined){
   if(action!=='require_changes'&&action!=='approve')throw new Problem(400,'Invalid comment action');
   if(replyToId!==undefined)throw new Problem(400,'Comment actions cannot be used on replies');
  }
  let thread;
  if(replyToId!==undefined){
   const target=await this.db.collection('proofComments').findOne(
    {...this.scope,proofId:id,_id:oid(replyToId),deletedAt:null},{projection:{parentId:1}}
   );
   if(!target)throw new Problem(404,'Comment not found');
   thread={parentId:target.parentId??String(target._id),replyToId:String(target._id)};
  }
  const user=typeof author==='function'?await author():author;
  if(action!==undefined){
   if(user.guest&&!(allowGuestAction&&action==='require_changes'))throw new Problem(403,'Account required');
   if(action==='approve'&&!proof.requiredApproverIds.includes(String(user._id))){
    throw new Problem(403,'Only required approvers can approve this proof');
   }
  }
  const mentions=options.unverifiedAuthor?[]:await this.commentMentions(proof.projectId,text);
  const now=new Date();
  const changeFields=action==='require_changes'?{changeRequired:true,changeResolvedAt:null,changeResolvedBy:null}:{};
  const comment={...this.scope,_id:new ObjectId(),proofId:id,authorId:String(user._id),body:text,mentions,createdAt:now,...changeFields,...source,...thread};
  await this.db.collection('proofComments').insertOne({...comment,projectId:proof.projectId});
  if(action){
   try{
    if(action==='approve')await this.setProofApproval(user,id,true);
    else await this.applyProofUpdate(user,id,{status:'changes_required'},{
     requestChanges:true,revokeOwnApproval:true,allowGuestStatusChange:allowGuestAction&&action==='require_changes'
    });
   }catch(error){
    if(error instanceof Problem)await this.db.collection('proofComments').deleteOne({...this.scope,_id:comment._id});
    throw error;
   }
  }
  await this.db.collection('proofs').updateOne({...this.scope,_id:proof._id},{$max:{updatedAt:now}});
  return comment;
 }
 private appendRevision(existing:FileRevisionRecord[]|undefined,entry:FileRevisionRecord){
  const next=[...(Array.isArray(existing)?existing:[]),entry];
  return next.length<=100?next:[next[0],...next.slice(-99)];
 }
 private async fileFeedbackStats(projectId:string,fileIds:string[]){
  if(!fileIds.length)return new Map<string,{total:number;open:number;byRevision:Record<string,number>}>();
  const rows=await this.db.collection('reports').aggregate([
   {$match:{...this.scope,projectId,'fileFeedback.fileId':{$in:fileIds}}},
   {$group:{
    _id:{fileId:'$fileFeedback.fileId',revision:{$ifNull:['$fileFeedback.revisionNumber',1]}},
    total:{$sum:1},
    open:{$sum:{$cond:[{$ne:['$status','resolved']},1,0]}}
   }}
  ]).toArray();
  const map=new Map<string,{total:number;open:number;byRevision:Record<string,number>}>();
  for(const row of rows){
   const fileId=String(row._id.fileId);
   const rev=String(row._id.revision);
   const stats=map.get(fileId)??{total:0,open:0,byRevision:{}};
   stats.total+=row.total;
   stats.open+=row.open;
   stats.byRevision[rev]=(stats.byRevision[rev]||0)+row.total;
   map.set(fileId,stats);
  }
  return map;
 }
 async projectFiles(projectId:string,params?:URLSearchParams){
  const project=await this.project(projectId);
  const filter:Record<string,unknown>={...this.scope,projectId};
  const status=params?.get('status');
  if(status==='active'||status==='deleted')filter.status=status;
  const kind=params?.get('kind');
  if(kind&&kind!=='all'){
   if(!isMediaKind(kind))throw new Problem(400,'Invalid file type filter');
   filter.mediaKind=kind;
  }
  const query=params?.get('q')?.trim();
  if(query){
   const pattern=textInput(query,'search',200).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
   filter.$or=[{relativePath:{$regex:pattern,$options:'i'}},{name:{$regex:pattern,$options:'i'}}];
  }
  const docs=await this.db.collection<Record<string,any>>('projectFiles').find(filter,{projection:{revisions:{$slice:-20}}}).sort({status:1,relativePath:1}).limit(2000).toArray();
  const stats=await this.fileFeedbackStats(projectId,docs.map(doc=>String(doc._id)));
  const files:Record<string,any>[]=docs.map(doc=>{
   const counts=stats.get(String(doc._id));
   return {
    ...doc,
    openFeedbackCount:counts?.open??0,
    totalFeedbackCount:counts?.total??0,
    feedbackByRevision:counts?.byRevision??{}
   };
  });
  return {
   project:{_id:project._id,name:project.name,folderMeta:project.folderMeta??null},
   files
  };
 }
 private async withFileSyncLock<T>(scope:string,run:()=>Promise<T>){
  const locks=this.db.collection<{_id:string;claim:string;expiresAt:Date}>('fileSyncLocks');
  const _id=this.organizationId+':'+scope,claim=secret(),now=new Date();
  try{
   await locks.updateOne({_id,expiresAt:{$lte:now}},{$set:{claim,expiresAt:new Date(now.getTime()+60_000)}},{upsert:true});
  }catch(error){
   if(isDuplicateKey(error))throw new Problem(409,'A folder sync is already in progress. Try again shortly.');
   throw error;
  }
  try{
   return await run();
  }finally{
   await locks.deleteOne({_id,claim});
  }
 }
 private async reconcileScopedFiles(
  user:User,
  projectId:string,
  scope:{connectionId:string|null;proofId:string|null},
  input:any
 ){
  if(user.guest)throw new Problem(403,'A member account is required to sync project folders');
  const entries=fileSyncEntriesInput(input?.entries);
  const scanComplete=input?.scanComplete!==false;
  const confirmEmpty=input?.confirmEmpty===true;
  let partial=input?.partial===true||!scanComplete;
  let rootLabel:string|undefined;
  if(input?.rootLabel!==undefined&&input?.rootLabel!==null&&input?.rootLabel!==''){
   const raw=textInput(input.rootLabel,'folder name',120);
   if(/[\\/]/.test(raw)||raw==='.'||raw==='..')throw new Problem(400,'Folder name must not contain path separators');
   rootLabel=raw;
  }
  const collection=this.db.collection('projectFiles');
  const scopeFilter=scope.connectionId
   ?{...this.scope,projectId,connectionId:scope.connectionId}
   :{
    ...this.scope,projectId,
    $and:[
     {$or:[{connectionId:null},{connectionId:{$exists:false}}]},
     {$or:[{proofId:null},{proofId:{$exists:false}}]},
     {connectionDeleted:{$ne:true}}
    ]
   };
  // Keep deletes and parking ahead of their dependent moves, even across batches.
  const operations:AnyBulkWriteOperation[]=[];
  const updateFile=(_id:ObjectId,update:Document)=>{
   operations.push({updateOne:{filter:{...this.scope,projectId,_id},update}});
  };
  const existingDocs=await collection.find(scopeFilter).toArray();
  const activeByPath=new Map<string,Record<string,any>>();
  const deletedDocs:Record<string,any>[]=[];
  for(const doc of existingDocs){
   if(doc.status==='deleted')deletedDocs.push(doc);
   else activeByPath.set(doc.relativePath,doc);
  }
  // Defense-in-depth against disconnected/unmounted network shares appearing transiently empty:
  // never interpret an empty scan over an existing populated directory as bulk deletion unless explicitly confirmed.
  let requiresEmptyConfirmation=false;
  if(!partial&&entries.length===0&&activeByPath.size>0&&!confirmEmpty){
   partial=true;
   requiresEmptyConfirmation=true;
  }
  const incomingByPath=new Map(entries.map(entry=>[entry.relativePath,entry]));
  const now=new Date();
  const actorId=String(user._id);
  const summary:SyncSummary={added:0,modified:0,renamed:0,deleted:0,restored:0,unchanged:0};

  // Parking changes only relativePath. Recover the original name from the saved
  // metadata, including after a crash that already moved another file into it.
  const displaced:Record<string,any>[]=[];
  for(const [path,doc] of activeByPath){
   if(path!==`__rename_tmp__/${doc._id}`)continue;
   const original=doc.folder?doc.folder+'/'+doc.name:doc.name;
   if(!original||original===path)continue;
   activeByPath.delete(path);
   doc.relativePath=original;
   if(activeByPath.has(original)&&!partial){
    displaced.push(doc);
   }else if(activeByPath.has(original)){
    updateFile(doc._id,{$set:{status:'deleted',relativePath:original,deletedAt:now}});
    deletedDocs.push(doc);
   }else{
    updateFile(doc._id,{$set:{relativePath:original}});
    activeByPath.set(original,doc);
   }
  }
  // Defer every displaced identity, including interior links and cycles.
  const activeFps=new Set([...activeByPath.values(),...displaced].map(doc=>doc.currentFingerprint));
  const incomingFps=new Set(entries.map(entry=>entry.fingerprint));
  const deferredChainPaths=new Set<string>();

  // Pass 1: Still-present active files (unchanged or modified in place).
  for(const [relativePath,existing] of activeByPath){
   const incoming=incomingByPath.get(relativePath);
   if(!incoming)continue;
   const mimeType=inferMimeType(relativePath,incoming.mimeType);
   const mediaKind=classifyFile(relativePath,mimeType).kind;
   const nextMeta=incoming.meta?{...(existing.meta||{}),...incoming.meta}:existing.meta;
   if(existing.currentFingerprint===incoming.fingerprint){
    summary.unchanged++;
    const setFields:Record<string,unknown>={lastSeenAt:now,lastSyncedBy:actorId};
    if(existing.size!==incoming.size)setFields.size=incoming.size;
    if(existing.lastModified!==incoming.lastModified)setFields.lastModified=incoming.lastModified;
    if(existing.mimeType!==mimeType)setFields.mimeType=mimeType;
    if(existing.mediaKind!==mediaKind)setFields.mediaKind=mediaKind;
    if(incoming.meta)setFields.meta=nextMeta;
    updateFile(existing._id,{$set:setFields});
   }else if(!partial&&(activeFps.has(incoming.fingerprint)||incomingFps.has(existing.currentFingerprint))){
    deferredChainPaths.add(relativePath);
   }else{
    summary.modified++;
    const nextRevision=(existing.currentRevision||1)+1;
    const rev:FileRevisionRecord={
     revision:nextRevision,event:'modified',relativePath,fingerprint:incoming.fingerprint,
     size:incoming.size,lastModified:incoming.lastModified,mimeType,detectedAt:now,detectedBy:actorId
    };
    const revisions=this.appendRevision(existing.revisions,rev);
    updateFile(existing._id,{$set:{
     mimeType,mediaKind,size:incoming.size,lastModified:incoming.lastModified,
     currentFingerprint:incoming.fingerprint,currentRevision:nextRevision,
     ...(nextMeta?{meta:nextMeta}:{}),revisions,updatedAt:now,lastSeenAt:now,lastSyncedBy:actorId
    }});
   }
  }

  const disappearedActive=partial?[]:[...activeByPath.values()].filter(doc=>!incomingByPath.has(doc.relativePath)||deferredChainPaths.has(doc.relativePath)).concat(displaced);
  const newEntries=entries.filter(entry=>!activeByPath.has(entry.relativePath)||deferredChainPaths.has(entry.relativePath));

  // Pass 2: Match renames/moves (disappeared active file + new path with identical SHA-256 fingerprint).
  const matchedRenames:Array<{doc:Record<string,any>;entry:typeof entries[number]}>=[];
  const matchedDisappearedIds=new Set<string>();
  const matchedNewPaths=new Set<string>();
  if(!partial&&disappearedActive.length&&newEntries.length){
   const byFingerprint=new Map<string,Record<string,any>[]>();
   for(const doc of disappearedActive){
    const bucket=byFingerprint.get(doc.currentFingerprint)??[];
    bucket.push(doc);
    byFingerprint.set(doc.currentFingerprint,bucket);
   }
   for(const entry of newEntries){
    const candidates=byFingerprint.get(entry.fingerprint);
    if(!candidates?.length)continue;
    const entryName=fileNameOf(entry.relativePath);
    const entryFolder=parentFolderOf(entry.relativePath);
    let bestIdx=candidates.findIndex(c=>c.name===entryName);
    if(bestIdx===-1)bestIdx=candidates.findIndex(c=>c.folder===entryFolder);
    if(bestIdx===-1)bestIdx=0;
    const [matched]=candidates.splice(bestIdx,1);
    matchedRenames.push({doc:matched,entry});
    matchedDisappearedIds.add(String(matched._id));
    matchedNewPaths.add(entry.relativePath);
   }
  }

  // Pass 3: Mark remaining disappeared active files as deleted (before applying renames so freed paths are clear).
  for(const doc of disappearedActive){
   if(matchedDisappearedIds.has(String(doc._id)))continue;
   summary.deleted++;
   const rev:FileRevisionRecord={
    revision:doc.currentRevision||1,event:'deleted',relativePath:doc.relativePath,
    fingerprint:doc.currentFingerprint,size:doc.size,lastModified:doc.lastModified,
    mimeType:doc.mimeType,detectedAt:now,detectedBy:actorId
   };
   const revisions=this.appendRevision(doc.revisions,rev);
   updateFile(doc._id,{$set:{
    status:'deleted',relativePath:doc.relativePath,deletedAt:now,updatedAt:now,lastSyncedBy:actorId,revisions
   }});
  }

  // Apply matched renames (park colliding source paths first so rename chains never hit the unique index).
  if(matchedRenames.length){
   const targetPaths=new Set(matchedRenames.map(r=>r.entry.relativePath));
   for(const {doc} of matchedRenames){
    if(targetPaths.has(doc.relativePath)){
     updateFile(doc._id,{$set:{relativePath:`__rename_tmp__/${doc._id}`}});
    }
   }
   for(const {doc,entry} of matchedRenames){
    summary.renamed++;
    const mimeType=inferMimeType(entry.relativePath,entry.mimeType);
    const mediaKind=classifyFile(entry.relativePath,mimeType).kind;
    const nextRevision=(doc.currentRevision||1)+1;
    const previousPaths=[...new Set([...(Array.isArray(doc.previousPaths)?doc.previousPaths:[]),doc.relativePath])].slice(-50);
    const rev:FileRevisionRecord={
     revision:nextRevision,event:'renamed',relativePath:entry.relativePath,previousPath:doc.relativePath,
     fingerprint:entry.fingerprint,size:entry.size,lastModified:entry.lastModified,mimeType,detectedAt:now,detectedBy:actorId
    };
    const revisions=this.appendRevision(doc.revisions,rev);
    const nextMeta=entry.meta?{...(doc.meta||{}),...entry.meta}:doc.meta;
    updateFile(doc._id,{$set:{
     relativePath:entry.relativePath,name:fileNameOf(entry.relativePath),folder:parentFolderOf(entry.relativePath),
     mimeType,mediaKind,size:entry.size,lastModified:entry.lastModified,
     currentRevision:nextRevision,previousPaths,...(nextMeta?{meta:nextMeta}:{}),
     revisions,updatedAt:now,lastSeenAt:now,lastSyncedBy:actorId
    }});
   }
  }

  // Pass 4: Restore previously deleted files or insert brand-new files.
  const remainingDeleted=[...deletedDocs];
  for(const entry of newEntries){
   if(matchedNewPaths.has(entry.relativePath))continue;
   const mimeType=inferMimeType(entry.relativePath,entry.mimeType);
   const mediaKind=classifyFile(entry.relativePath,mimeType).kind;
   let deletedIdx=remainingDeleted.findIndex(d=>d.relativePath===entry.relativePath);
   if(deletedIdx===-1){
    const sameFp=remainingDeleted.filter(d=>d.currentFingerprint===entry.fingerprint);
    if(sameFp.length===1)deletedIdx=remainingDeleted.indexOf(sameFp[0]);
   }
   if(deletedIdx!==-1){
    const [restored]=remainingDeleted.splice(deletedIdx,1);
    summary.restored++;
    const nextRevision=(restored.currentRevision||1)+1;
    const moved=restored.relativePath!==entry.relativePath;
    const previousPaths=moved
     ?[...new Set([...(Array.isArray(restored.previousPaths)?restored.previousPaths:[]),restored.relativePath])].slice(-50)
     :(Array.isArray(restored.previousPaths)?restored.previousPaths:[]);
    const rev:FileRevisionRecord={
     revision:nextRevision,event:'restored',relativePath:entry.relativePath,
     ...(moved?{previousPath:restored.relativePath}:{}),
     fingerprint:entry.fingerprint,size:entry.size,lastModified:entry.lastModified,mimeType,detectedAt:now,detectedBy:actorId
    };
    const revisions=this.appendRevision(restored.revisions,rev);
    const nextMeta=entry.meta?{...(restored.meta||{}),...entry.meta}:restored.meta;
    updateFile(restored._id,{$set:{
     status:'active',deletedAt:null,relativePath:entry.relativePath,name:fileNameOf(entry.relativePath),
     folder:parentFolderOf(entry.relativePath),mimeType,mediaKind,size:entry.size,lastModified:entry.lastModified,
     currentFingerprint:entry.fingerprint,currentRevision:nextRevision,previousPaths,
     ...(nextMeta?{meta:nextMeta}:{}),revisions,updatedAt:now,lastSeenAt:now,lastSyncedBy:actorId
    }});
   }else{
    summary.added++;
    const rev:FileRevisionRecord={
     revision:1,event:'created',relativePath:entry.relativePath,fingerprint:entry.fingerprint,
     size:entry.size,lastModified:entry.lastModified,mimeType,detectedAt:now,detectedBy:actorId
    };
    operations.push({insertOne:{document:{
     ...this.scope,_id:new ObjectId(),projectId,
     connectionId:scope.connectionId,proofId:scope.proofId,
     relativePath:entry.relativePath,
     name:fileNameOf(entry.relativePath),folder:parentFolderOf(entry.relativePath),
     mimeType,mediaKind,size:entry.size,lastModified:entry.lastModified,
     currentFingerprint:entry.fingerprint,currentRevision:1,status:'active',previousPaths:[],
     ...(entry.meta?{meta:entry.meta}:{}),revisions:[rev],
     createdAt:now,updatedAt:now,deletedAt:null,lastSeenAt:now,lastSyncedBy:actorId
    }}});
   }
  }

  for(let i=0;i<operations.length;i+=500)await collection.bulkWrite(operations.slice(i,i+500),{ordered:true});
  const activeCount=await collection.countDocuments({...scopeFilter,status:'active'});
  return {summary,partial,requiresEmptyConfirmation,preservedActiveCount:requiresEmptyConfirmation?activeByPath.size:0,activeCount,rootLabel,now,actorId};
 }
 async syncProjectFiles(user:User,projectId:string,input:any){
  return this.withFileSyncLock('project:'+oid(projectId),async()=>{
   const project=await this.project(projectId);
   const outcome=await this.reconcileScopedFiles(user,projectId,{connectionId:null,proofId:null},input);
   const nextFolderMeta={
    ...(project.folderMeta||{}),
    ...(outcome.rootLabel?{rootLabel:outcome.rootLabel}:{}),
    lastSyncedAt:outcome.now,
    lastSyncedBy:outcome.actorId,
    fileCount:outcome.activeCount
   };
   await this.db.collection('projects').updateOne({...this.scope,_id:oid(projectId)},{$set:{folderMeta:nextFolderMeta}});
   const listing=await this.projectFiles(projectId);
   return {
    summary:outcome.summary,partial:outcome.partial,requiresEmptyConfirmation:outcome.requiresEmptyConfirmation,
    preservedActiveCount:outcome.preservedActiveCount,...listing
   };
  });
 }
 async createFolderConnection(user:User,input:any){
  if(user.guest)throw new Problem(403,'A member account is required to connect folders');
  const projectId=textInput(input?.projectId,'project ID',24);
  await this.project(projectId);
  let proofId:string|null=null;
  if(input?.proofId!==undefined&&input?.proofId!==null&&input?.proofId!==''){
   const proof=await this.proof(textInput(input.proofId,'proof ID',24));
   if(proof.projectId!==projectId)throw new Problem(400,'Proof belongs to a different project');
   proofId=String(proof._id);
  }
  const rawLabel=textInput(input?.label,'connection name',120);
  if(/[\\/]/.test(rawLabel)||rawLabel==='.'||rawLabel==='..')throw new Problem(400,'Connection name must not contain path separators');
  const kind=input?.kind==='files'?'files':'folder';
  const now=new Date();
  const doc={
   ...this.scope,_id:new ObjectId(),projectId,proofId,label:rawLabel,kind,
   createdBy:String(user._id),createdAt:now,updatedAt:now,lastSyncedAt:null as Date|null,
   lastSyncedBy:null as string|null,fileCount:0
  };
  await this.db.collection('folderConnections').insertOne(doc);
  return doc;
 }
 async syncFolderConnection(user:User,connectionId:string,input:any){
  return this.withFileSyncLock('connection:'+oid(connectionId),async()=>{
   const conn=await this.db.collection<Record<string,any>>('folderConnections').findOne({...this.scope,_id:oid(connectionId)});
   if(!conn)throw new Problem(404,'Folder connection not found');
   const projectId=String(conn.projectId);
   await this.project(projectId);
   const outcome=await this.reconcileScopedFiles(user,projectId,{connectionId:String(conn._id),proofId:conn.proofId??null},input);
   const setFields:Record<string,unknown>={
    lastSyncedAt:outcome.now,lastSyncedBy:outcome.actorId,updatedAt:outcome.now,fileCount:outcome.activeCount
   };
   if(outcome.rootLabel)setFields.label=outcome.rootLabel;
   await this.db.collection('folderConnections').updateOne({...this.scope,_id:conn._id},{$set:setFields});
   const listing=await this.listFolderConnections(new URLSearchParams({connectionId:String(conn._id)}));
   return {
    summary:outcome.summary,partial:outcome.partial,requiresEmptyConfirmation:outcome.requiresEmptyConfirmation,
    preservedActiveCount:outcome.preservedActiveCount,connection:listing.connections[0]??null,files:listing.files
   };
  });
 }
 async deleteFolderConnection(user:User,connectionId:string){
  return this.withFileSyncLock('connection:'+oid(connectionId),async()=>{
   if(user.guest)throw new Problem(403,'A member account is required to remove folder connections');
   const conn=await this.db.collection<Record<string,any>>('folderConnections').findOne({...this.scope,_id:oid(connectionId)});
   if(!conn)throw new Problem(404,'Folder connection not found');
   const cid=String(conn._id);
   const scope={...this.scope,projectId:conn.projectId};
   const files=await this.db.collection('projectFiles').find({...scope,connectionId:cid},{projection:{_id:1}}).toArray();
   const fileIds=files.map(f=>String(f._id));
   const referencedIds=fileIds.length
    ?new Set(await this.db.collection('reports').distinct('fileFeedback.fileId',{...scope,'fileFeedback.fileId':{$in:fileIds}}))
    :new Set<string>();
   if(conn.proofId){
    const proof=await this.db.collection('proofs').findOne({...scope,_id:oid(conn.proofId)},{projection:{fileRevisions:1}});
    for(const rev of proof?.fileRevisions??[])referencedIds.add(rev.fileId);
   }
   const removable=files.filter(f=>!referencedIds.has(String(f._id))).map(f=>f._id);
   const preserve=files.filter(f=>referencedIds.has(String(f._id))).map(f=>f._id);
   if(removable.length)await this.db.collection('projectFiles').deleteMany({...scope,connectionId:cid,_id:{$in:removable}});
   if(preserve.length){
    const now=new Date();
    const actorId=String(user._id);
    const retained=await this.db.collection('projectFiles').find({...scope,connectionId:cid,_id:{$in:preserve}}).toArray();
    if(retained.length)await this.db.collection('projectFiles').bulkWrite(retained.map(file=>{
     const rev:FileRevisionRecord={
      revision:file.currentRevision||1,event:'deleted',relativePath:file.relativePath,
      fingerprint:file.currentFingerprint,size:file.size,lastModified:file.lastModified,
      mimeType:file.mimeType,detectedAt:now,detectedBy:actorId
     };
     return {updateOne:{
      filter:{...scope,_id:file._id,connectionId:cid},
      update:{$set:{connectionId:null,connectionDeleted:true,updatedAt:now,...(file.status==='active'?{
       status:'deleted',deletedAt:now,lastSyncedBy:actorId,revisions:this.appendRevision(file.revisions,rev)
      }:{})}}
     }};
    }));
   }
   await this.db.collection('folderConnections').deleteOne({...scope,_id:conn._id});
   return {ok:true,removedFiles:removable.length,preservedAnnotatedFiles:preserve.length};
  });
 }
 async listFolderConnections(params?:URLSearchParams){
  const connFilter:Record<string,unknown>={...this.scope};
  const fileFilter:Record<string,unknown>={...this.scope};
  const projectId=params?.get('projectId');
  if(projectId){
   if(!/^[a-f0-9]{24}$/.test(projectId))throw new Problem(400,'Invalid project ID');
   connFilter.projectId=projectId;
   fileFilter.projectId=projectId;
  }
  const proofId=params?.get('proofId');
  if(proofId){
   if(!/^[a-f0-9]{24}$/.test(proofId))throw new Problem(400,'Invalid proof ID');
   connFilter.proofId=proofId;
   fileFilter.proofId=proofId;
  }
  const connectionId=params?.get('connectionId');
  if(connectionId){
   if(!/^[a-f0-9]{24}$/.test(connectionId))throw new Problem(400,'Invalid connection ID');
   connFilter._id=oid(connectionId);
   fileFilter.connectionId=connectionId;
  }
  const status=params?.get('status');
  if(status==='active'||status==='deleted')fileFilter.status=status;
  const kind=params?.get('kind');
  if(kind&&kind!=='all'){
   if(!isMediaKind(kind))throw new Problem(400,'Invalid file type filter');
   fileFilter.mediaKind=kind;
  }
  const query=params?.get('q')?.trim();
  if(query){
   const pattern=textInput(query,'search',200).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
   fileFilter.$or=[{relativePath:{$regex:pattern,$options:'i'}},{name:{$regex:pattern,$options:'i'}}];
  }

  const [connDocs,fileDocs,projectsList]=await Promise.all([
   this.db.collection<Record<string,any>>('folderConnections').find(connFilter).sort({createdAt:-1,_id:-1}).limit(200).toArray(),
   this.db.collection<Record<string,any>>('projectFiles').find(fileFilter,{projection:{revisions:{$slice:-20}}}).sort({status:1,relativePath:1}).limit(2000).toArray(),
   this.projects()
  ]);
  const projectNameById=new Map(projectsList.map((p:any)=>[String(p._id),String(p.name)]));
  const proofIds=[...new Set([
   ...connDocs.map(c=>c.proofId).filter((v):v is string=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v)),
   ...fileDocs.map(f=>f.proofId).filter((v):v is string=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v))
  ])];
  const proofDocs=proofIds.length
   ?await this.db.collection('proofs').find({...this.scope,_id:{$in:proofIds.map(oid)}},{projection:{title:1,proofNumber:1,status:1}}).toArray()
   :[];
  const proofById=new Map(proofDocs.map(p=>[String(p._id),{title:String(p.title),proofNumber:p.proofNumber as number,status:String(p.status)}]));
  const connById=new Map(connDocs.map(c=>[String(c._id),c]));

  // Aggregate feedback counts across all returned files in one query.
  const allFileIds=fileDocs.map(f=>String(f._id));
  const feedbackMap=new Map<string,{total:number;open:number;byRevision:Record<string,number>}>();
  if(allFileIds.length){
   const rows=await this.db.collection('reports').aggregate([
    {$match:{...this.scope,'fileFeedback.fileId':{$in:allFileIds}}},
    {$group:{
     _id:{fileId:'$fileFeedback.fileId',revision:{$ifNull:['$fileFeedback.revisionNumber',1]}},
     total:{$sum:1},
     open:{$sum:{$cond:[{$ne:['$status','resolved']},1,0]}}
    }}
   ]).toArray();
   for(const row of rows){
    const fid=String(row._id.fileId);
    const rev=String(row._id.revision);
    const stats=feedbackMap.get(fid)??{total:0,open:0,byRevision:{}};
    stats.total+=row.total;
    stats.open+=row.open;
    stats.byRevision[rev]=(stats.byRevision[rev]||0)+row.total;
    feedbackMap.set(fid,stats);
   }
  }

  // Connection totals cover the whole connection, independent of search and file pagination.
  const connectionIds=[...connById.keys()];
  const [fileTotals,feedbackTotals]=connectionIds.length?await Promise.all([
   this.db.collection('projectFiles').aggregate([
    {$match:{...this.scope,...(projectId?{projectId}:{}),connectionId:{$in:connectionIds}}},
    {$group:{_id:'$connectionId',active:{$sum:{$cond:[{$eq:['$status','active']},1,0]}},
     deleted:{$sum:{$cond:[{$eq:['$status','deleted']},1,0]}}}}
   ]).toArray(),
   this.db.collection('reports').aggregate([
    {$match:{...this.scope,...(projectId?{projectId}:{}),'fileFeedback.connectionId':{$in:connectionIds}}},
    {$group:{_id:'$fileFeedback.connectionId',total:{$sum:1},open:{$sum:{$cond:[{$ne:['$status','resolved']},1,0]}}}}
   ]).toArray()
  ]):[[],[]];
  const fileCounts=new Map(fileTotals.map(row=>[String(row._id),row]));
  const feedbackCounts=new Map(feedbackTotals.map(row=>[String(row._id),row]));
  const files:Record<string,any>[]=fileDocs.map(doc=>{
   const fid=String(doc._id);
   const cid=doc.connectionId?String(doc.connectionId):null;
   const pid=doc.proofId?String(doc.proofId):null;
   const counts=feedbackMap.get(fid)??{total:0,open:0,byRevision:{}};
   const conn=cid?connById.get(cid):null;
   const proof=pid?proofById.get(pid):null;
   return {
    ...doc,
    connectionId:cid,
    proofId:pid,
    connectionLabel:conn?.label??undefined,
    connectionKind:conn?.kind??undefined,
    projectName:projectNameById.get(String(doc.projectId))??'Project',
    proofTitle:proof?.title??null,
    proofNumber:proof?.proofNumber??null,
    openFeedbackCount:counts.open,
    totalFeedbackCount:counts.total,
    feedbackByRevision:counts.byRevision
   };
  });

  const connections:Record<string,any>[]=connDocs.map(conn=>{
   const cid=String(conn._id);
   const pid=conn.proofId?String(conn.proofId):null;
   const proof=pid?proofById.get(pid):null;
   const fileCount=fileCounts.get(cid),feedbackCount=feedbackCounts.get(cid);
   return {
    ...conn,
    projectName:projectNameById.get(String(conn.projectId))??'Project',
    proofTitle:proof?.title??null,
    proofNumber:proof?.proofNumber??null,
    activeFileCount:fileCount?.active??0,
    deletedFileCount:fileCount?.deleted??0,
    openFeedbackCount:feedbackCount?.open??0,
    totalFeedbackCount:feedbackCount?.total??0
   };
  });

  return {connections,files};
 }
 private async attachCommentCounts(rawReports:Record<string,any>[]):Promise<Record<string,any>[]>{
  const reportIds=rawReports.map(r=>String(r._id));
  const commentCounts=new Map<string,number>();
  if(reportIds.length){
   const counts=await this.db.collection('comments').aggregate([
    {$match:{...this.scope,reportId:{$in:reportIds},deletedAt:null}},
    {$group:{_id:'$reportId',count:{$sum:1}}}
   ]).toArray();
   for(const row of counts)commentCounts.set(String(row._id),row.count);
  }
  return rawReports.map(report=>({
   ...presentReport(report),
   commentCount:commentCounts.get(String(report._id))??0
  }));
 }
 private async fileViewerReports(projectId:string,fileId:string,source:FileSourceKind,history:ProofFileRevision[],proofId?:string):Promise<Record<string,any>[]>{
  const files=history.length?history:[{fileId,source}];
  // Older upload notes only have a page URL. Connected files must match by ID,
  // since two connections can have the same relative path.
  const uploads=new Map(files.filter(f=>f.source==='upload').map(f=>[uploadPageUrl(f.fileId),f.fileId]));
  const query=this.db.collection<Record<string,any>>('reports').find({
   ...this.scope,projectId,
   ...(proofId?{proofId:{$in:[proofId,null]}}:{}),
   $or:[
    {'fileFeedback.fileId':{$in:files.map(f=>f.fileId)}},
    ...(uploads.size?[{'fileFeedback.fileId':null,page:{$in:[...uploads.keys()]}}]:[])
   ]
  },{projection:{screenshot:0}}).sort({createdAt:-1,_id:-1});
  // A limit across the entire history could hide older revisions, including
  // the thread requested by a direct link.
  if(!history.length)query.limit(500);
  const reports=await this.attachCommentCounts(await query.toArray());
  return history.length?reports.map(report=>({
   ...report,revisionFileId:report.fileFeedback?.fileId??uploads.get(report.page)
  })):reports;
 }
 private async connectedFileFeedback(file:Record<string,any>){
  const projectId=String(file.projectId);
  const fileId=String(file._id);
  const proof=file.proofId?await this.db.collection('proofs').findOne(
   {...this.scope,projectId,_id:oid(file.proofId)},
   {projection:{title:1,proofNumber:1,status:1,fileRevisions:1}}
  ):null;
  const history=proofFileHistory(proof?.fileRevisions,fileId);
  const reports=await this.fileViewerReports(projectId,fileId,'local',history,file.proofId);
  return {
   reports,history,
   proof:proof?{_id:String(proof._id),title:String(proof.title),proofNumber:proof.proofNumber,status:String(proof.status)}:null
  };
 }
 async projectFileDetail(projectId:string,fileId:string){
  await this.project(projectId);
  const file=await this.db.collection('projectFiles').findOne({...this.scope,projectId,_id:oid(fileId)});
  if(!file)throw new Problem(404,'Project file not found');
  return {file,...await this.connectedFileFeedback(file)};
 }
 async uploadDetail(uploadId:string,options?:{proofId?:string}){
  const upload=await this.db.collection<Record<string,any>>('uploads').findOne(
   {...this.scope,_id:oid(uploadId)},
   {projection:{bytes:0}}
  );
  if(!upload)throw new Problem(404,'File not found');
  const id=String(upload._id);
  const projectId=String(upload.projectId);
  const page=uploadPageUrl(id);
  const project=await this.project(projectId);
  const proofQuery=options?.proofId&&/^[a-f0-9]{24}$/.test(options.proofId)
   ?this.db.collection<Record<string,any>>('proofs').findOne(
    {...this.scope,_id:oid(options.proofId),projectId,$or:[{pages:page},{'fileRevisions.fileId':id}]},
    {projection:{title:1,proofNumber:1,status:1,fileLabels:1,fileRevisions:1,pages:1}}
   )
   :Promise.resolve(null);
  const [explicitProof,activeProof,mentionable,baseUsers]=await Promise.all([
   proofQuery,
   this.findActiveProofForPage(projectId,page),
   this.mentionableUsers(projectId),
   this.users()
  ]);
  let proof=explicitProof??activeProof;
  if(!proof){
   proof=await this.db.collection<Record<string,any>>('proofs').findOne(
    {...this.scope,projectId,$or:[{pages:page},{'fileRevisions.fileId':id}]},
    {sort:{createdAt:-1,_id:-1},projection:{title:1,proofNumber:1,status:1,fileLabels:1,fileRevisions:1,pages:1}}
   );
  }
  const history=proofFileHistory(proof?.fileRevisions,id);
  const reports=await this.fileViewerReports(projectId,id,'upload',history,proof?String(proof._id):undefined);
  const knownIds=new Set(baseUsers.map(u=>String(u._id)));
  const extraIds=[...new Set(
   reports.flatMap(r=>[r.reporterId,...(r.assigneeIds||[])])
  )].filter((uid):uid is string=>typeof uid==='string'&&/^[a-f0-9]{24}$/.test(uid)&&!knownIds.has(uid));
  const users=extraIds.length?[...baseUsers,...(await this.users(extraIds.map(oid)))]:baseUsers;
  const descriptor=classifyFile(String(upload.name||''),String(upload.type||''));
  const displayName=String(proof?.fileLabels?.[id]||upload.name||'Uploaded file');
  const file={
   _id:id,
   source:'upload' as const,
   projectId,
   proofId:proof&&proof.status!=='resolved'?String(proof._id):null,
   projectName:String(project.name),
   proofTitle:proof?.title??null,
   proofNumber:proof?.proofNumber??null,
   relativePath:String(upload.name||displayName),
   name:displayName,
   mimeType:String(upload.type||'application/octet-stream'),
   mediaKind:descriptor.kind,
   size:typeof upload.size==='number'?upload.size:0,
   currentRevision:history.find(rev=>rev.fileId===id)?.number??1,
   currentFingerprint:'',
   status:'active' as const
  };
  return {
   file,
   history,
   canRevise:!!proof&&proof.status!=='resolved'&&proof.pages.includes(page),
   proof:proof?{_id:String(proof._id),title:String(proof.title||''),proofNumber:proof.proofNumber as number,status:String(proof.status)}:null,
   activeProof:activeProof?{_id:String(activeProof._id),title:String(activeProof.title||''),proofNumber:activeProof.proofNumber as number,status:String(activeProof.status)}:null,
   project:{_id:String(project._id),name:String(project.name)},
   reports,
   mentionable,
   users
  };
 }
 async projectFileById(fileId:string){
  const file=await this.db.collection<Record<string,any>>('projectFiles').findOne({...this.scope,_id:oid(fileId)});
  if(!file)throw new Problem(404,'Project file not found');
  const projectId=String(file.projectId);
  const [project,{history,reports,proof},conn,mentionable]=await Promise.all([
   this.project(projectId),
   this.connectedFileFeedback(file),
   file.connectionId&&/^[a-f0-9]{24}$/.test(String(file.connectionId))
    ?this.db.collection<Record<string,any>>('folderConnections').findOne({...this.scope,_id:oid(String(file.connectionId))})
    :null,
   this.mentionableUsers(projectId)
  ]);
  const enrichedFile={
   ...file,
   connectionId:file.connectionId?String(file.connectionId):null,
   proofId:file.proofId?String(file.proofId):null,
   connectionLabel:conn?.label??undefined,
   connectionKind:conn?.kind??undefined,
   projectName:String(project.name),
   proofTitle:proof?.title??null,
   proofNumber:proof?.proofNumber??null
  };
  return {
   file:enrichedFile,
   history,
   connection:conn,
   proof,
   project:{_id:String(project._id),name:String(project.name),folderMeta:project.folderMeta??null},
   reports,
   mentionable
  };
 }
 async projectFileContext(projectId:string,fileId:string){
  if(!/^[a-f0-9]{24}$/.test(fileId))return null;
  const file=await this.db.collection('projectFiles').findOne(
   {...this.scope,projectId,_id:oid(fileId)},
   {projection:{relativePath:1,name:1,mediaKind:1,currentRevision:1,currentFingerprint:1,status:1,deletedAt:1,previousPaths:1,proofId:1,connectionId:1}}
  );
  return file??null;
 }
 async updateProjectFileMeta(user:User,projectId:string,fileId:string,input:any){
  if(user.guest)throw new Problem(403,'A member account is required');
  await this.project(projectId);
  const meta=fileMetaInput(input?.meta??input);
  if(!meta)throw new Problem(400,'No file metadata provided');
  const updates:Record<string,unknown>={};
  for(const [key,val] of Object.entries(meta))updates[`meta.${key}`]=val;
  const updated=await this.db.collection('projectFiles').findOneAndUpdate(
   {...this.scope,projectId,_id:oid(fileId)},
   {$set:updates},
   {returnDocument:'after'}
  );
  if(!updated)throw new Problem(404,'Project file not found');
  return updated;
 }
 async assertNotRateLimited(key:string,max:number,windowMs=60e3){
  const bucket=Math.floor(Date.now()/windowMs);
  const exhausted=await this.db.collection<{_id:string;count:number}>('rates').findOne(
   {_id:hash(`${key}:${bucket}`),count:{$gte:max}},{projection:{_id:1}}
  );
  if(exhausted)throw new Problem(429,'Too many requests; try again later');
 }
 async rate(key:string,max:number,windowMs=60e3) {
  const bucket=Math.floor(Date.now()/windowMs);const id=hash(`${key}:${bucket}`);
  const result=await retryUpsert(()=>this.db.collection<{_id:string;count:number;expiresAt:Date}>('rates').findOneAndUpdate({_id:id},{$inc:{count:1},$setOnInsert:{expiresAt:new Date((bucket+1)*windowMs)}},{upsert:true,returnDocument:'after'}));
  if(result!.count>max)throw new Problem(429,'Too many requests; try again later');
 }
}
export function oid(value:unknown) {if(typeof value!=='string'||!/^[a-f0-9]{24}$/.test(value))throw new Problem(400,'Invalid ID');return new ObjectId(value);}
