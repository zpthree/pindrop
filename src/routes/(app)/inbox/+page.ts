import {loadApi} from '#lib/app/api.ts';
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
 const index=Number(url.searchParams.get('page')||1);
 const pageNumber=index>0&&Number.isSafeInteger(index)&&Number.isSafeInteger(index*50)?index:1;
 params.set('paginated','1');
 params.set('offset',String((pageNumber-1)*50));
 params.set('limit','50');
 const {reports,total,limit}=await loadApi(fetch,'reports?'+params,url);
 return {reports,total,limit,pageNumber,filters};
};
