import {Binary} from 'mongodb';
import {error,redirect} from '@sveltejs/kit';
import type {RequestEvent} from '@sveltejs/kit';
import {getStore} from './db';
import {readBoundedBody} from './asset-http';
import {withStorage} from './storage';
import {Problem,textInput,requireAdmin} from './policy';
import {oid,uploadPageUrl} from './store';
export {uploadPageUrl};
export const MAX_UPLOAD=10*1024*1024;
export function uploadType(bytes:Buffer){
 if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
 if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
 if(['GIF87a','GIF89a'].includes(bytes.subarray(0,6).toString()))return 'image/gif';
 if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')return 'image/webp';
 if(bytes.subarray(0,5).toString()==='%PDF-'&&bytes.subarray(-1024).includes(Buffer.from('%%EOF')))return 'application/pdf';
 throw new Problem(400,'Choose a PNG, JPEG, GIF, WebP image or PDF.');
}
export async function workspaceUser(event:RequestEvent){
 const root=await getStore(),identity=await root.identity(event.cookies.get('feedback_session')||'');
 if(!identity?.active)error(401,'Sign in to an organization.');
 if(!await root.organizations.hasAccess(identity.active.id)){
  if(event.route.id==='/files/[id]')redirect(303,'/billing?next='+encodeURIComponent(event.url.pathname+event.url.search));
  if(event.route.id?.startsWith('/api/'))throw new Problem(402,'An active subscription is required.','SUBSCRIPTION_REQUIRED');
  error(402,'An active subscription is required.');
 }
 return {store:root.forOrganization(identity.active.id),user:identity.user,organization:identity.active};
}
export async function saveUpload(event:RequestEvent){
 const {store,user}=await workspaceUser(event);requireAdmin(user);
 await store.rate(`upload:${user._id}`,30,60*60e3);
 const projectId=textInput(event.url.searchParams.get('projectId'),'project',24);await store.project(projectId);
 const name=textInput(event.url.searchParams.get('name'),'filename',200).replace(/[\x00-\x1f\x7f]/g,'').trim();
 if(!name.trim())throw new Problem(400,'Invalid filename');
 const bytes=await readBoundedBody(event.request,MAX_UPLOAD,'Files must be 10 MB or smaller','Choose a file');
 const size=bytes.length,type=uploadType(bytes);
 const file={...store.scope,projectId,name,type,size,createdBy:String(user._id),createdAt:new Date(),bytes:new Binary(bytes)};
 const result=await withStorage(store,size,()=>store.db.collection('uploads').insertOne(file));
 return {id:String(result.insertedId),name,type,size,page:uploadPageUrl(String(result.insertedId))};
}
export async function readUpload(event:RequestEvent,withBytes=false){
 const id=event.params.id||'';
 if(!/^[a-f0-9]{24}$/.test(id))error(404,'File not found');
 const token=event.url.searchParams.get('review');
 let context,reviewLabel:string|undefined;
 if(token){
  const root=await getStore();
  const invite=/^[A-Za-z0-9_-]{43}$/.test(token)?await root.invitation(token):null;
  const page=uploadPageUrl(id);
  if(!invite||invite.kind!=='review'||!invite.reviewPages?.includes(page))error(410,'This file review has expired or is not available.');
  reviewLabel=invite.fileLabels?.[id];
  context={store:root.forOrganization(invite.organizationId),user:null,organization:null,projectId:invite.projectId};
 }else context={...await workspaceUser(event),projectId:null};
 const {store,user,organization,projectId}=context;
 const file=await store.db.collection('uploads').findOne({...store.scope,_id:oid(id),...(token?{projectId}:{})},{projection:withBytes?{}:{bytes:0}});
 if(!file)error(404,'File not found');
 return {store,file,token,user,organization,reviewLabel};
}
