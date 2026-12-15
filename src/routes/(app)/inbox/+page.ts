import {loadApi,withPeople,requestedPage,checkLastPage} from '#lib/app/api.ts';
import type {PageLoad} from './$types';
const filterKeys=['projectId','status','assigneeId','q','environment'] as const;
export const load:PageLoad=async({fetch,url,parent,depends})=>{
 const {user,users}=await parent();depends('app:reports');
 const hasUrlFilters=filterKeys.some(key=>url.searchParams.has(key));
 const saved=hasUrlFilters?null:(user?.feedbackView??null);
 const read=(key:(typeof filterKeys)[number])=>(hasUrlFilters?url.searchParams.get(key):saved?.[key])||'';
 const rawStatus=read('status');
 const filters={
  projectId:read('projectId'),
  status:rawStatus==='unresolved'?'':rawStatus,
  assigneeId:read('assigneeId'),
  q:read('q').trim().slice(0,200),
  environment:read('environment').trim().slice(0,100)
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
