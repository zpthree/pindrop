import {loadApi,withPeople,requestedPage,checkLastPage} from '#lib/app/api.ts';
import type {PageLoad} from './$types';
export const load:PageLoad=async({fetch,url,params,parent,depends})=>{
 const {users}=await parent();depends('app:profile');
 const page=requestedPage(url);
 const profile=await loadApi(fetch,'users/'+encodeURIComponent(params.id)+'?page='+page,url);
 checkLastPage(url,page,profile.total,profile.pageSize);
 return {profile,users:await withPeople(fetch,url,users,profile.feedback.map((report:{reporterId:string})=>report.reporterId))};
};
