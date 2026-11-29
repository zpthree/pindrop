import {json} from '@sveltejs/kit';
import {saveUpload} from '$lib/server/uploads';
import {requestGate} from '$lib/server/security';
import {Problem} from '$lib/server/policy';
export async function POST(event){
 try{
  requestGate(event.request,new URL(process.env.APP_ORIGIN||'http://localhost:5173').origin,[]);
  return json(await saveUpload(event),{status:201,headers:{'Cache-Control':'no-store'}});
 }catch(cause){if(cause instanceof Problem)return json({error:cause.message},{status:cause.status});throw cause;}
}
