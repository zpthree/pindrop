import {loadApi,withPeople,requestedPage,checkLastPage} from '#lib/app/api.ts';
import {issueFilterQuery,resolveIssueFilters} from '#lib/app/feedback.ts';
import type {PageLoad} from './$types';
export const load:PageLoad=async({fetch,url,parent,depends})=>{
 const {user,users,feedbackView}=await parent();depends('app:reports');
 const savedView=feedbackView!==undefined?feedbackView:user?.feedbackView;
 const filters=resolveIssueFilters(url.searchParams,savedView);
 const params=issueFilterQuery(filters);
 const pageNumber=requestedPage(url);
 const pageSize=20;
 params.set('paginated','1');
 params.set('offset',String((pageNumber-1)*pageSize));
 params.set('limit',String(pageSize));
 const {reports,total,limit}=await loadApi(fetch,'reports?'+params,url);
 checkLastPage(url,pageNumber,total,limit);
 return {users:await withPeople(fetch,url,users,reports.map((report:{reporterId:string})=>report.reporterId)),reports,total,limit,pageNumber,filters};
};
