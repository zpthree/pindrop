import {json} from '@sveltejs/kit';
import {BASE_HEADERS,handleAssetError} from '#lib/server/asset-http.ts';
import {saveUpload} from '#lib/server/uploads.ts';
import {requestGate} from '#lib/server/security.ts';
import type {RequestHandler} from './$types';

export const POST:RequestHandler=async(event)=>{
 try{
  requestGate(event.request,new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin,[]);
  return json(await saveUpload(event),{status:201,headers:BASE_HEADERS});
 }catch(cause){
  return handleAssetError(cause,'Upload failed');
 }
};
