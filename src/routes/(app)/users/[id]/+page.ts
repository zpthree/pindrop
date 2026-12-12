import {loadApi} from '#lib/app/api.ts';
import type {PageLoad} from './$types';
export const load:PageLoad=async({fetch,url,params,parent,depends})=>{
 await parent();depends('app:profile');
 return {profile:await loadApi(fetch,'users/'+encodeURIComponent(params.id)+'?page='+encodeURIComponent(url.searchParams.get('page')||'1'),url)};
};
