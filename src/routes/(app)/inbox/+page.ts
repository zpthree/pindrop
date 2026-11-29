import {loadApi} from '$lib/app/api';
import type {PageLoad} from './$types';
export const load:PageLoad=async({fetch,url,parent,depends})=>{
 await parent();depends('app:reports');
 const rawStatus=url.searchParams.get('status')||'';
 const filters={
  projectId:url.searchParams.get('projectId')||'',
  status:rawStatus==='unresolved'?'':rawStatus,
  assigneeId:url.searchParams.get('assigneeId')||'',
  q:url.searchParams.get('q')||'',
  environment:url.searchParams.get('environment')||''
 };
 const params=new URLSearchParams(Object.entries(filters).filter(([,value])=>value));
 if(!filters.status)params.set('status','unresolved');
 return {reports:await loadApi(fetch,'reports?'+params,url),filters};
};
