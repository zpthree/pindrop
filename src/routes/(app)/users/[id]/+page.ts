import {loadApi,requestedPage,checkLastPage} from '#lib/app/api.ts';
import type {PageLoad} from './$types';
export const load:PageLoad=async({fetch,url,params,parent,depends})=>{
 await parent();depends('app:profile');
 const page=requestedPage(url);
 const profile=await loadApi(fetch,'users/'+encodeURIComponent(params.id)+'?page='+page,url);
 checkLastPage(url,page,profile.total,profile.pageSize);
 return {profile};
};
