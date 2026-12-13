import {loadApi,withPeople,requestedPage,checkLastPage} from '#lib/app/api.ts';
import type {PageLoad} from './$types';
export const load:PageLoad=async({fetch,url,parent,depends})=>{
 const {users}=await parent();depends('app:reports');
 const rawStatus=url.searchParams.get('status')||'';
 const filters={
  projectId:url.searchParams.get('projectId')||'',
  status:rawStatus==='unresolved'?'':rawStatus,
  assigneeId:url.searchParams.get('assigneeId')||'',
  q:url.searchParams.get('q')?.trim().slice(0,200)||'',
  environment:url.searchParams.get('environment')?.trim().slice(0,100)||''
 };
 const params=new URLSearchParams(Object.entries(filters).filter(([,value])=>value));
 if(!filters.status)params.set('status','unresolved');
 const pageNumber=requestedPage(url);
 const pageSize=20;
 params.set('paginated','1');
 params.set('offset',String((pageNumber-1)*pageSize));
 params.set('limit',String(pageSize));
 const {reports,total,limit}=await loadApi(fetch,'reports?'+params,url);
 checkLastPage(url,pageNumber,total,limit);
 return {users:await withPeople(fetch,url,users,reports.map((report:{reporterId:string})=>report.reporterId)),reports,total,limit,pageNumber,filters};
};
